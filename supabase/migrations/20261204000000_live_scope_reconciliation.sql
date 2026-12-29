-- Live Production Scope reconciliation: Zone 1, OB4B payouts, COD prohibition,
-- vehicle/courier pricing, Drop Pool carts, and call-record retention.

-- 1. Cash and cash-on-arrival payments permanently unavailable
update public.payment_transactions
set provider = 'wallet',
    rail = 'wallet',
    status = case when status in ('initiated', 'pending_redirect') then 'cancelled' else status end
where lower(coalesce(provider, '')) in ('cash', 'cash_on_delivery')
   or lower(coalesce(rail, '')) in ('cash', 'cash_on_delivery');

alter table public.payment_transactions drop constraint if exists payment_transactions_provider_check;
alter table public.payment_transactions drop constraint if exists payment_transactions_rail_check;
alter table public.payment_transactions
  add constraint payment_transactions_provider_check
  check (provider in ('ozow', 'stitch', 'wallet')),
  add constraint payment_transactions_rail_check
  check (rail in ('instant_eft', 'payshap', 'capitec_pay', 'card', 'wallet'));

-- 2. Live vehicle classes and courier options
alter table public.driver_profiles
  add column if not exists active_vehicle_class text;
update public.driver_profiles
set active_vehicle_class = case
  when active_vehicle_class in ('bicycle', 'e_bike', 'motorbike', 'car', 'bakkie', 'truck') then active_vehicle_class
  else 'bicycle'
end;
alter table public.driver_profiles
  alter column active_vehicle_class set default 'bicycle',
  alter column active_vehicle_class set not null;
alter table public.driver_profiles drop constraint if exists driver_profiles_active_vehicle_class_check;
alter table public.driver_profiles
  add constraint driver_profiles_active_vehicle_class_check
  check (active_vehicle_class in ('bicycle', 'e_bike', 'motorbike', 'car', 'bakkie', 'truck'));

alter table public.driver_vehicles
  add column if not exists vehicle_class text;
update public.driver_vehicles
set vehicle_class = case
  when vehicle_class in ('bicycle', 'e_bike', 'motorbike', 'car', 'bakkie', 'truck') then vehicle_class
  else 'bicycle'
end;
alter table public.driver_vehicles
  alter column vehicle_class set default 'bicycle',
  alter column vehicle_class set not null;
alter table public.driver_vehicles drop constraint if exists driver_vehicles_vehicle_class_check;
alter table public.driver_vehicles
  add constraint driver_vehicles_vehicle_class_check
  check (vehicle_class in ('bicycle', 'e_bike', 'motorbike', 'car', 'bakkie', 'truck'));

alter table public.orders
  add column if not exists courier_option text not null default 'standard_batch'
    check (courier_option in ('standard_batch', 'priority_express', 'heavy_bulk', 'hub_retainer', 'p2p_errand', 'heading_home')),
  add column if not exists vehicle_class text not null default 'bicycle'
    check (vehicle_class in ('bicycle', 'e_bike', 'motorbike', 'car', 'bakkie', 'truck')),
  add column if not exists corridor_extra_stops integer not null default 0
    check (corridor_extra_stops between 0 and 2);

alter table public.system_config
  add column if not exists feature_flags jsonb not null default '{
    "phase2_unlocked":false,
    "corridor_bundling":false,
    "p2p_errand":false,
    "webrtc_voice_calls":false,
    "bakkie_and_shuttle":false,
    "restock_float":false,
    "get_it_pass":false
  }'::jsonb
  check (jsonb_typeof(feature_flags) = 'object');

alter table public.system_config
  alter column payout_fee_schedule set default '{
    "min_withdrawal_minor":5000,
    "ob4b_sb_batch_fee_minor":200,
    "ob4b_interbank_batch_fee_minor":450,
    "instant_payshap_rtc_fee_minor":750,
    "instant_ozow_stitch_fee_minor":1350,
    "restock_float_fee_minor":0
  }'::jsonb;
update public.system_config
set payout_fee_schedule = '{
  "min_withdrawal_minor":5000,
  "ob4b_sb_batch_fee_minor":200,
  "ob4b_interbank_batch_fee_minor":450,
  "instant_payshap_rtc_fee_minor":750,
  "instant_ozow_stitch_fee_minor":1350,
  "restock_float_fee_minor":0
}'::jsonb
where id = true;

-- 3. Phase-1 payout modes and Standard Bank OB4B rail
alter table public.vendor_payout_requests drop constraint if exists vendor_payout_requests_payout_speed_check;
alter table public.vendor_payout_requests
  add constraint vendor_payout_requests_payout_speed_check
  check (payout_speed in (
    'ob4b_sb_batch','ob4b_interbank_batch','instant_payshap_rtc',
    'instant_ozow_stitch','restock_float_credit'
  ));

alter table public.driver_payout_requests
  alter column payout_speed set default 'ob4b_sb_batch';
