-- Payout speed tiers, checkout BNPL gate, and commission snapshotting.

alter table public.vendors
  add column if not exists payout_schedule text not null default 'weekly',
  add column if not exists commission_rate_bps integer not null default 1200,
  add column if not exists payout_schedule_updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'vendors_payout_schedule_check' and conrelid = 'public.vendors'::regclass
  ) then
    alter table public.vendors
      add constraint vendors_payout_schedule_check
      check (payout_schedule in ('weekly', '48h'));
  end if;
end $$;

create or replace function public.set_vendor_payout_schedule(
  p_vendor_id uuid,
  p_schedule text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vendor public.vendors%rowtype;
  v_rate integer;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_schedule not in ('weekly', '48h') then raise exception 'invalid_payout_schedule'; end if;
  select * into v_vendor from public.vendors where id = p_vendor_id for update;
  if not found then raise exception 'vendor_not_found'; end if;
  if v_vendor.owner_id is distinct from auth.uid() and not private.is_unified_control_admin() then
    raise exception 'vendor_owner_required';
  end if;
  v_rate := case p_schedule when 'weekly' then 1200 else 1500 end;
  update public.vendors
  set payout_schedule = p_schedule,
      commission_rate_bps = v_rate,
      payout_schedule_updated_at = now()
  where id = p_vendor_id;
  return jsonb_build_object(
    'vendor_id', p_vendor_id,
    'payout_schedule', p_schedule,
    'commission_rate_bps', v_rate
  );
end;
$$;
revoke all on function public.set_vendor_payout_schedule(uuid, text) from public, anon;
grant execute on function public.set_vendor_payout_schedule(uuid, text) to authenticated;

alter table public.orders
  add column if not exists vendor_payout_schedule text not null default 'weekly',
  add column if not exists vendor_commission_bps integer not null default 1200,
  add column if not exists vendor_payout_due_at timestamptz;

alter table public.order_vendor_financials
  drop constraint if exists order_vendor_financials_commission_rate_bps_check;
alter table public.order_vendor_financials
  add constraint order_vendor_financials_commission_rate_bps_check
  check (commission_rate_bps in (500, 1000, 1200, 1500));

alter table public.payment_transactions
  drop constraint if exists payment_transactions_rail_check;
alter table public.payment_transactions
  add constraint payment_transactions_rail_check
  check (rail in ('instant_eft', 'payshap', 'capitec_pay', 'card', 'wallet', 'bnpl'));

alter table public.order_financials
  drop constraint if exists order_financials_gateway_fee_rail_check;
alter table public.order_financials
  add constraint order_financials_gateway_fee_rail_check
  check (gateway_fee_rail is null or gateway_fee_rail in (
    'ozow:instant_eft', 'ozow:payshap', 'ozow:capitec_pay', 'ozow:bnpl',
    'stitch:card', 'wallet:wallet'
  ));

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
  v_delivery bigint;
begin
  v_base := public.live_vehicle_base_fee_minor(p_vehicle_class);
  if v_base is null then raise exception 'invalid_vehicle_class'; end if;
  if p_distance_m is null or p_distance_m < 0 or p_distance_m > 200000 then raise exception 'invalid_distance'; end if;
  v_distance :=
    least(p_distance_m, 3000) * 200
    + least(greatest(p_distance_m - 3000, 0), 2000) * 250
    + greatest(p_distance_m - 5000, 0) * 300
    + 500;
  v_distance := v_distance / 1000;
  v_delivery := v_base + v_distance;
  return jsonb_build_object(
    'vehicle_base_minor', v_base,
    'tiered_distance_minor', v_distance,
    'courier_surcharge_minor', 0,
    'extra_stop_minor', 0,
    'delivery_fee_minor', v_delivery,
    'courier_split_minor', 0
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
  v_items_total bigint := 0;
  v_volume bigint := 0;
  v_vendor_count integer := 0;
  v_lines jsonb := '[]'::jsonb;
  v_vendors jsonb := '[]'::jsonb;
  v_delivery bigint;
  v_breakdown jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'cart_empty'; end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'cart_too_large'; end if;
  if p_route_distance_m is null or p_route_distance_m < 0 or p_route_distance_m > 200000 then raise exception 'route_distance_required'; end if;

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
  if v_items_total < 5000 then raise exception 'minimum_item_subtotal_not_met'; end if;

  v_breakdown := public.live_delivery_fee_breakdown(p_route_distance_m, p_vehicle_class, p_courier_option, p_extra_stops);
  v_delivery := (v_breakdown->>'delivery_fee_minor')::bigint;

  select coalesce(jsonb_agg(jsonb_build_object(
      'vendor_id', s.vendor_id,
      'payout_schedule', s.payout_schedule,
      'payout_tier', s.payout_schedule,
      'commission_rate_bps', s.bps,
      'item_subtotal_minor', s.subtotal,
      'commission_minor', round(s.subtotal * s.bps / 10000.0)::bigint,
      'vendor_share_minor', s.subtotal - round(s.subtotal * s.bps / 10000.0)::bigint
    ) order by s.vendor_id), '[]'::jsonb)
  into v_vendors
  from (
    select ci.vendor_id,
      coalesce(v.payout_schedule, 'weekly') payout_schedule,
      case when coalesce(v.payout_schedule, 'weekly') = '48h'
           then 1500 else 1200 end bps,
      sum(ci.price_minor * r.qty)::bigint subtotal
    from (
      select (e->>'catalog_item_id')::uuid id, sum((e->>'quantity')::integer)::integer qty
      from jsonb_array_elements(p_items) e group by 1
    ) r
    join public.catalog_items ci on ci.id = r.id
    join public.vendors v on v.id = ci.vendor_id
    group by ci.vendor_id, v.payout_schedule
  ) s;

  return jsonb_build_object(
    'rule_version','202612-payout-bnpl',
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
    'batching_fee_minor',0,
    'checkout_fee_minor',0,
    'customer_service_fee_minor',0,
    'small_order_fee_minor',0,
    'gateway_fee_minor',0,
    'delivery_fee_minor',v_delivery,
    'tips_minor',0,
    'total_minor',v_items_total+v_delivery,
    'bnpl_available',(v_items_total+v_delivery)>=10000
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

create or replace function public.apply_checkout_gateway_fee(
  p_order_id uuid,
  p_user_id uuid,
  p_provider text,
  p_rail text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_financials public.order_financials%rowtype;
  v_transaction public.payment_transactions%rowtype;
begin
  if auth.role() <> 'service_role' then raise exception 'service_role_required'; end if;
  if p_order_id is null or p_user_id is null
     or p_provider not in ('ozow','stitch','wallet')
     or p_rail not in ('instant_eft','payshap','capitec_pay','card','wallet','bnpl') then
    raise exception 'invalid_checkout_payment_rail';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.customer_id <> p_user_id then raise exception 'order_not_payable'; end if;
  select * into v_financials from public.order_financials where order_id = p_order_id for update;
  if not found then raise exception 'order_financials_not_found'; end if;
  if v_financials.items_total_minor < 5000 then raise exception 'minimum_item_subtotal_not_met'; end if;
  if p_rail = 'bnpl' and v_financials.total_paid_minor < 10000 then
    raise exception 'bnpl_minimum_checkout_100_zar';
  end if;

  update public.order_financials
  set gateway_fee_minor = 0,
      gateway_fee_rail = p_provider || ':' || p_rail,
      pricing_snapshot = pricing_snapshot || jsonb_build_object(
        'customer_service_fee_minor',0,
        'gateway_processing_fee_minor',0,
        'gateway_processing_fee_rate_bps',0,
        'gateway_processing_fee_min_minor',0
      )
  where order_id = p_order_id;
  select * into v_transaction from public.payment_transactions
  where order_id = p_order_id and status in ('initiated','pending_redirect')
  order by created_at,id limit 1 for update;
  if not found then raise exception 'payment_transaction_not_found'; end if;
  update public.payment_transactions
  set amount_minor = greatest(v_financials.total_paid_minor - wallet_applied_minor, 0),
      rail = p_rail
  where id = v_transaction.id;
  update public.payment_attempts
  set amount_minor = greatest(v_financials.total_paid_minor - v_transaction.wallet_applied_minor, 0)
  where order_id = p_order_id and provider_reference = v_transaction.reference
    and status::text in ('pending','processing');
  return jsonb_build_object(
    'gateway_fee_minor',0,
    'total_minor',v_financials.total_paid_minor,
    'code','applied'
  );
end;
$$;
revoke all on function public.apply_checkout_gateway_fee(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.apply_checkout_gateway_fee(uuid,uuid,text,text) to service_role;

create or replace function private.snapshot_order_vendor_payout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_schedule text;
  v_bps integer;
begin
  select payout_schedule, commission_rate_bps
  into v_schedule, v_bps
  from public.vendors
  where id = new.vendor_id;
  update public.orders
  set vendor_payout_schedule = coalesce(v_schedule, 'weekly'),
      vendor_commission_bps = coalesce(v_bps, 1200)
  where id = new.order_id
    and vendor_payout_schedule = 'weekly'
    and vendor_commission_bps = 1200;
  return new;
end;
$$;

drop trigger if exists order_vendors_snapshot_payout on public.order_vendors;
create trigger order_vendors_snapshot_payout
after insert on public.order_vendors
for each row execute function private.snapshot_order_vendor_payout();

create or replace function private.set_order_vendor_payout_due()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_local timestamptz;
  v_local_date date;
  v_dow integer;
  v_delta integer;
  v_due timestamptz;
begin
  if new.status::text <> 'completed' or old.status::text = 'completed' then
    return new;
  end if;
  if new.vendor_payout_schedule = '48h' then
    new.vendor_payout_due_at := coalesce(new.completed_at, now()) + interval '48 hours';
  else
    v_local := coalesce(new.completed_at, now()) at time zone 'Africa/Johannesburg';
    v_local_date := v_local::date;
    v_dow := extract(dow from v_local_date)::integer;
    v_delta := (5 - v_dow + 7) % 7;
    if v_delta = 0 and v_local::time >= time '09:00' then
      v_delta := 7;
    end if;
    v_due := (v_local_date + v_delta + time '09:00') at time zone 'Africa/Johannesburg';
    new.vendor_payout_due_at := v_due;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_set_vendor_payout_due on public.orders;
create trigger orders_set_vendor_payout_due
before update of status on public.orders
for each row execute function private.set_order_vendor_payout_due();
