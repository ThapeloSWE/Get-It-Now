-- Quote, order creation, payment confirmation / escrow capture, and dispatch radius fallback.
-- Money-moving functions are callable only by service_role (trusted server code).

-- Funds held at the payment provider. Counter-account to escrow_clearing on capture.
alter type public.ledger_account_type add value if not exists 'provider_settlement';

-- Lets a retried checkout (flaky 3G) return the original order instead of creating a duplicate.
alter table public.orders
  add column client_request_id text
    check (client_request_id is null or length(client_request_id) between 8 and 100);

create unique index orders_customer_client_request_unique
  on public.orders (customer_id, client_request_id)
  where client_request_id is not null;

-- ---------------------------------------------------------------------------
-- Dispatch: radius expansion fallback (same fee, zero surge)
-- ---------------------------------------------------------------------------

drop function public.dispatch_next_driver(uuid, integer, integer);

create function public.dispatch_next_driver(
  p_order_id uuid,
  p_offer_window_seconds integer default 120,
  p_radius_m integer default 5000,
  p_fallback_radius_m integer default 10000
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
  v_radius integer := p_radius_m;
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

  -- Drivers who already declined or expired are excluded by the finder, so the
  -- standard radius is exhausted before the wider radius is considered.
  select * into v_driver
  from public.find_eligible_dispatch_drivers(p_order_id, v_radius, 1);

  if not found and p_fallback_radius_m > p_radius_m then
    v_radius := p_fallback_radius_m;
    select * into v_driver
    from public.find_eligible_dispatch_drivers(p_order_id, v_radius, 1);
  end if;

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
    'distance_m', v_driver.distance_m,
    'search_radius_m', v_radius
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Pricing primitives (pure, integer cents)
-- ---------------------------------------------------------------------------

create function public.vehicle_class_for_volume(p_volume_l bigint)
returns public.vehicle_class
language sql
immutable
set search_path = ''
as $$
  select case
    when p_volume_l <= 250 then 'class_1'::public.vehicle_class
    when p_volume_l <= 450 then 'class_2'::public.vehicle_class
    when p_volume_l <= 900 then 'class_3'::public.vehicle_class
    when p_volume_l <= 2500 then 'class_4'::public.vehicle_class
    else 'class_5'::public.vehicle_class
  end;
$$;

create function public.vehicle_class_base_fee_minor(p_class public.vehicle_class)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case p_class
    when 'class_1' then 1500
    when 'class_2' then 1800
    when 'class_3' then 2000
    when 'class_4' then 12000
    when 'class_5' then 25000
  end::bigint;
$$;

-- Progressive bands, pro-rated per metre and rounded half-up to the cent once:
--   0-3 km R2.00/km, 3-10 km R4.00/km, over 10 km R5.50/km.
-- 8000 m => 3000*200 + 5000*400 = 2,600,000 / 1000 = 2600 cents (R26).
create function public.distance_fee_minor(p_distance_m bigint)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select (
    least(d.m, 3000) * 200
    + least(greatest(d.m - 3000, 0), 7000) * 400
    + greatest(d.m - 10000, 0) * 550
    + 500
  ) / 1000
  from (select greatest(coalesce(p_distance_m, 0), 0)::bigint as m) d;
$$;

-- R5.00 for every distinct vendor pickup after the first.
create function public.pickup_fee_minor(p_vendor_count integer)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select greatest(p_vendor_count - 1, 0)::bigint * 500;
$$;

create function public.commission_rate_bps(p_tier public.vendor_payout_tier)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_tier when 'daily_10' then 1000 else 500 end;
$$;

-- ---------------------------------------------------------------------------
-- Server-side quote. Never trusts client prices, volumes, or vendor tiers.
-- Route distance must come from the trusted routing integration.
-- ---------------------------------------------------------------------------

create function public.quote_cart(
  p_items jsonb,
  p_route_distance_m integer,
  p_tip_minor bigint default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e jsonb;
  v_qty integer;
  v_req jsonb;
  v_requested integer;
  v_found integer;
  v_unroutable integer;
  v_lines jsonb;
  v_vendors jsonb;
  v_vendor_count integer;
  v_items_total bigint;
  v_volume bigint;
  v_class public.vehicle_class;
  v_base bigint;
  v_batching bigint;
  v_distance_fee bigint;
  v_delivery bigint;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'cart_empty';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'cart_too_large';
  end if;
  if p_route_distance_m is null or p_route_distance_m < 0 or p_route_distance_m > 200000 then
    raise exception 'route_distance_required';
  end if;
  if p_tip_minor is null or p_tip_minor < 0 or p_tip_minor > 100000 then
    raise exception 'invalid_tip';
  end if;

  for v_e in select value from jsonb_array_elements(p_items) loop
    v_qty := case
      when (v_e->>'quantity') ~ '^[0-9]{1,3}$' then (v_e->>'quantity')::integer
      else 0
    end;
    if jsonb_typeof(v_e) <> 'object'
       or coalesce(v_e->>'catalog_item_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_qty not between 1 and 99 then
      raise exception 'invalid_cart_item';
    end if;
  end loop;

  -- Duplicate lines for the same item are merged.
  select jsonb_agg(jsonb_build_object('id', g.id, 'qty', g.qty))
  into v_req
  from (
    select (e->>'catalog_item_id')::uuid as id, sum((e->>'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_items) e
    group by 1
  ) g;

  if exists (select 1 from jsonb_to_recordset(v_req) as r(id uuid, qty integer) where r.qty > 99) then
    raise exception 'invalid_cart_item';
  end if;

  select count(*)::integer into v_requested
  from jsonb_to_recordset(v_req) as r(id uuid, qty integer);

  select count(*)::integer, (count(*) filter (where v.location is null))::integer
  into v_found, v_unroutable
  from jsonb_to_recordset(v_req) as r(id uuid, qty integer)
  join public.catalog_items ci on ci.id = r.id
  join public.vendors v on v.id = ci.vendor_id
  where ci.is_available and v.status = 'active';

  if v_found <> v_requested then
    raise exception 'item_unavailable';
  end if;
  if v_unroutable > 0 then
    raise exception 'vendor_not_routable';
  end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'catalog_item_id', ci.id,
      'vendor_id', ci.vendor_id,
      'name', ci.name,
      'quantity', r.qty,
      'unit_price_minor', ci.price_minor,
      'volume_l', ci.volume_l,
      'line_total_minor', ci.price_minor * r.qty
    ) order by ci.vendor_id, ci.id), '[]'::jsonb),
    sum(ci.price_minor * r.qty)::bigint,
    sum(ci.volume_l::bigint * r.qty)::bigint
  into v_lines, v_items_total, v_volume
  from jsonb_to_recordset(v_req) as r(id uuid, qty integer)
  join public.catalog_items ci on ci.id = r.id;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'vendor_id', s.vendor_id,
      'payout_tier', s.payout_tier,
      'commission_rate_bps', s.bps,
      'item_subtotal_minor', s.subtotal,
      'commission_minor', (s.subtotal * s.bps + 5000) / 10000,
      'vendor_share_minor', s.subtotal - (s.subtotal * s.bps + 5000) / 10000
    ) order by s.vendor_id), '[]'::jsonb),
    count(*)::integer
  into v_vendors, v_vendor_count
  from (
    select ci.vendor_id, v.payout_tier,
           public.commission_rate_bps(v.payout_tier) as bps,
           sum(ci.price_minor * r.qty)::bigint as subtotal
    from jsonb_to_recordset(v_req) as r(id uuid, qty integer)
    join public.catalog_items ci on ci.id = r.id
    join public.vendors v on v.id = ci.vendor_id
    group by ci.vendor_id, v.payout_tier
  ) s;

  v_class := public.vehicle_class_for_volume(v_volume);
  v_base := public.vehicle_class_base_fee_minor(v_class);
  v_batching := public.pickup_fee_minor(v_vendor_count);
  v_distance_fee := public.distance_fee_minor(p_route_distance_m);
  v_delivery := v_base + v_batching + v_distance_fee;

  return jsonb_build_object(
    'rule_version', '2026-10-v1',
    'lines', v_lines,
    'vendors', v_vendors,
    'vendor_count', v_vendor_count,
    'volume_l', v_volume,
    'vehicle_class', v_class,
    'distance_m', p_route_distance_m,
    'distance_bands', jsonb_build_array(
      jsonb_build_object('band', '0-3km', 'rate_minor_per_km', 200,
        'meters', least(p_route_distance_m, 3000)),
      jsonb_build_object('band', '3-10km', 'rate_minor_per_km', 400,
        'meters', least(greatest(p_route_distance_m - 3000, 0), 7000)),
      jsonb_build_object('band', '10km+', 'rate_minor_per_km', 550,
        'meters', greatest(p_route_distance_m - 10000, 0))
    ),
    'items_total_minor', v_items_total,
    'base_fee_minor', v_base,
    'batching_fee_minor', v_batching,
    'distance_fee_minor', v_distance_fee,
    'delivery_fee_minor', v_delivery,
    'tips_minor', p_tip_minor,
    'total_minor', v_items_total + v_delivery + p_tip_minor
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic order creation. The handoff PIN is created by the orders insert trigger.
-- ---------------------------------------------------------------------------

create function public.create_order_from_cart(
  p_customer_id uuid,
  p_items jsonb,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_route_distance_m integer,
  p_route_source text,
  p_provider public.payment_provider,
  p_client_request_id text,
  p_tip_minor bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.orders%rowtype;
  v_attempt public.payment_attempts%rowtype;
  v_quote jsonb;
  v_order_id uuid;
  v_ov_id uuid;
  v_vendor record;
  v_attempt_id uuid := gen_random_uuid();
  v_reference text;
begin
  if p_customer_id is null or not exists (select 1 from public.profiles where id = p_customer_id) then
    raise exception 'customer_not_found';
  end if;
  if p_dropoff_lat is null or p_dropoff_lng is null
     or p_dropoff_lat not between -90 and 90
     or p_dropoff_lng not between -180 and 180 then
    raise exception 'invalid_dropoff';
  end if;
  if p_route_source is null or length(p_route_source) not between 1 and 60 then
    raise exception 'route_source_required';
  end if;
  if p_client_request_id is null or length(p_client_request_id) not between 8 and 100 then
    raise exception 'client_request_id_required';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_customer_id::text || ':' || p_client_request_id, 0)
  );

  select * into v_existing
  from public.orders
  where customer_id = p_customer_id and client_request_id = p_client_request_id;
  if found then
    select * into v_attempt
    from public.payment_attempts
    where order_id = v_existing.id
    order by created_at, id
    limit 1;
    return jsonb_build_object(
      'replayed', true,
      'order_id', v_existing.id,
      'order_status', v_existing.status,
      'payment_attempt_id', v_attempt.id,
      'payment_reference', v_attempt.provider_reference,
      'payment_status', v_attempt.status,
      'amount_minor', v_attempt.amount_minor,
      'currency', 'ZAR'
    );
  end if;

  v_quote := public.quote_cart(p_items, p_route_distance_m, p_tip_minor);

  insert into public.orders (customer_id, dropoff_location, client_request_id)
  values (
    p_customer_id,
    extensions.st_setsrid(extensions.st_makepoint(p_dropoff_lng, p_dropoff_lat), 4326)::extensions.geography,
    p_client_request_id
  )
  returning id into v_order_id;

  for v_vendor in
    select x.vendor_id, x.payout_tier, x.commission_rate_bps,
           x.item_subtotal_minor, x.commission_minor, x.vendor_share_minor
    from jsonb_to_recordset(v_quote->'vendors') as x(
      vendor_id uuid, payout_tier text, commission_rate_bps integer,
      item_subtotal_minor bigint, commission_minor bigint, vendor_share_minor bigint
    )
    order by x.vendor_id
  loop
    insert into public.order_vendors (order_id, vendor_id)
    values (v_order_id, v_vendor.vendor_id)
    returning id into v_ov_id;

    insert into public.order_vendor_financials
      (order_vendor_id, item_subtotal_minor, commission_rate_bps, commission_minor,
       vendor_share_minor, payout_tier_snapshot)
    values
      (v_ov_id, v_vendor.item_subtotal_minor, v_vendor.commission_rate_bps,
       v_vendor.commission_minor, v_vendor.vendor_share_minor,
       v_vendor.payout_tier::public.vendor_payout_tier);

    insert into public.order_items
      (order_vendor_id, catalog_item_id, item_name_snapshot, quantity,
       unit_price_minor, volume_l_snapshot)
    select v_ov_id, x.catalog_item_id, x.name, x.quantity, x.unit_price_minor, x.volume_l
    from jsonb_to_recordset(v_quote->'lines') as x(
      catalog_item_id uuid, vendor_id uuid, name text, quantity integer,
      unit_price_minor bigint, volume_l integer
    )
    where x.vendor_id = v_vendor.vendor_id;
  end loop;

  insert into public.order_financials
    (order_id, items_total_minor, base_fee_minor, batching_fee_minor, distance_fee_minor,
     delivery_fee_minor, tips_minor, total_paid_minor, distance_m, pricing_snapshot)
  values (
    v_order_id,
    (v_quote->>'items_total_minor')::bigint,
    (v_quote->>'base_fee_minor')::bigint,
    (v_quote->>'batching_fee_minor')::bigint,
    (v_quote->>'distance_fee_minor')::bigint,
    (v_quote->>'delivery_fee_minor')::bigint,
    (v_quote->>'tips_minor')::bigint,
    (v_quote->>'total_minor')::bigint,
    p_route_distance_m,
    (v_quote - 'lines' - 'vendors')
      || jsonb_build_object('route_source', p_route_source, 'priced_at', now())
  );

  v_reference := 'GI' || replace(v_attempt_id::text, '-', '');
  insert into public.payment_attempts
    (id, order_id, provider, status, amount_minor, provider_reference, idempotency_key)
  values (
    v_attempt_id, v_order_id, p_provider, 'pending',
    (v_quote->>'total_minor')::bigint, v_reference,
    'payment:' || v_order_id::text || ':initial'
  );

  insert into public.order_status_events (order_id, actor_profile_id, from_status, to_status, reason)
  values (v_order_id, p_customer_id, null, 'pending_payment', 'order created');

  return jsonb_build_object(
    'replayed', false,
    'order_id', v_order_id,
    'order_status', 'pending_payment',
    'payment_attempt_id', v_attempt_id,
    'payment_reference', v_reference,
    'payment_status', 'pending',
    'amount_minor', (v_quote->>'total_minor')::bigint,
    'currency', 'ZAR',
    'quote', v_quote - 'lines' - 'vendors'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Payment confirmation: attempt -> succeeded, escrow credited, order released
-- for dispatch, all in one transaction. Safe to call any number of times.
-- ---------------------------------------------------------------------------

create function public.confirm_payment_and_credit_escrow(
  p_provider public.payment_provider,
  p_provider_reference text,
  p_amount_minor bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.payment_attempts%rowtype;
  v_order public.orders%rowtype;
  v_fin public.order_financials%rowtype;
  v_tx uuid := gen_random_uuid();
  v_prefix text;
  v_settlement uuid;
  v_escrow uuid;
begin
  select * into v_attempt
  from public.payment_attempts
  where provider = p_provider and provider_reference = p_provider_reference
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'unknown_reference');
  end if;

  if v_attempt.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'code', 'already_processed', 'order_id', v_attempt.order_id);
  end if;

  if v_attempt.status not in ('pending', 'failed') then
    return jsonb_build_object('ok', false, 'code', 'invalid_state', 'status', v_attempt.status);
  end if;

  select * into v_order from public.orders where id = v_attempt.order_id for update;
  select * into v_fin from public.order_financials where order_id = v_attempt.order_id;

  if p_currency is distinct from 'ZAR'
     or p_amount_minor is distinct from v_attempt.amount_minor
     or v_attempt.amount_minor <> v_fin.total_paid_minor then
    update public.payment_attempts
    set status = 'reconciliation_required', updated_at = now()
    where id = v_attempt.id;
    return jsonb_build_object(
      'ok', false, 'code', 'amount_mismatch', 'order_id', v_attempt.order_id,
      'expected_minor', v_attempt.amount_minor, 'received_minor', p_amount_minor
    );
  end if;

  -- Funds are in custody from this point, so the capture is always recorded.
  v_prefix := 'payment:' || v_attempt.id::text || ':capture:';
  v_settlement := private.ledger_account('platform', null, null, 'provider_settlement');
  v_escrow := private.ledger_account('platform', null, null, 'escrow_clearing');

  insert into public.ledger_entries
    (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
  values
    (v_tx, v_settlement, v_attempt.order_id, 'debit', v_attempt.amount_minor,
     'payment_capture', v_prefix || 'settlement_debit'),
    (v_tx, v_escrow, v_attempt.order_id, 'credit', v_attempt.amount_minor,
     'payment_capture', v_prefix || 'escrow_credit');

  if v_order.status <> 'pending_payment' then
    update public.payment_attempts
    set status = 'reconciliation_required', updated_at = now()
    where id = v_attempt.id;
    return jsonb_build_object(
      'ok', false, 'code', 'order_not_payable',
      'order_id', v_attempt.order_id, 'status', v_order.status
    );
  end if;

  update public.payment_attempts
  set status = 'succeeded', updated_at = now()
  where id = v_attempt.id;

  update public.orders set status = 'ready_for_dispatch' where id = v_attempt.order_id;
  update public.order_vendors set status = 'ready_for_dispatch' where order_id = v_attempt.order_id;

  insert into public.order_status_events (order_id, from_status, to_status, reason)
  values (v_attempt.order_id, 'pending_payment', 'ready_for_dispatch', 'payment confirmed');

  return jsonb_build_object(
    'ok', true, 'code', 'confirmed',
    'order_id', v_attempt.order_id, 'dispatch_required', true
  );
end;
$$;

-- A failure notice never overrides a settled attempt.
create function public.fail_payment_attempt(
  p_provider public.payment_provider,
  p_provider_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt_id uuid;
begin
  update public.payment_attempts
  set status = 'failed', updated_at = now()
  where provider = p_provider
    and provider_reference = p_provider_reference
    and status = 'pending'
  returning id into v_attempt_id;

  if v_attempt_id is null then
    return jsonb_build_object('ok', true, 'code', 'ignored');
  end if;
  return jsonb_build_object('ok', true, 'code', 'marked_failed');
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function public.dispatch_next_driver(uuid, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.dispatch_next_driver(uuid, integer, integer, integer) to service_role;

revoke all on function public.vehicle_class_for_volume(bigint) from public, anon;
revoke all on function public.vehicle_class_base_fee_minor(public.vehicle_class) from public, anon;
revoke all on function public.distance_fee_minor(bigint) from public, anon;
revoke all on function public.pickup_fee_minor(integer) from public, anon;
revoke all on function public.commission_rate_bps(public.vendor_payout_tier) from public, anon;
grant execute on function public.vehicle_class_for_volume(bigint) to authenticated, service_role;
grant execute on function public.vehicle_class_base_fee_minor(public.vehicle_class) to authenticated, service_role;
grant execute on function public.distance_fee_minor(bigint) to authenticated, service_role;
grant execute on function public.pickup_fee_minor(integer) to authenticated, service_role;
grant execute on function public.commission_rate_bps(public.vendor_payout_tier) to authenticated, service_role;

revoke all on function public.quote_cart(jsonb, integer, bigint) from public, anon, authenticated;
revoke all on function public.create_order_from_cart(
  uuid, jsonb, double precision, double precision, integer, text, public.payment_provider, text, bigint
) from public, anon, authenticated;
revoke all on function public.confirm_payment_and_credit_escrow(public.payment_provider, text, bigint, text)
  from public, anon, authenticated;
revoke all on function public.fail_payment_attempt(public.payment_provider, text)
  from public, anon, authenticated;

grant execute on function public.quote_cart(jsonb, integer, bigint) to service_role;
grant execute on function public.create_order_from_cart(
  uuid, jsonb, double precision, double precision, integer, text, public.payment_provider, text, bigint
) to service_role;
grant execute on function public.confirm_payment_and_credit_escrow(public.payment_provider, text, bigint, text)
  to service_role;
grant execute on function public.fail_payment_attempt(public.payment_provider, text) to service_role;