alter table public.driver_payout_requests drop constraint if exists driver_payout_requests_payout_speed_check;
alter table public.driver_payout_requests
  add constraint driver_payout_requests_payout_speed_check
  check (payout_speed in (
    'ob4b_sb_batch','ob4b_interbank_batch','instant_payshap_rtc',
    'instant_ozow_stitch','restock_float_credit'
  ));
update public.vendor_payout_requests
set payout_speed = case payout_speed
  when 'scheduled_batch' then 'ob4b_sb_batch'
  when 'instant_rtc' then 'instant_payshap_rtc'
  when 'instant_stitch' then 'instant_ozow_stitch'
  else payout_speed
end
where payout_speed in ('scheduled_batch', 'instant_rtc', 'instant_stitch');
update public.driver_payout_requests
set payout_speed = case payout_speed
  when 'scheduled_batch' then 'ob4b_sb_batch'
  when 'instant_rtc' then 'instant_payshap_rtc'
  when 'instant_stitch' then 'instant_ozow_stitch'
  else payout_speed
end
where payout_speed in ('scheduled_batch', 'instant_rtc', 'instant_stitch');

alter table public.payout_disbursements drop constraint if exists payout_disbursements_rail_check;
alter table public.payout_disbursements
  add constraint payout_disbursements_rail_check
  check (rail in ('standard_bank_ob4b', 'ozow_payout', 'stitch_payout', 'restock_float'));

