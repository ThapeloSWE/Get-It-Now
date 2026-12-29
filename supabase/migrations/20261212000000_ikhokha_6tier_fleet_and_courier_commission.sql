-- Final Jane Furse 6-tier fleet rates and iKhokha launch reconciliation.

alter type public.payment_provider add value if not exists 'ikhokha';

update public.system_config
set checkout_fee_rules = jsonb_build_object(
  'min_item_subtotal_minor',5000,
  'small_order_threshold_minor',10000,
  'small_order_fee_minor',0,
  'card_min_basket_minor',5000,
  'customer_service_fee_minor',0,
  'gateway_fee_minor',0
)
where id=true;

alter table public.catalog_items
  add column if not exists required_vehicle_tier text not null default 'any'
  check (required_vehicle_tier in ('any', 'car', 'bakkie', 'truck'));

alter table public.orders
  add column if not exists vendor_payout_minor bigint,
  add column if not exists vendor_shelf_markup_minor bigint,
  add column if not exists delivery_fee_minor bigint,
  add column if not exists platform_delivery_fee_minor bigint,
  add column if not exists courier_payout_minor bigint,
  add column if not exists gateway_provider text;

alter table public.orders
  add column if not exists delivered_at timestamptz;

alter table public.order_financials
  drop constraint if exists order_financials_gateway_fee_rail_check;
alter table public.order_financials
  add constraint order_financials_gateway_fee_rail_check
  check (gateway_fee_rail is null or gateway_fee_rail in (
    'ikhokha:instant_eft','ikhokha:card','ikhokha:apple_pay','ikhokha:google_pay',
    'ozow:instant_eft','ozow:payshap','ozow:capitec_pay','ozow:bnpl',
    'stitch:card','wallet:wallet'
  ));

alter table public.driver_profiles
  drop constraint if exists driver_profiles_active_vehicle_class_check;
alter table public.driver_profiles
  add constraint driver_profiles_active_vehicle_class_check
  check (active_vehicle_class in ('bicycle','e_bike','motorbike','car','bakkie','truck'));

alter table public.driver_profiles
  alter column active_vehicle_class type text;

alter table public.driver_vehicles
  drop constraint if exists driver_vehicles_vehicle_class_check;
alter table public.driver_vehicles
  add constraint driver_vehicles_vehicle_class_check
  check (vehicle_class in ('bicycle','e_bike','motorbike','car','bakkie','truck'));

alter table public.order_vendor_financials
  drop constraint if exists order_vendor_financials_commission_minor_check;

do $$
declare r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid='public.order_vendor_financials'::regclass
      and contype='c'
      and pg_get_constraintdef(oid) like '%commission_minor + vendor_share_minor%'
  loop
    execute format('alter table public.order_vendor_financials drop constraint %I',r.conname);
  end loop;
end $$;

alter table public.payment_transactions
  drop constraint if exists payment_transactions_rail_check;
alter table public.payment_transactions
  add constraint payment_transactions_rail_check
  check (rail in ('instant_eft','payshap','capitec_pay','card','wallet','bnpl','apple_pay','google_pay'));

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
  end::bigint;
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
  v_distance bigint := 0;
  v_delivery bigint;
  v_platform bigint;
  v_courier bigint;
