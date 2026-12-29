-- Dispatch, handoff PIN, and completion ledger posting.
-- All functions below are callable only by service_role (Edge Functions).

alter table public.vendors
  add column location extensions.geography(point, 4326);

alter table public.driver_profiles
  add column last_assigned_at timestamptz;

create index vendors_location_gix
  on public.vendors using gist (location);

create index driver_profiles_online_location_gix
  on public.driver_profiles using gist (last_location)
  where is_online and is_verified;

create unique index dispatch_offers_one_live_offer_per_order
  on public.dispatch_offers (order_id)
  where status = 'offered';

-- Handoff PIN: readable only by the customer; drivers never see it.
create table public.order_handoff_pins (
  order_id uuid primary key references public.orders (id) on delete cascade,
  pin text not null check (pin ~ '^[0-9]{4}$'),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_at timestamptz,
  expires_at timestamptz not null default (now() + interval '12 hours'),
  created_at timestamptz not null default now()
);

alter table public.order_handoff_pins enable row level security;
alter table public.order_handoff_pins force row level security;
revoke all on public.order_handoff_pins from anon, authenticated;
grant select (order_id, pin, expires_at) on public.order_handoff_pins to authenticated;

create policy order_handoff_pins_select_customer
on public.order_handoff_pins for select
to authenticated
using (
  exists (
    select 1
    from public.orders o
    where o.id = order_id
      and o.customer_id = (select auth.uid())
  )
);