create or replace function public.request_recipient_payout(
  p_recipient_type text,
  p_gross_requested_minor bigint,
  p_payout_speed text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_vendor_id uuid;
  v_bank jsonb;
  v_account_id uuid;
  v_balance bigint;
  v_reserved bigint;
  v_fee bigint;
  v_request_id uuid;
  v_schedule jsonb;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_recipient_type not in ('vendor', 'driver')
     or p_payout_speed not in (
       'ob4b_sb_batch','ob4b_interbank_batch','instant_payshap_rtc',
       'instant_ozow_stitch','restock_float_credit'
     )
     or p_gross_requested_minor is null then
    raise exception 'invalid_payout_request';
  end if;
  select payout_fee_schedule into v_schedule from public.system_config where id = true;
  if p_gross_requested_minor < coalesce((v_schedule->>'min_withdrawal_minor')::bigint, 5000) then
    raise exception 'invalid_payout_request';
  end if;
  v_fee := case p_payout_speed
    when 'ob4b_sb_batch' then coalesce((v_schedule->>'ob4b_sb_batch_fee_minor')::bigint, 200)
    when 'ob4b_interbank_batch' then coalesce((v_schedule->>'ob4b_interbank_batch_fee_minor')::bigint, 450)
    when 'instant_payshap_rtc' then coalesce((v_schedule->>'instant_payshap_rtc_fee_minor')::bigint, 750)
    when 'instant_ozow_stitch' then coalesce((v_schedule->>'instant_ozow_stitch_fee_minor')::bigint, 1350)
    else coalesce((v_schedule->>'restock_float_fee_minor')::bigint, 0)
  end;
  if p_gross_requested_minor <= v_fee then raise exception 'payout_net_not_positive'; end if;

  if p_recipient_type = 'vendor' then
    select id, payout_bank_details into v_vendor_id, v_bank
    from public.vendors where owner_id = v_user_id for update;
    if not found then raise exception 'vendor_owner_required'; end if;
    if exists (select 1 from public.vendors where id = v_vendor_id and payout_hold) then raise exception 'payout_on_hold'; end if;
    select id into v_account_id from public.ledger_accounts
      where owner_type = 'vendor' and vendor_id = v_vendor_id and account_type = 'vendor_payable'
      for update;
    if not found then raise exception 'insufficient_available_balance'; end if;
    select coalesce(sum(case when direction = 'credit' then amount_minor else -amount_minor end), 0)
      into v_balance from public.ledger_entries where account_id = v_account_id;
    select coalesce(sum(gross_requested_minor), 0) into v_reserved
      from public.vendor_payout_requests where vendor_id = v_vendor_id and status <> 'rejected';
    if v_bank is null or v_bank = '{}'::jsonb then raise exception 'bank_details_required'; end if;
    if p_gross_requested_minor > greatest(v_balance - v_reserved, 0) then raise exception 'insufficient_available_balance'; end if;
    insert into public.vendor_payout_requests (
      vendor_id, requested_by, payout_speed, gross_requested_minor,
      processing_fee_minor, net_disbursed_minor, bank_snapshot
    ) values (
      v_vendor_id, v_user_id, p_payout_speed, p_gross_requested_minor,
      v_fee, p_gross_requested_minor - v_fee, v_bank
    ) returning id into v_request_id;
  else
    select payout_bank_details into v_bank from public.driver_profiles
      where profile_id = v_user_id and is_verified for update;
    if not found then raise exception 'verified_driver_required'; end if;
    if exists (select 1 from public.driver_profiles where profile_id = v_user_id and payout_hold) then raise exception 'payout_on_hold'; end if;
    select id into v_account_id from public.ledger_accounts
      where owner_type = 'profile' and profile_id = v_user_id and account_type = 'driver_payable'
      for update;
    if not found then raise exception 'insufficient_available_balance'; end if;
    select coalesce(sum(case when direction = 'credit' then amount_minor else -amount_minor end), 0)
      into v_balance from public.ledger_entries where account_id = v_account_id;
    select coalesce(sum(gross_requested_minor), 0) into v_reserved
      from public.driver_payout_requests where driver_id = v_user_id and status <> 'rejected';
    if v_bank is null or v_bank = '{}'::jsonb then raise exception 'bank_details_required'; end if;
    if p_gross_requested_minor > greatest(v_balance - v_reserved, 0) then raise exception 'insufficient_available_balance'; end if;
    insert into public.driver_payout_requests (
      driver_id, amount_minor, status, bank_snapshot, payout_speed,
      gross_requested_minor, processing_fee_minor, net_disbursed_minor
    ) values (
      v_user_id, p_gross_requested_minor - v_fee, 'requested', v_bank,
      p_payout_speed, p_gross_requested_minor, v_fee, p_gross_requested_minor - v_fee
    ) returning id into v_request_id;
  end if;
  return jsonb_build_object(
    'id', v_request_id, 'gross_requested_minor', p_gross_requested_minor,
    'processing_fee_minor', v_fee, 'net_disbursed_minor', p_gross_requested_minor - v_fee,
    'payout_speed', p_payout_speed, 'status', 'requested'
  );
end;
$$;
revoke all on function public.request_recipient_payout(text, bigint, text) from public, anon;
grant execute on function public.request_recipient_payout(text, bigint, text) to authenticated;

-- 4. Tiered Zone-1 delivery fee functions
create or replace function public.distance_fee_minor(p_distance_m integer)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select
    ceil(least(greatest(p_distance_m, 0), 3000)::numeric / 1000 * 200)
    + ceil(greatest(least(p_distance_m, 5000) - 3000, 0)::numeric / 1000 * 250)
    + ceil(greatest(p_distance_m - 5000, 0)::numeric / 1000 * 300);
$$;

create or replace function public.live_vehicle_base_fee_minor(p_vehicle_class text)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case p_vehicle_class
    when 'bicycle' then 1200
    when 'e_bike' then 1200
    when 'motorbike' then 1500
    when 'car' then 2200
    when 'bakkie' then 10000
    when 'truck' then 25000
    else null
  end;
$$;

create or replace function public.live_delivery_fee_breakdown(
  p_distance_m integer,
  p_vehicle_class text,
  p_courier_option text default 'standard_batch',
  p_extra_stops integer default 0
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_base bigint;
  v_distance bigint;
  v_surcharge bigint := 0;
  v_extra bigint := greatest(p_extra_stops, 0) * 600;
  v_delivery bigint;
begin
  v_base := public.live_vehicle_base_fee_minor(p_vehicle_class);
  if v_base is null then raise exception 'invalid_vehicle_class'; end if;
  if p_courier_option not in ('standard_batch','priority_express','heavy_bulk','hub_retainer','p2p_errand','heading_home') then
    raise exception 'invalid_courier_option';
  end if;
  if p_distance_m is null or p_distance_m < 0 or p_distance_m > 200000 then raise exception 'invalid_distance'; end if;
  v_distance := public.distance_fee_minor(p_distance_m);
  v_surcharge := case p_courier_option
    when 'priority_express' then 1000
    when 'heavy_bulk' then 2500
    else 0
  end;
  v_delivery := v_base + v_distance + v_surcharge + v_extra;
  return jsonb_build_object(
    'vehicle_base_minor', v_base,
    'tiered_distance_minor', v_distance,
    'courier_surcharge_minor', v_surcharge,
    'extra_stop_minor', v_extra,
    'delivery_fee_minor', v_delivery,
    'courier_split_minor', case when p_courier_option = 'priority_express'
      then (v_surcharge * 70 / 100) else 0 end
  );
end;
$$;

create or replace function public.quote_cart(
  p_items jsonb,
  p_route_distance_m integer,
  p_tip_minor bigint default 0,
  p_vehicle_class text default 'bicycle',
  p_courier_option text default 'standard_batch',
  p_extra_stops integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_items_total bigint := 0;
  v_volume bigint := 0;
  v_vendor_count integer := 0;
  v_lines jsonb := '[]'::jsonb;
  v_vendors jsonb := '[]'::jsonb;
  v_minimum bigint := 3000;
  v_small_threshold bigint := 10000;
  v_small_fee bigint := 300;
  v_breakdown jsonb;
  v_delivery bigint;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'cart_empty'; end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'cart_too_large'; end if;
  if p_route_distance_m is null or p_route_distance_m < 0 or p_route_distance_m > 200000 then raise exception 'route_distance_required'; end if;
  if p_tip_minor is null or p_tip_minor < 0 or p_tip_minor > 100000 then raise exception 'invalid_tip'; end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'catalog_item_id', ci.id, 'vendor_id', ci.vendor_id, 'name', ci.name,
      'quantity', r.qty, 'unit_price_minor', ci.price_minor,
      'volume_l', ci.volume_l, 'line_total_minor', ci.price_minor * r.qty
    ) order by ci.vendor_id, ci.id), '[]'::jsonb),
    coalesce(sum(ci.price_minor * r.qty), 0)::bigint,
    coalesce(sum(ci.volume_l * r.qty), 0)::bigint,
    count(distinct ci.vendor_id)::integer
  into v_lines, v_items_total, v_volume, v_vendor_count
  from (
    select (e->>'catalog_item_id')::uuid id,
           sum((e->>'quantity')::integer)::integer qty
    from jsonb_array_elements(p_items) e
    group by 1
  ) r
  join public.catalog_items ci on ci.id = r.id
  join public.vendors v on v.id = ci.vendor_id
  where ci.is_available and v.status = 'active';
  if v_items_total < v_minimum then raise exception 'minimum_item_subtotal_not_met'; end if;

  select
    coalesce((checkout_fee_rules->>'min_item_subtotal_minor')::bigint, v_minimum),
    coalesce((checkout_fee_rules->>'small_order_threshold_minor')::bigint, v_small_threshold),
    coalesce((checkout_fee_rules->>'small_order_fee_minor')::bigint, v_small_fee)
  into v_minimum, v_small_threshold, v_small_fee
  from public.system_config where id = true;
  if v_items_total < v_minimum then raise exception 'minimum_item_subtotal_not_met'; end if;
  if v_items_total >= v_small_threshold then v_small_fee := 0; end if;

  v_breakdown := public.live_delivery_fee_breakdown(p_route_distance_m, p_vehicle_class, p_courier_option, p_extra_stops);
  v_delivery := (v_breakdown->>'delivery_fee_minor')::bigint;

  select coalesce(jsonb_agg(jsonb_build_object(
      'vendor_id', s.vendor_id, 'payout_tier', s.payout_tier,
      'commission_rate_bps', s.bps,
      'item_subtotal_minor', s.subtotal,
      'commission_minor', (s.subtotal * s.bps + 5000) / 10000,
      'vendor_share_minor', s.subtotal - (s.subtotal * s.bps + 5000) / 10000
    ) order by s.vendor_id), '[]'::jsonb)
  into v_vendors
  from (
    select ci.vendor_id, v.payout_tier,
      coalesce(v.custom_commission_rate_bps, public.commission_rate_bps(v.payout_tier)) bps,
      sum(ci.price_minor * r.qty)::bigint subtotal
    from (
      select (e->>'catalog_item_id')::uuid id, sum((e->>'quantity')::integer)::integer qty
      from jsonb_array_elements(p_items) e group by 1
    ) r
    join public.catalog_items ci on ci.id = r.id
    join public.vendors v on v.id = ci.vendor_id
    group by ci.vendor_id, v.payout_tier
  ) s;

  return jsonb_build_object(
    'rule_version','202612-live-scope',
    'lines',v_lines,'vendors',v_vendors,'vendor_count',v_vendor_count,
    'volume_l',v_volume,'vehicle_class',p_vehicle_class,
    'courier_option',p_courier_option,'corridor_extra_stops',p_extra_stops,
    'distance_m',p_route_distance_m,
    'distance_bands',jsonb_build_array(
      jsonb_build_object('band','0-3km','rate_minor_per_km',200,'meters',least(p_route_distance_m,3000)),
      jsonb_build_object('band','3-5km','rate_minor_per_km',250,'meters',greatest(least(p_route_distance_m,5000)-3000,0)),
      jsonb_build_object('band','over-5km','rate_minor_per_km',300,'meters',greatest(p_route_distance_m-5000,0))
    ),
    'items_total_minor',v_items_total,
    'vehicle_base_fee_minor',(v_breakdown->>'vehicle_base_minor')::bigint,
    'base_fee_minor',(v_breakdown->>'vehicle_base_minor')::bigint,
    'distance_fee_minor',(v_breakdown->>'tiered_distance_minor')::bigint,
    'courier_surcharge_minor',(v_breakdown->>'courier_surcharge_minor')::bigint,
    'extra_stop_minor',(v_breakdown->>'extra_stop_minor')::bigint,
    'batching_fee_minor',0,
    'checkout_fee_minor',v_small_fee,
    'base_fee_amount_minor',v_small_fee,
    'small_order_fee_minor',v_small_fee,
    'delivery_fee_minor',v_delivery,
    'tips_minor',p_tip_minor,
    'total_minor',v_items_total+v_delivery+v_small_fee+p_tip_minor
  );