begin
  v_base := public.live_vehicle_base_fee_minor(p_vehicle_class);
  if v_base is null then raise exception 'invalid_vehicle_class'; end if;
  if p_distance_m is null or p_distance_m < 0 or p_distance_m > 200000 then raise exception 'invalid_distance'; end if;

  if p_vehicle_class in ('bicycle','e_bike') then
    v_distance :=
      least(p_distance_m,3000)*150
      + least(greatest(p_distance_m-3000,0),2000)*200
      + greatest(p_distance_m-5000,0)*250;
    v_distance := (v_distance + 500) / 1000;
  elsif p_vehicle_class = 'motorbike' then
    v_distance :=
      least(p_distance_m,3000)*200
      + least(greatest(p_distance_m-3000,0),2000)*250
      + greatest(p_distance_m-5000,0)*300;
    v_distance := (v_distance + 500) / 1000;
  elsif p_vehicle_class = 'car' then
    v_distance :=
      least(p_distance_m,3000)*250
      + least(greatest(p_distance_m-3000,0),2000)*300
      + greatest(p_distance_m-5000,0)*350;
    v_distance := (v_distance + 500) / 1000;
  elsif p_vehicle_class = 'bakkie' then
    v_distance :=
      least(p_distance_m,3000)*500
      + least(greatest(p_distance_m-3000,0),2000)*600
      + greatest(p_distance_m-5000,0)*700;
    v_distance := (v_distance + 500) / 1000;
  elsif p_vehicle_class = 'truck' then
    v_distance :=
      least(p_distance_m,3000)*900
      + least(greatest(p_distance_m-3000,0),2000)*1100
      + greatest(p_distance_m-5000,0)*1300;
    v_distance := (v_distance + 500) / 1000;
  end if;

  v_delivery := v_base + v_distance;
  v_platform := round(v_delivery * 2000 / 10000.0)::bigint;
  v_courier := v_delivery - v_platform;
  return jsonb_build_object(
    'vehicle_base_minor',v_base,
    'tiered_distance_minor',v_distance,
    'courier_surcharge_minor',0,
    'extra_stop_minor',0,
    'delivery_fee_minor',v_delivery,
    'platform_delivery_fee_minor',v_platform,
    'courier_payout_minor',v_courier,
    'courier_split_minor',v_courier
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
  v_platform bigint;
  v_courier bigint;
  v_breakdown jsonb;
  v_required text := 'any';
  v_selected_rank integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'cart_empty'; end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'cart_too_large'; end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'catalog_item_id',ci.id,'vendor_id',ci.vendor_id,'name',ci.name,
      'quantity',r.qty,'unit_price_minor',ci.price_minor,
      'volume_l',ci.volume_l,'line_total_minor',ci.price_minor*r.qty
    ) order by ci.vendor_id,ci.id),'[]'::jsonb),
    coalesce(sum(ci.price_minor*r.qty),0)::bigint,
    coalesce(sum(ci.volume_l*r.qty),0)::bigint,
    count(distinct ci.vendor_id)::integer,
    case
      when bool_or(ci.required_vehicle_tier='truck') then 'truck'
      when bool_or(ci.required_vehicle_tier='bakkie') then 'bakkie'
      when bool_or(ci.required_vehicle_tier='car') then 'car'
      else 'any'
    end
  into v_lines,v_items_total,v_volume,v_vendor_count,v_required
  from (
    select (e->>'catalog_item_id')::uuid id, sum((e->>'quantity')::integer)::integer qty
    from jsonb_array_elements(p_items) e group by 1
  ) r
  join public.catalog_items ci on ci.id=r.id
  join public.vendors v on v.id=ci.vendor_id
  where ci.is_available and v.status='active';
  if v_items_total < 5000 then raise exception 'minimum_item_subtotal_not_met'; end if;

  if v_required = 'truck' and p_vehicle_class <> 'truck' then
    raise exception 'required_vehicle_tier truck';
  elsif v_required = 'bakkie' and p_vehicle_class not in ('bakkie','truck') then
    raise exception 'required_vehicle_tier bakkie';
  elsif v_required = 'car' and p_vehicle_class not in ('car','bakkie','truck') then
    raise exception 'required_vehicle_tier car';
  end if;

  v_breakdown := public.live_delivery_fee_breakdown(p_route_distance_m,p_vehicle_class,p_courier_option,p_extra_stops);
  v_delivery := (v_breakdown->>'delivery_fee_minor')::bigint;
  v_platform := (v_breakdown->>'platform_delivery_fee_minor')::bigint;
  v_courier := (v_breakdown->>'courier_payout_minor')::bigint;

  select coalesce(jsonb_agg(jsonb_build_object(
      'vendor_id',s.vendor_id,'payout_schedule',s.payout_schedule,'payout_tier',s.payout_schedule,
      'commission_rate_bps',s.bps,'item_subtotal_minor',s.subtotal,
      'shelf_markup_minor',round(s.subtotal*s.bps/10000.0)::bigint,
      'commission_minor',round(s.subtotal*s.bps/10000.0)::bigint,
      'vendor_share_minor',s.subtotal,'vendor_payout_minor',s.subtotal
    ) order by s.vendor_id),'[]'::jsonb)
  into v_vendors
  from (
    select ci.vendor_id,
      coalesce(v.payout_schedule,'weekly') payout_schedule,
      case when coalesce(v.payout_schedule,'weekly')='48h' then 1500 else 1200 end bps,
      sum(ci.price_minor*r.qty)::bigint subtotal
    from (
      select (e->>'catalog_item_id')::uuid id,sum((e->>'quantity')::integer)::integer qty
      from jsonb_array_elements(p_items)e group by 1
    )r
    join public.catalog_items ci on ci.id=r.id
    join public.vendors v on v.id=ci.vendor_id
    group by ci.vendor_id,v.payout_schedule
  )s;

  return jsonb_build_object(
    'rule_version','202612-jane-furse-6tier',
    'lines',v_lines,'vendors',v_vendors,'vendor_count',v_vendor_count,
    'volume_l',v_volume,'vehicle_class',p_vehicle_class,'required_vehicle_tier',v_required,
    'distance_m',p_route_distance_m,
    'items_total_minor',v_items_total,
    'vehicle_base_fee_minor',(v_breakdown->>'vehicle_base_minor')::bigint,
    'base_fee_minor',(v_breakdown->>'vehicle_base_minor')::bigint,
    'distance_fee_minor',(v_breakdown->>'tiered_distance_minor')::bigint,
    'batching_fee_minor',0,'checkout_fee_minor',0,
    'customer_service_fee_minor',0,'gateway_fee_minor',0,
    'delivery_fee_minor',v_delivery,
    'platform_delivery_fee_minor',v_platform,
    'courier_payout_minor',v_courier,
    'tips_minor',coalesce(p_tip_minor,0),
    'total_minor',v_items_total+v_delivery+coalesce(p_tip_minor,0),
    'bnpl_available',(v_items_total+v_delivery+coalesce(p_tip_minor,0))>=10000
  );