create function private.create_order_handoff_pin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- gen_random_uuid() is cryptographically random; use it as the entropy source.
  insert into public.order_handoff_pins (order_id, pin)
  values (
    new.id,
    lpad(
      (('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 10000)::text,
      4,
      '0'
    )
  );
  return new;
end;
$$;

create trigger orders_create_handoff_pin
after insert on public.orders
for each row execute function private.create_order_handoff_pin();

-- Ledger entries are append-only.
create function private.prevent_ledger_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'ledger_entries is append-only';
end;
$$;

create trigger ledger_entries_append_only
before update or delete on public.ledger_entries
for each row execute function private.prevent_ledger_mutation();

-- Ordered dispatch queue. Zero-surge: no pricing input is read or written here.
create function public.find_eligible_dispatch_drivers(
  p_order_id uuid,
  p_radius_m integer default 5000,
  p_limit integer default 20,
  p_max_location_age interval default interval '5 minutes'
)
returns table (
  driver_id uuid,
  daily_deliveries_assigned integer,
  distance_m double precision
)
language sql
stable
security definer
set search_path = ''
as $$
  with order_load as (
    select coalesce(sum(oi.volume_l_snapshot::bigint * oi.quantity), 0) as volume_l
    from public.order_vendors ov
    join public.order_items oi on oi.order_vendor_id = ov.id
    where ov.order_id = p_order_id
  ),
  required as (
    select
      volume_l,
      case
        when volume_l <= 250 then 'class_1'::public.vehicle_class
        when volume_l <= 450 then 'class_2'::public.vehicle_class
        when volume_l <= 900 then 'class_3'::public.vehicle_class
        when volume_l <= 2500 then 'class_4'::public.vehicle_class
        else 'class_5'::public.vehicle_class
      end as required_class
    from order_load
  ),
  pickups as (
    select v.location
    from public.order_vendors ov
    join public.vendors v on v.id = ov.vendor_id
    where ov.order_id = p_order_id
      and v.location is not null
  )
  select
    dp.profile_id,
    dp.daily_deliveries_assigned,
    min(extensions.st_distance(dp.last_location, p.location)) as distance_m
  from public.driver_profiles dp
  cross join required r
  join pickups p on extensions.st_dwithin(dp.last_location, p.location, p_radius_m)
  where dp.is_verified
    and dp.is_online
    and dp.last_location is not null
    and dp.location_updated_at >= now() - p_max_location_age
    and dp.vehicle_class >= r.required_class
    and dp.max_volume_l >= r.volume_l
    -- every pickup must have a known location, otherwise the order is not routable
    and not exists (
      select 1
      from public.order_vendors ov
      join public.vendors v on v.id = ov.vendor_id
      where ov.order_id = p_order_id and v.location is null
    )
    and not exists (
      select 1 from public.dispatch_offers d
      where d.order_id = p_order_id and d.driver_id = dp.profile_id
    )
    and not exists (
      select 1 from public.dispatch_offers d
      where d.driver_id = dp.profile_id
        and d.status = 'offered'
        and d.expires_at > now()
    )
    and not exists (
      select 1 from public.orders o
      where o.assigned_driver_id = dp.profile_id
        and o.status in ('assigned', 'in_progress')
    )
  group by dp.profile_id, dp.daily_deliveries_assigned, dp.last_assigned_at
  order by
    dp.daily_deliveries_assigned asc,
    dp.last_assigned_at asc nulls first,
    min(extensions.st_distance(dp.last_location, p.location)) asc,
    dp.profile_id asc
  limit p_limit;
$$;

-- Atomically offers the order to the next driver in the queue.
create function public.dispatch_next_driver(
  p_order_id uuid,
  p_offer_window_seconds integer default 120,
  p_radius_m integer default 5000
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_live public.dispatch_offers%rowtype;
  v_driver record;
  v_offer public.dispatch_offers%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('result', 'order_not_found');
  end if;

  if v_order.status not in ('ready_for_dispatch', 'dispatching') then
    return jsonb_build_object('result', 'not_dispatchable', 'status', v_order.status);
  end if;

  update public.dispatch_offers
  set status = 'expired'
  where order_id = p_order_id
    and status = 'offered'
    and expires_at <= now();

  select * into v_live
  from public.dispatch_offers
  where order_id = p_order_id and status = 'offered';
  if found then
    return jsonb_build_object(
      'result', 'offer_active',
      'offer_id', v_live.id,
      'driver_id', v_live.driver_id,
      'expires_at', v_live.expires_at
    );
  end if;

  select * into v_driver
  from public.find_eligible_dispatch_drivers(p_order_id, p_radius_m, 1);
  if not found then
    return jsonb_build_object('result', 'no_drivers');
  end if;

  insert into public.dispatch_offers (order_id, driver_id, offered_at, expires_at)
  values (
    p_order_id,
    v_driver.driver_id,
    now(),
    now() + make_interval(secs => p_offer_window_seconds)
  )
  returning * into v_offer;

  if v_order.status = 'ready_for_dispatch' then
    update public.orders set status = 'dispatching' where id = p_order_id;
    insert into public.order_status_events (order_id, from_status, to_status, reason)
    values (p_order_id, 'ready_for_dispatch', 'dispatching', 'dispatch started');
  end if;

  return jsonb_build_object(
    'result', 'offered',
    'offer_id', v_offer.id,
    'driver_id', v_offer.driver_id,
    'expires_at', v_offer.expires_at,
    'daily_deliveries_assigned', v_driver.daily_deliveries_assigned,
    'distance_m', v_driver.distance_m
  );
end;
$$;

create function public.respond_to_dispatch_offer(
  p_offer_id uuid,
  p_driver_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_offer public.dispatch_offers%rowtype;
begin
  -- Lock order first, then offer, matching dispatch_next_driver's lock order.
  select order_id into v_order_id
  from public.dispatch_offers
  where id = p_offer_id and driver_id = p_driver_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'offer_not_found');
  end if;

  select * into v_order from public.orders where id = v_order_id for update;
  select * into v_offer from public.dispatch_offers where id = p_offer_id for update;

  if v_offer.status <> 'offered' then
    return jsonb_build_object(
      'ok', false, 'code', 'offer_not_active',
      'status', v_offer.status, 'order_id', v_order_id
    );
  end if;

  if v_offer.expires_at <= now() then
    update public.dispatch_offers set status = 'expired' where id = p_offer_id;
    return jsonb_build_object('ok', false, 'code', 'offer_expired', 'order_id', v_order_id);
  end if;

  if not p_accept then
    update public.dispatch_offers
    set status = 'declined', responded_at = now()
    where id = p_offer_id;
    return jsonb_build_object('ok', true, 'decision', 'declined', 'order_id', v_order_id);
  end if;

  if v_order.status <> 'dispatching' or v_order.assigned_driver_id is not null then
    update public.dispatch_offers
    set status = 'cancelled', responded_at = now()
    where id = p_offer_id;
    return jsonb_build_object('ok', false, 'code', 'order_unavailable', 'order_id', v_order_id);
  end if;

  update public.dispatch_offers
  set status = 'accepted', responded_at = now()
  where id = p_offer_id;

  update public.orders
  set status = 'assigned', assigned_driver_id = p_driver_id
  where id = v_order_id;

  update public.driver_profiles
  set daily_deliveries_assigned = daily_deliveries_assigned + 1,
      last_assigned_at = now()
  where profile_id = p_driver_id;

  insert into public.order_status_events
    (order_id, actor_profile_id, from_status, to_status, reason)
  values (v_order_id, p_driver_id, 'dispatching', 'assigned', 'driver accepted offer');

  return jsonb_build_object('ok', true, 'decision', 'accepted', 'order_id', v_order_id);
end;
$$;

-- Expires overdue offers and lists orders that currently need an offer.
create function public.dispatch_sweep(p_limit integer default 25)
returns setof uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.dispatch_offers
  set status = 'expired'
  where status = 'offered' and expires_at <= now();

  return query
  select o.id
  from public.orders o
  where o.status in ('ready_for_dispatch', 'dispatching')
    and not exists (
      select 1 from public.dispatch_offers d
      where d.order_id = o.id and d.status = 'offered' and d.expires_at > now()
    )
  order by o.created_at
  limit p_limit;
end;
$$;

create function private.ledger_account(
  p_owner public.ledger_owner_type,
  p_profile_id uuid,
  p_vendor_id uuid,
  p_type public.ledger_account_type
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select id into v_id
  from public.ledger_accounts
  where owner_type = p_owner
    and account_type = p_type
    and profile_id is not distinct from p_profile_id
    and vendor_id is not distinct from p_vendor_id;

  if v_id is null then
    insert into public.ledger_accounts (owner_type, account_type, profile_id, vendor_id)
    values (p_owner, p_type, p_profile_id, p_vendor_id)
    on conflict do nothing
    returning id into v_id;

    if v_id is null then
      select id into v_id
      from public.ledger_accounts
      where owner_type = p_owner
        and account_type = p_type
        and profile_id is not distinct from p_profile_id
        and vendor_id is not distinct from p_vendor_id;
    end if;
  end if;

  return v_id;
end;
$$;

-- Releases escrow for a completed order as one balanced, idempotent posting.
-- Expects the payment step to have credited escrow_clearing with the order total.
create function private.post_order_completion_ledger(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_fin public.order_financials%rowtype;
  v_tx uuid := gen_random_uuid();
  v_prefix text := 'order:' || p_order_id::text || ':completion:';
  v_driver_share bigint;
  v_platform_delivery bigint;
  v_vendor record;
  v_credits bigint := 0;
  v_vendor_items bigint := 0;
  v_escrow uuid;
  v_driver_account uuid;
  v_platform_delivery_account uuid;
  v_platform_commission_account uuid;
begin
  if exists (
    select 1 from public.ledger_entries where idempotency_key = v_prefix || 'escrow_debit'
  ) then
    return;
  end if;

  select * into v_order from public.orders where id = p_order_id;
  select * into v_fin from public.order_financials where order_id = p_order_id;
  if v_order.id is null or v_fin.order_id is null or v_order.assigned_driver_id is null then
    raise exception 'order % is not ready for ledger posting', p_order_id;
  end if;

  v_driver_share := (v_fin.delivery_fee_minor * 80) / 100;
  v_platform_delivery := v_fin.delivery_fee_minor - v_driver_share;

  v_escrow := private.ledger_account('platform', null, null, 'escrow_clearing');
  v_driver_account := private.ledger_account(
    'profile', v_order.assigned_driver_id, null, 'driver_payable'
  );
  v_platform_delivery_account := private.ledger_account(
    'platform', null, null, 'platform_delivery_revenue'
  );
  v_platform_commission_account := private.ledger_account(
    'platform', null, null, 'platform_commission_revenue'
  );

  insert into public.ledger_entries
    (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
  values
    (v_tx, v_escrow, p_order_id, 'debit', v_fin.total_paid_minor, 'escrow_release', v_prefix || 'escrow_debit');

  if v_driver_share > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_driver_account, p_order_id, 'credit', v_driver_share, 'driver_delivery_share', v_prefix || 'driver_delivery_share');
    v_credits := v_credits + v_driver_share;
  end if;

  if v_fin.tips_minor > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_driver_account, p_order_id, 'credit', v_fin.tips_minor, 'driver_tip', v_prefix || 'driver_tip');
    v_credits := v_credits + v_fin.tips_minor;
  end if;

  if v_platform_delivery > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_platform_delivery_account, p_order_id, 'credit', v_platform_delivery, 'platform_delivery_share', v_prefix || 'platform_delivery_share');
    v_credits := v_credits + v_platform_delivery;
  end if;

  for v_vendor in
    select ov.id as order_vendor_id, ov.vendor_id, f.item_subtotal_minor,
           f.commission_minor, f.vendor_share_minor
    from public.order_vendors ov
    join public.order_vendor_financials f on f.order_vendor_id = ov.id
    where ov.order_id = p_order_id
    order by ov.id
  loop
    if v_vendor.vendor_share_minor > 0 then
      insert into public.ledger_entries
        (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
      values (
        v_tx,
        private.ledger_account('vendor', null, v_vendor.vendor_id, 'vendor_payable'),
        p_order_id, 'credit', v_vendor.vendor_share_minor, 'vendor_share',
        v_prefix || 'vendor_share:' || v_vendor.order_vendor_id::text
      );
      v_credits := v_credits + v_vendor.vendor_share_minor;
    end if;

    if v_vendor.commission_minor > 0 then
      insert into public.ledger_entries
        (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
      values (
        v_tx, v_platform_commission_account, p_order_id, 'credit',
        v_vendor.commission_minor, 'platform_commission',
        v_prefix || 'commission:' || v_vendor.order_vendor_id::text
      );
      v_credits := v_credits + v_vendor.commission_minor;
    end if;

    v_vendor_items := v_vendor_items + v_vendor.item_subtotal_minor;
  end loop;

  if v_vendor_items <> v_fin.items_total_minor then
    raise exception 'vendor subtotals (%) do not match order items total (%)',
      v_vendor_items, v_fin.items_total_minor;
  end if;

  if v_credits <> v_fin.total_paid_minor then
    raise exception 'ledger posting unbalanced for order %: credits % vs debit %',
      p_order_id, v_credits, v_fin.total_paid_minor;
  end if;
end;
$$;

-- Verifies the handoff PIN and proximity, completes the order, and posts the ledger.
-- Business failures are returned (not raised) so failed-attempt counters persist.
create function public.complete_delivery_with_pin(
  p_order_id uuid,
  p_driver_id uuid,
  p_pin text,
  p_latitude double precision,
  p_longitude double precision,
  p_max_distance_m integer default 150,
  p_max_attempts integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_pin public.order_handoff_pins%rowtype;
  v_attempts integer;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_pin_format');
  end if;

  if p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90
     or p_longitude not between -180 and 180 then
    return jsonb_build_object('ok', false, 'code', 'invalid_coordinates');
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.assigned_driver_id is distinct from p_driver_id then
    return jsonb_build_object('ok', false, 'code', 'not_assigned');
  end if;

  if v_order.status = 'completed' then
    return jsonb_build_object('ok', false, 'code', 'already_completed');
  end if;

  if v_order.status not in ('assigned', 'in_progress') then
    return jsonb_build_object('ok', false, 'code', 'order_not_completable', 'status', v_order.status);
  end if;

  if not exists (
    select 1 from public.payment_attempts
    where order_id = p_order_id and status = 'succeeded'
  ) then
    return jsonb_build_object('ok', false, 'code', 'payment_not_confirmed');
  end if;

  select * into v_pin from public.order_handoff_pins where order_id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'pin_unavailable');
  end if;

  if v_pin.locked_at is not null then
    return jsonb_build_object('ok', false, 'code', 'pin_locked');
  end if;

  if v_pin.expires_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'pin_expired');
  end if;

  -- Proximity is checked before the PIN so remote guesses cannot burn attempts.
  if not extensions.st_dwithin(
    v_order.dropoff_location,
    extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
    p_max_distance_m
  ) then
    return jsonb_build_object('ok', false, 'code', 'outside_dropoff_radius');
  end if;

  if v_pin.pin <> p_pin then
    v_attempts := v_pin.failed_attempts + 1;
    update public.order_handoff_pins
    set failed_attempts = v_attempts,
        locked_at = case when v_attempts >= p_max_attempts then now() end
    where order_id = p_order_id;

    return jsonb_build_object(
      'ok', false, 'code', 'invalid_pin',
      'attempts_remaining', greatest(p_max_attempts - v_attempts, 0)
    );
  end if;

  update public.orders
  set status = 'completed', completed_at = now()
  where id = p_order_id;

  update public.order_vendors set status = 'completed' where order_id = p_order_id;

  insert into public.order_status_events
    (order_id, actor_profile_id, from_status, to_status, reason)
  values (p_order_id, p_driver_id, v_order.status, 'completed', 'handoff PIN verified');

  perform private.post_order_completion_ledger(p_order_id);

  return jsonb_build_object('ok', true, 'code', 'completed', 'order_id', p_order_id);
end;
$$;

revoke all on function private.create_order_handoff_pin() from public, anon, authenticated;
revoke all on function private.prevent_ledger_mutation() from public, anon, authenticated;
revoke all on function private.ledger_account(public.ledger_owner_type, uuid, uuid, public.ledger_account_type)
  from public, anon, authenticated;
revoke all on function private.post_order_completion_ledger(uuid) from public, anon, authenticated;

revoke all on function public.find_eligible_dispatch_drivers(uuid, integer, integer, interval)
  from public, anon, authenticated;
revoke all on function public.dispatch_next_driver(uuid, integer, integer)
  from public, anon, authenticated;
revoke all on function public.respond_to_dispatch_offer(uuid, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.dispatch_sweep(integer) from public, anon, authenticated;
revoke all on function public.complete_delivery_with_pin(uuid, uuid, text, double precision, double precision, integer, integer)
  from public, anon, authenticated;

grant execute on function public.find_eligible_dispatch_drivers(uuid, integer, integer, interval) to service_role;
grant execute on function public.dispatch_next_driver(uuid, integer, integer) to service_role;
grant execute on function public.respond_to_dispatch_offer(uuid, uuid, boolean) to service_role;
grant execute on function public.dispatch_sweep(integer) to service_role;
grant execute on function public.complete_delivery_with_pin(uuid, uuid, text, double precision, double precision, integer, integer) to service_role;