end;
$$;

create or replace function public.quote_cart(p_items jsonb, p_route_distance_m integer, p_tip_minor bigint default 0)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.quote_cart(p_items,p_route_distance_m,p_tip_minor,'bicycle','standard_batch',0);
$$;
revoke all on function public.quote_cart(jsonb, integer, bigint, text, text, integer) from public, anon;
grant execute on function public.quote_cart(jsonb, integer, bigint, text, text, integer) to authenticated, service_role;
revoke all on function public.quote_cart(jsonb, integer, bigint) from public, anon, authenticated;
grant execute on function public.quote_cart(jsonb, integer, bigint) to authenticated, service_role;

-- 5. Drop Pool group carts
create table if not exists public.drop_pool_carts (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique check (length(invite_code) between 6 and 32),
  host_user_id uuid not null references auth.users(id) on delete restrict,
  vendor_id uuid references public.vendors(id) on delete set null,
  dropoff_address_id uuid references public.buyer_addresses(id) on delete set null,
  status text not null default 'open' check (status in ('open','locked','ordered','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists public.drop_pool_members (
  id uuid primary key default gen_random_uuid(),
  pool_id uuid not null references public.drop_pool_carts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete restrict,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  delivery_share_minor bigint not null default 0 check (delivery_share_minor >= 0),
  payment_reference text,
  paid_at timestamptz,
  unique(pool_id, user_id)
);
alter table public.drop_pool_members
  add column if not exists created_at timestamptz not null default now();
alter table public.drop_pool_carts enable row level security;
alter table public.drop_pool_members enable row level security;
alter table public.drop_pool_carts force row level security;
alter table public.drop_pool_members force row level security;
revoke all on public.drop_pool_carts, public.drop_pool_members from public, anon, authenticated;
grant select on public.drop_pool_carts, public.drop_pool_members to authenticated;
drop policy if exists drop_pool_carts_participant_read on public.drop_pool_carts;
create policy drop_pool_carts_participant_read on public.drop_pool_carts
  for select to authenticated using (
    host_user_id = (select auth.uid())
    or exists (select 1 from public.drop_pool_members m where m.pool_id = id and m.user_id = (select auth.uid()))
    or private.is_unified_control_admin()
  );
drop policy if exists drop_pool_members_participant_read on public.drop_pool_members;
create policy drop_pool_members_participant_read on public.drop_pool_members
  for select to authenticated using (
    user_id = (select auth.uid())
    or exists (select 1 from public.drop_pool_carts p where p.id = pool_id and p.host_user_id = (select auth.uid()))
    or private.is_unified_control_admin()
  );

-- 6. Voice call metadata and 7-day purge
create table if not exists public.order_call_logs (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.order_chat_threads(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  booking_id uuid references public.service_bookings(id) on delete cascade,
  caller_id uuid not null references auth.users(id) on delete restrict,
  caller_role text not null check (caller_role in ('buyer','vendor','driver','admin')),
  callee_role text not null check (callee_role in ('buyer','vendor','driver','admin')),
  call_mode text not null check (call_mode in ('gsm_direct','whatsapp_call','webrtc_in_app')),
  status text not null default 'initiated',
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  recording_path text,
  recording_mime text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  check (num_nonnulls(order_id, booking_id) <= 1)
);
create index if not exists order_call_logs_expires_idx on public.order_call_logs(expires_at);
alter table public.order_call_logs enable row level security;
alter table public.order_call_logs force row level security;
revoke all on public.order_call_logs from public, anon, authenticated;
grant select on public.order_call_logs to authenticated;
drop policy if exists order_call_logs_participant_read on public.order_call_logs;
create policy order_call_logs_participant_read on public.order_call_logs
  for select to authenticated using (
    caller_id = (select auth.uid())
    or exists (
      select 1 from public.order_chat_threads t
      where t.id = thread_id
        and (
          t.buyer_id = (select auth.uid())
          or t.driver_id = (select auth.uid())
          or exists (select 1 from public.vendors v where v.id = t.vendor_id and v.owner_id = (select auth.uid()))
          or private.is_unified_control_admin()
        )
    )
  );

create or replace function public.purge_expired_order_calls()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.order_call_logs where expires_at <= now();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.purge_expired_order_calls() from public, anon, authenticated;
grant execute on function public.purge_expired_order_calls() to service_role;

create or replace function public.log_order_call(
  p_thread_id uuid,
  p_call_mode text,
  p_status text default 'initiated',
  p_duration_seconds integer default 0,
  p_recording_path text default null,
  p_recording_mime text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_thread public.order_chat_threads%rowtype;
  v_role text;
  v_callee text;
  v_call_id uuid;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if p_call_mode not in ('gsm_direct','whatsapp_call','webrtc_in_app') then raise exception 'invalid_call_mode'; end if;
  if p_duration_seconds not between 0 and 86400 then raise exception 'invalid_call_duration'; end if;
  select * into v_thread from public.order_chat_threads where id=p_thread_id;
  if not found then raise exception 'chat_thread_not_found'; end if;
  if v_thread.buyer_id=v_user then v_role:='buyer';
  elsif v_thread.driver_id=v_user then v_role:='driver';
  elsif exists (select 1 from public.vendors v where v.id=v_thread.vendor_id and v.owner_id=v_user)
       or private.is_active_vendor_staff(v_thread.vendor_id,'manager') then v_role:='vendor';
  elsif private.is_unified_control_admin() then v_role:='admin';
  else raise exception 'chat_participant_required'; end if;
  if v_role='buyer' then
    v_callee := case when v_thread.channel_type='buyer_driver' then 'driver'
                     when v_thread.channel_type='buyer_vendor' then 'vendor'
                     else 'admin' end;
  elsif v_role='vendor' then v_callee := 'buyer';
  elsif v_role='driver' then v_callee := 'buyer';
  else v_callee := 'buyer'; end if;
  insert into public.order_call_logs (
    thread_id,order_id,booking_id,caller_id,caller_role,callee_role,
    call_mode,status,duration_seconds,recording_path,recording_mime,
    expires_at
  ) values (
    p_thread_id,v_thread.order_id,v_thread.booking_id,v_user,v_role,v_callee,
    p_call_mode,p_status,p_duration_seconds,p_recording_path,p_recording_mime,
    now()+interval '7 days'
  ) returning id into v_call_id;
  insert into public.order_chat_messages (
    thread_id,sender_id,sender_role,body,quick_reply_tag
  ) values (
    p_thread_id,v_user,v_role,
    case p_call_mode
      when 'gsm_direct' then 'GSM call initiated'
      when 'whatsapp_call' then 'WhatsApp call link opened'
      else 'In-app voice call initiated'
    end,
    null
  );
  return jsonb_build_object('ok',true,'call_id',v_call_id,'expires_at',(now()+interval '7 days'));
end;
$$;
revoke all on function public.log_order_call(uuid,text,text,integer,text,text) from public, anon;
grant execute on function public.log_order_call(uuid,text,text,integer,text,text) to authenticated;

create or replace function public.create_drop_pool(
  p_vendor_id uuid,
  p_dropoff_address_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_pool_id uuid;
  v_code text;
  v_subtotal bigint := 0;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'invalid_drop_pool_items'; end if;
  if p_dropoff_address_id is not null and not exists (
    select 1 from public.buyer_addresses where id=p_dropoff_address_id and user_id=v_user
  ) then raise exception 'dropoff_address_not_owned'; end if;
  select coalesce(sum((e->>'subtotal_minor')::bigint),0) into v_subtotal
  from jsonb_array_elements(p_items) e;
  if v_subtotal < 0 then raise exception 'invalid_drop_pool_items'; end if;
  v_code := upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  insert into public.drop_pool_carts (
    invite_code,host_user_id,vendor_id,dropoff_address_id,status,expires_at
  ) values (
    v_code,v_user,p_vendor_id,p_dropoff_address_id,'open',now()+interval '24 hours'
  ) returning id into v_pool_id;
  insert into public.drop_pool_members (
    pool_id,user_id,items,subtotal_minor,delivery_share_minor
  ) values (v_pool_id,v_user,p_items,v_subtotal,0);
  return jsonb_build_object('pool_id',v_pool_id,'invite_code',v_code);
end;
$$;
revoke all on function public.create_drop_pool(uuid,uuid,jsonb) from public, anon;
grant execute on function public.create_drop_pool(uuid,uuid,jsonb) to authenticated;

create or replace function public.join_drop_pool(p_invite_code text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_pool public.drop_pool_carts%rowtype;
  v_subtotal bigint := 0;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if p_invite_code is null or length(trim(p_invite_code)) not between 6 and 32 then
    raise exception 'invalid_drop_pool_invite';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'invalid_drop_pool_items'; end if;
  select * into v_pool from public.drop_pool_carts
  where invite_code=upper(trim(p_invite_code)) and status='open' and expires_at>now()
  for update;
  if not found then raise exception 'drop_pool_not_joinable'; end if;
  select coalesce(sum((e->>'subtotal_minor')::bigint),0) into v_subtotal
  from jsonb_array_elements(p_items) e;
  insert into public.drop_pool_members (
    pool_id,user_id,items,subtotal_minor,delivery_share_minor
  ) values (v_pool.id,v_user,p_items,v_subtotal,0)
  on conflict (pool_id,user_id) do update
  set items=excluded.items,subtotal_minor=excluded.subtotal_minor;
  return jsonb_build_object('pool_id',v_pool.id,'invite_code',v_pool.invite_code);
end;
$$;
revoke all on function public.join_drop_pool(text,jsonb) from public, anon;
grant execute on function public.join_drop_pool(text,jsonb) to authenticated;

create or replace function public.allocate_drop_pool_delivery(
  p_pool_id uuid,
  p_delivery_fee_minor bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_pool public.drop_pool_carts%rowtype;
  v_total bigint;
  v_allocated bigint := 0;
  v_remaining bigint;
  v_member_count bigint;
  v_member record;
  v_share bigint;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if p_delivery_fee_minor is null or p_delivery_fee_minor < 0 then raise exception 'invalid_delivery_share'; end if;
  select * into v_pool from public.drop_pool_carts where id=p_pool_id for update;
  if not found then raise exception 'drop_pool_not_found'; end if;
  if v_pool.host_user_id<>v_user and not private.is_unified_control_admin() then
    raise exception 'drop_pool_host_required';
  end if;
  select coalesce(sum(subtotal_minor),0) into v_total
  from public.drop_pool_members where pool_id=p_pool_id;
  select count(*) into v_member_count
  from public.drop_pool_members where pool_id=p_pool_id;
  if v_total<=0 then
    update public.drop_pool_members set delivery_share_minor=0 where pool_id=p_pool_id;
  else
    v_remaining := p_delivery_fee_minor;
    v_allocated := 0;
    for v_member in
      select id,subtotal_minor,row_number() over (order by created_at,id) rn
      from public.drop_pool_members where pool_id=p_pool_id
      order by created_at,id
    loop
      if v_member.rn=v_member_count then
        v_share := v_remaining;
      else
        v_share := p_delivery_fee_minor*v_member.subtotal_minor/v_total;
        v_remaining := v_remaining-v_share;
      end if;
      update public.drop_pool_members
      set delivery_share_minor=v_share
      where id=v_member.id;
      v_allocated := v_allocated+v_share;
    end loop;
  end if;
  update public.drop_pool_carts set status='locked' where id=p_pool_id;
  return jsonb_build_object('ok',true,'delivery_fee_minor',p_delivery_fee_minor);
end;
$$;
revoke all on function public.allocate_drop_pool_delivery(uuid,bigint) from public, anon;
grant execute on function public.allocate_drop_pool_delivery(uuid,bigint) to authenticated;

create or replace function public.mark_drop_pool_member_paid(
  p_pool_id uuid,
  p_payment_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if p_payment_reference is null or length(trim(p_payment_reference)) not between 8 and 100 then
    raise exception 'invalid_payment_reference';
  end if;
  update public.drop_pool_members
  set payment_reference=trim(p_payment_reference),paid_at=coalesce(paid_at,now())
  where pool_id=p_pool_id and user_id=v_user;
  if not found then raise exception 'drop_pool_member_not_found'; end if;
  return jsonb_build_object('ok',true,'payment_reference',trim(p_payment_reference));
end;
$$;
revoke all on function public.mark_drop_pool_member_paid(uuid,text) from public, anon;
grant execute on function public.mark_drop_pool_member_paid(uuid,text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-call-recordings', 'order-call-recordings', false, 10485760,
  array['audio/webm','audio/ogg','audio/opus','audio/mpeg'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if to_regclass('cron.job') is not null then
    if not exists (select 1 from cron.job where jobname = 'purge-expired-order-calls') then
      perform cron.schedule('purge-expired-order-calls', '15 2 * * *',
        'select public.purge_expired_order_calls()');
    end if;
  end if;
end;
$$;

create or replace function public.create_admin_disbursement_batch(p_items jsonb, p_rail text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_disbursement_id uuid := gen_random_uuid();
  v_reference text := 'GIN-DISB-' || replace(v_disbursement_id::text, '-', '');
  v_item jsonb;
  v_recipient text;
  v_recipient_id uuid;
  v_gross bigint;
  v_fee bigint;
  v_net bigint;
  v_name text;
  v_bank jsonb;
  v_order_id uuid;
  v_booking_id uuid;
  v_vendor_request_id uuid;
  v_driver_request_id uuid;
  v_recipient_type text;
begin
  if v_actor is null or not private.is_unified_control_admin() then raise exception 'master_admin_required'; end if;
  if p_rail not in ('standard_bank_ob4b','discovery_eft_batch','ozow_payout','stitch_payout','restock_float')
     or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 500 then
    raise exception 'invalid_disbursement_batch';
  end if;
  v_recipient_type := p_items->0->>'recipient_type';
  if v_recipient_type not in ('vendor','driver') then raise exception 'invalid_disbursement_item'; end if;

  insert into public.payout_disbursements (
    id,batch_reference,recipient_type,gross_requested_minor,processing_fee_minor,
    net_disbursed_minor,rail,initiated_by,status
  ) values (
    v_disbursement_id,v_reference,v_recipient_type,0,0,0,p_rail,v_actor,'queued'
  );

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_recipient := v_item->>'recipient_type';
    v_recipient_id := (v_item->>'recipient_id')::uuid;
    v_net := (v_item->>'net_minor')::bigint;
    v_gross := v_net;
    v_fee := 0;
    v_order_id := nullif(v_item->>'order_id','')::uuid;
    v_booking_id := nullif(v_item->>'booking_id','')::uuid;
    v_vendor_request_id := nullif(v_item->>'vendor_payout_request_id','')::uuid;
    v_driver_request_id := nullif(v_item->>'driver_payout_request_id','')::uuid;
    v_bank := '{}'::jsonb;
    v_name := null;

    if v_recipient <> v_recipient_type or v_recipient_id is null or v_net <= 0 then
      raise exception 'invalid_disbursement_item';
    end if;

    if v_vendor_request_id is not null then
      if v_recipient <> 'vendor' then raise exception 'payout_request_recipient_mismatch'; end if;
      if exists (
        select 1 from public.payout_disbursement_items
        where vendor_payout_request_id = v_vendor_request_id
      ) then raise exception 'fulfillment_already_disbursed'; end if;
      select gross_requested_minor,processing_fee_minor,net_disbursed_minor,bank_snapshot
      into v_gross,v_fee,v_net,v_bank
      from public.vendor_payout_requests
      where id=v_vendor_request_id and vendor_id=v_recipient_id and status='requested';
      if not found or v_net <= 0 or v_gross <= v_fee then raise exception 'payout_request_not_payable'; end if;
      select display_name into v_name from public.vendors where id=v_recipient_id;
      update public.vendor_payout_requests set status='processing' where id=v_vendor_request_id;
    elsif v_driver_request_id is not null then
      if v_recipient <> 'driver' then raise exception 'payout_request_recipient_mismatch'; end if;
      if exists (
        select 1 from public.payout_disbursement_items
        where driver_payout_request_id = v_driver_request_id
      ) then raise exception 'fulfillment_already_disbursed'; end if;
      select gross_requested_minor,processing_fee_minor,net_disbursed_minor,bank_snapshot
      into v_gross,v_fee,v_net,v_bank
      from public.driver_payout_requests
      where id=v_driver_request_id and driver_id=v_recipient_id and status='requested';
      if not found or v_net <= 0 or v_gross <= v_fee then raise exception 'payout_request_not_payable'; end if;
      select display_name into v_name from public.profiles where id=v_recipient_id;
      update public.driver_payout_requests set status='processing' where id=v_driver_request_id;
    elsif v_order_id is not null then
      if not exists (
        select 1 from public.orders
        where id=v_order_id and status='completed' and payout_hold=false
      ) then raise exception 'order_not_payable'; end if;
      if exists (
        select 1 from public.payout_disbursement_items
        where order_id=v_order_id and recipient_type=v_recipient
      ) then raise exception 'fulfillment_already_disbursed'; end if;
      if v_recipient='vendor' then
        select payout_bank_details,display_name into v_bank,v_name
        from public.vendors where id=v_recipient_id;
      else
        if not exists (select 1 from public.orders where id=v_order_id and assigned_driver_id=v_recipient_id) then
          raise exception 'driver_order_mismatch';
        end if;
        select payout_bank_details,profile.display_name
        into v_bank,v_name
        from public.driver_profiles driver
        join public.profiles profile on profile.id=driver.profile_id
        where driver.profile_id=v_recipient_id and driver.is_verified;
      end if;
    elsif v_booking_id is not null then
      if v_recipient <> 'vendor' then raise exception 'booking_driver_payout_not_supported'; end if;
      if not exists (
        select 1 from public.service_bookings
        where id=v_booking_id and status='completed' and payout_hold=false
          and completion_pin_hash is null
      ) then raise exception 'booking_not_payable'; end if;
      if exists (
        select 1 from public.payout_disbursement_items
        where booking_id=v_booking_id and recipient_type=v_recipient
      ) then raise exception 'fulfillment_already_disbursed'; end if;
      select payout_bank_details,display_name into v_bank,v_name
      from public.vendors where id=v_recipient_id;
    else
      raise exception 'disbursement_item_must_reference_fulfillment';
    end if;
    if v_name is null or v_bank is null or v_bank='{}'::jsonb then
      raise exception 'disbursement_exceeds_earned_balance';
    end if;

    insert into public.payout_disbursement_items (
      disbursement_id,recipient_type,recipient_id,recipient_name,bank_snapshot,
      order_id,booking_id,vendor_payout_request_id,driver_payout_request_id,net_minor
    ) values (
      v_disbursement_id,v_recipient,v_recipient_id,v_name,v_bank,
      v_order_id,v_booking_id,v_vendor_request_id,v_driver_request_id,v_net
    );
    update public.payout_disbursements
    set gross_requested_minor=gross_requested_minor+v_gross,
        processing_fee_minor=processing_fee_minor+v_fee,
        net_disbursed_minor=net_disbursed_minor+v_net
    where id=v_disbursement_id;
  end loop;
  return (select to_jsonb(row) from (
    select id,batch_reference,recipient_type,gross_requested_minor,
           processing_fee_minor,net_disbursed_minor,rail,status,created_at
    from public.payout_disbursements where id=v_disbursement_id
  ) row);
end;
$$;
revoke all on function public.create_admin_disbursement_batch(jsonb, text) from public, anon;
grant execute on function public.create_admin_disbursement_batch(jsonb, text) to authenticated;