end;
$$;

create or replace function public.quote_cart(p_items jsonb,p_route_distance_m integer,p_tip_minor bigint default 0)
returns jsonb
language sql
stable
security definer
set search_path=''
as $$ select public.quote_cart(p_items,p_route_distance_m,p_tip_minor,'bicycle','standard_batch',0); $$;
revoke all on function public.quote_cart(jsonb,integer,bigint,text,text,integer) from public,anon;
grant execute on function public.quote_cart(jsonb,integer,bigint,text,text,integer) to authenticated,service_role;
revoke all on function public.quote_cart(jsonb,integer,bigint) from public,anon,authenticated;
grant execute on function public.quote_cart(jsonb,integer,bigint) to authenticated,service_role;

create or replace function private.snapshot_order_vendor_payout_final()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_schedule text;
  v_bps integer;
begin
  select payout_schedule,commission_rate_bps into v_schedule,v_bps
  from public.vendors where id=new.vendor_id;
  update public.orders
  set vendor_payout_schedule=coalesce(v_schedule,'weekly'),
      vendor_commission_bps=coalesce(v_bps,case when coalesce(v_schedule,'weekly')='48h' then 1500 else 1200 end)
  where id=new.order_id;
  return new;
end;
$$;
drop trigger if exists order_vendors_snapshot_payout_final on public.order_vendors;
create trigger order_vendors_snapshot_payout_final
after insert on public.order_vendors
for each row execute function private.snapshot_order_vendor_payout_final();

create or replace function private.snapshot_order_financial_delivery()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_breakdown jsonb;
  v_vehicle text;
begin
  select vehicle_class into v_vehicle from public.orders where id = new.order_id;
  v_breakdown := public.live_delivery_fee_breakdown(
    new.distance_m,
    coalesce(v_vehicle,'bicycle'),
    'standard_batch',
    0
  );
  update public.orders
  set delivery_fee_minor = (v_breakdown->>'delivery_fee_minor')::bigint,
      platform_delivery_fee_minor = (v_breakdown->>'platform_delivery_fee_minor')::bigint,
      courier_payout_minor = (v_breakdown->>'courier_payout_minor')::bigint,
      vendor_payout_minor = coalesce((
        select sum(f.vendor_share_minor)
        from public.order_vendors ov
        join public.order_vendor_financials f on f.order_vendor_id=ov.id
        where ov.order_id=new.order_id
      ), new.items_total_minor),
      vendor_shelf_markup_minor = coalesce((
        select sum(f.commission_minor)
        from public.order_vendors ov
        join public.order_vendor_financials f on f.order_vendor_id=ov.id
        where ov.order_id=new.order_id
      ),0)
  where id = new.order_id;
  return new;
end;
$$;

drop trigger if exists order_financials_snapshot_delivery on public.order_financials;
create trigger order_financials_snapshot_delivery
after insert on public.order_financials
for each row execute function private.snapshot_order_financial_delivery();

create or replace function private.set_order_delivered_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_due timestamptz;
  v_local timestamptz;
  v_local_date date;
  v_dow integer;
  v_delta integer;
begin
  if new.status::text = 'completed' and old.status::text is distinct from 'completed' then
    new.delivered_at := coalesce(new.completed_at, now());
    if new.vendor_payout_schedule = '48h' then
      new.vendor_payout_due_at := new.delivered_at + interval '48 hours';
    else
      v_local := new.delivered_at at time zone 'Africa/Johannesburg';
      v_local_date := v_local::date;
      v_dow := extract(dow from v_local_date)::integer;
      v_delta := (5-v_dow+7)%7;
      if v_delta=0 and v_local::time>=time '09:00' then v_delta:=7; end if;
      v_due := (v_local_date+v_delta+time '09:00') at time zone 'Africa/Johannesburg';
      new.vendor_payout_due_at := v_due;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_set_delivered_at on public.orders;
create trigger orders_set_delivered_at
before update of status on public.orders
for each row execute function private.set_order_delivered_at();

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
  if p_provider not in ('ikhokha','ozow','stitch','wallet')
     or p_rail not in ('instant_eft','payshap','capitec_pay','card','wallet','bnpl','apple_pay','google_pay')
  then raise exception 'invalid_checkout_payment_rail'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.customer_id<>p_user_id then raise exception 'order_not_payable'; end if;
  select * into v_financials from public.order_financials where order_id=p_order_id for update;
  if not found then raise exception 'order_financials_not_found'; end if;
  if v_financials.items_total_minor<5000 then raise exception 'minimum_item_subtotal_not_met'; end if;
  if p_rail='bnpl' and v_financials.total_paid_minor<10000 then
    raise exception 'bnpl_minimum_checkout_100_zar';
  end if;
  update public.order_financials
  set gateway_fee_minor=0,
      gateway_fee_rail=p_provider||':'||p_rail,
      pricing_snapshot=pricing_snapshot||jsonb_build_object(
        'customer_service_fee_minor',0,'gateway_processing_fee_minor',0,
        'gateway_processing_fee_rate_bps',0,'gateway_processing_fee_min_minor',0,
        'gateway_provider',p_provider
      )
  where order_id=p_order_id;
  update public.orders set gateway_provider=p_provider where id=p_order_id;
  select * into v_transaction from public.payment_transactions
  where order_id=p_order_id and status in ('initiated','pending_redirect')
  order by created_at,id limit 1 for update;
  if not found then raise exception 'payment_transaction_not_found'; end if;
  update public.payment_transactions
  set amount_minor=greatest(v_financials.total_paid_minor-wallet_applied_minor,0),
      rail=p_rail
  where id=v_transaction.id;
  update public.payment_attempts
  set amount_minor=greatest(v_financials.total_paid_minor-v_transaction.wallet_applied_minor,0)
  where order_id=p_order_id and provider_reference=v_transaction.reference
    and status::text in ('pending','processing');
  return jsonb_build_object('gateway_fee_minor',0,'total_minor',v_financials.total_paid_minor,'code','applied');
end;
$$;
revoke all on function public.apply_checkout_gateway_fee(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.apply_checkout_gateway_fee(uuid,uuid,text,text) to service_role;
