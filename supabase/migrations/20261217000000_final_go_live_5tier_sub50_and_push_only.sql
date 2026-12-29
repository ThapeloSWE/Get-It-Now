-- Final production go-live reconciliation: five-tier fleet, sub-R50 buyer fee,
-- single-vendor carts, cancellation voiding, and push-only notifications.

update public.system_config
set
  platform_mode='PRODUCTION_LIVE',
  checkout_fee_rules=jsonb_build_object(
    'min_item_subtotal_minor',100,
    'small_order_threshold_minor',5000,
    'small_order_fee_minor',100,
    'card_min_basket_minor',100,
    'customer_service_fee_minor',100,
    'gateway_fee_minor',0
  )
where id=true;

alter table public.driver_profiles
  alter column active_vehicle_class type text;
update public.driver_profiles
set active_vehicle_class='bicycle'
where active_vehicle_class is null
   or active_vehicle_class not in ('bicycle','e_bike','motorbike','car','bakkie','truck');
alter table public.driver_profiles
  drop constraint if exists driver_profiles_active_vehicle_class_check;
alter table public.driver_profiles
  add constraint driver_profiles_active_vehicle_class_check
  check (active_vehicle_class in ('bicycle','e_bike','motorbike','car','bakkie','truck'));

alter table public.driver_vehicles
  alter column vehicle_class type text;
update public.driver_vehicles
set vehicle_class='bicycle'
where vehicle_class is null
   or vehicle_class not in ('bicycle','e_bike','motorbike','car','bakkie','truck');
alter table public.driver_vehicles
  drop constraint if exists driver_vehicles_vehicle_class_check;
alter table public.driver_vehicles
  add constraint driver_vehicles_vehicle_class_check
  check (vehicle_class in ('bicycle','e_bike','motorbike','car','bakkie','truck'));

alter table public.catalog_items
  drop constraint if exists catalog_items_required_vehicle_tier_check;
alter table public.catalog_items
  add constraint catalog_items_required_vehicle_tier_check
  check (required_vehicle_tier in ('any','car','bakkie','truck'));

alter table public.orders
  add column if not exists cancelled_at timestamptz;
update public.orders
set vehicle_class='bicycle'
where vehicle_class not in ('bicycle','e_bike','motorbike','car','bakkie','truck');
alter table public.orders
  drop constraint if exists orders_vehicle_class_check;
alter table public.orders
  add constraint orders_vehicle_class_check
  check (vehicle_class in ('bicycle','e_bike','motorbike','car','bakkie','truck'));

create or replace function public.live_vehicle_base_fee_minor(p_vehicle_class text)
returns bigint
language sql
immutable
set search_path=''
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
set search_path=''
as $$
declare
  v_base bigint;
  v_distance bigint;
  v_surcharge bigint;
  v_extra bigint;
  v_delivery bigint;
  v_platform bigint;
  v_courier bigint;
begin
  v_base := public.live_vehicle_base_fee_minor(p_vehicle_class);
  if v_base is null then raise exception 'invalid_vehicle_class'; end if;
  if p_distance_m is null or p_distance_m < 0 or p_distance_m > 200000 then raise exception 'invalid_distance'; end if;
  if p_vehicle_class in ('bicycle','e_bike') then
    v_distance := (least(p_distance_m,3000)*150
      + least(greatest(p_distance_m-3000,0),2000)*200
      + greatest(p_distance_m-5000,0)*250 + 500)/1000;
  elsif p_vehicle_class='motorbike' then
    v_distance := (least(p_distance_m,3000)*200
      + least(greatest(p_distance_m-3000,0),2000)*250
      + greatest(p_distance_m-5000,0)*300 + 500)/1000;
  elsif p_vehicle_class='car' then
    v_distance := (least(p_distance_m,3000)*250
      + least(greatest(p_distance_m-3000,0),2000)*300
      + greatest(p_distance_m-5000,0)*350 + 500)/1000;
  elsif p_vehicle_class='bakkie' then
    v_distance := (least(p_distance_m,3000)*500
      + least(greatest(p_distance_m-3000,0),2000)*600
      + greatest(p_distance_m-5000,0)*700 + 500)/1000;
  else
    v_distance := (least(p_distance_m,3000)*900
      + least(greatest(p_distance_m-3000,0),2000)*1100
      + greatest(p_distance_m-5000,0)*1300 + 500)/1000;
  end if;
  v_surcharge := case p_courier_option
    when 'priority_express' then 1000
    when 'heavy_bulk' then 2500
    else 0 end;
  v_extra := case when p_extra_stops between 0 and 2 then p_extra_stops*600 else -1 end;
  if v_extra < 0 then raise exception 'invalid_extra_stops'; end if;
  v_delivery := v_base+v_distance+v_surcharge+v_extra;
  v_platform := round(v_delivery*20/100.0)::bigint;
  v_courier := v_delivery-v_platform;
  return jsonb_build_object(
    'vehicle_base_minor',v_base,
    'tiered_distance_minor',v_distance,
    'courier_surcharge_minor',v_surcharge,
    'extra_stop_minor',v_extra,
    'delivery_fee_minor',v_delivery,
    'platform_delivery_fee_minor',v_platform,
    'courier_payout_minor',v_courier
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
set search_path=''
as $$
declare
  v_items_total bigint := 0;
  v_volume bigint := 0;
  v_vendor_count integer := 0;
  v_district_count integer := 0;
  v_lines jsonb;
  v_vendors jsonb;
  v_breakdown jsonb;
  v_required text;
  v_delivery bigint;
  v_platform bigint;
  v_courier bigint;
  v_buyer_fee bigint;
begin
  if p_items is null or jsonb_typeof(p_items)<> 'array' or jsonb_array_length(p_items)=0 then raise exception 'cart_empty'; end if;
  if jsonb_array_length(p_items)>50 then raise exception 'cart_too_large'; end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'catalog_item_id',ci.id,'vendor_id',ci.vendor_id,'name',ci.name,
      'quantity',r.qty,'unit_price_minor',ci.price_minor,
      'volume_l',ci.volume_l,'line_total_minor',ci.price_minor*r.qty
    ) order by ci.vendor_id,ci.id),'[]'::jsonb),
    coalesce(sum(ci.price_minor*r.qty),0)::bigint,
    coalesce(sum(ci.volume_l*r.qty),0)::bigint,
    count(distinct ci.vendor_id)::integer,
    count(distinct v.district)::integer,
    case when bool_or(ci.required_vehicle_tier='truck') then 'truck'
         when bool_or(ci.required_vehicle_tier='bakkie') then 'bakkie'
         when bool_or(ci.required_vehicle_tier='car') then 'car'
         else 'any' end
  into v_lines,v_items_total,v_volume,v_vendor_count,v_district_count,v_required
  from (
    select (e->>'catalog_item_id')::uuid id, sum((e->>'quantity')::integer)::integer qty
    from jsonb_array_elements(p_items)e group by 1
  )r
  join public.catalog_items ci on ci.id=r.id
  join public.vendors v on v.id=ci.vendor_id
  where ci.is_available and v.status='active';

  if v_items_total<100 then raise exception 'minimum_item_subtotal_not_met'; end if;
  if v_district_count<>1 then raise exception 'cart_multiple_corridors_not_allowed'; end if;
  if v_required='truck' and p_vehicle_class<> 'truck' then raise exception 'required_vehicle_tier truck';
  elsif v_required='bakkie' and p_vehicle_class not in ('bakkie','truck') then raise exception 'required_vehicle_tier bakkie';
  elsif v_required='car' and p_vehicle_class not in ('car','bakkie','truck') then raise exception 'required_vehicle_tier car';
  end if;

  v_breakdown:=public.live_delivery_fee_breakdown(p_route_distance_m,p_vehicle_class,p_courier_option,p_extra_stops);
  v_delivery:=(v_breakdown->>'delivery_fee_minor')::bigint;
  v_platform:=(v_breakdown->>'platform_delivery_fee_minor')::bigint;
  v_courier:=(v_breakdown->>'courier_payout_minor')::bigint;
  v_buyer_fee:=case when v_items_total>=5000 then 0 else 100 end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'vendor_id',s.vendor_id,'payout_schedule',s.payout_schedule,
    'payout_tier',s.payout_schedule,'commission_rate_bps',s.bps,
    'item_subtotal_minor',s.subtotal,'shelf_markup_minor',round(s.subtotal*s.bps/10000.0)::bigint,
    'commission_minor',round(s.subtotal*s.bps/10000.0)::bigint,
    'vendor_share_minor',s.subtotal,'vendor_payout_minor',s.subtotal
  ) order by s.vendor_id),'[]'::jsonb)
  into v_vendors
  from (
    select ci.vendor_id,coalesce(v.payout_schedule,'weekly') payout_schedule,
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
    'rule_version','20261217-final-5tier',
    'lines',v_lines,'vendors',v_vendors,'vendor_count',v_vendor_count,
    'volume_l',v_volume,'vehicle_class',p_vehicle_class,'required_vehicle_tier',v_required,
    'distance_m',p_route_distance_m,'items_total_minor',v_items_total,
    'vehicle_base_fee_minor',(v_breakdown->>'vehicle_base_minor')::bigint,
    'base_fee_minor',(v_breakdown->>'vehicle_base_minor')::bigint,
    'distance_fee_minor',(v_breakdown->>'tiered_distance_minor')::bigint,
    'batching_fee_minor',0,'checkout_fee_minor',v_buyer_fee,
    'customer_service_fee_minor',v_buyer_fee,'gateway_fee_minor',0,
    'delivery_fee_minor',v_delivery,
    'platform_delivery_fee_minor',v_platform,'courier_payout_minor',v_courier,
    'tips_minor',coalesce(p_tip_minor,0),
    'total_minor',v_items_total+v_delivery+coalesce(p_tip_minor,0)+v_buyer_fee,
    'bnpl_available',(v_items_total+v_delivery+coalesce(p_tip_minor,0)+v_buyer_fee)>=10000
  );
end;
$$;

create or replace function public.apply_checkout_gateway_fee(
  p_order_id uuid,p_user_id uuid,p_provider text,p_rail text
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_order public.orders%rowtype;
  v_financials public.order_financials%rowtype;
  v_transaction public.payment_transactions%rowtype;
begin
  if auth.role()<> 'service_role' then raise exception 'service_role_required'; end if;
  if p_provider not in ('ikhokha','ozow','stitch','wallet')
     or p_rail not in ('instant_eft','payshap','capitec_pay','card','wallet','bnpl','apple_pay','google_pay')
  then raise exception 'invalid_checkout_payment_rail'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.customer_id<>p_user_id then raise exception 'order_not_payable'; end if;
  select * into v_financials from public.order_financials where order_id=p_order_id for update;
  if not found then raise exception 'order_financials_not_found'; end if;
  if p_rail='bnpl' then
    if v_financials.total_paid_minor<10000 then raise exception 'bnpl_minimum_checkout_100_zar'; end if;
  end if;
  update public.order_financials
  set gateway_fee_minor=0,gateway_fee_rail=p_provider||':'||p_rail,
      pricing_snapshot=pricing_snapshot||jsonb_build_object(
        'customer_service_fee_minor',coalesce((pricing_snapshot->>'customer_service_fee_minor')::bigint,0),
        'gateway_processing_fee_minor',0,'gateway_processing_fee_rate_bps',0,
        'gateway_provider',p_provider
      )
  where order_id=p_order_id;
  update public.orders set gateway_provider=p_provider where id=p_order_id;
  select * into v_transaction from public.payment_transactions
  where order_id=p_order_id and status in ('initiated','pending_redirect')
  order by created_at,id limit 1 for update;
  if not found then raise exception 'payment_transaction_not_found'; end if;
  update public.payment_transactions
  set amount_minor=greatest(v_financials.total_paid_minor-v_transaction.wallet_applied_minor,0),rail=p_rail
  where id=v_transaction.id;
  return jsonb_build_object('gateway_fee_minor',0,'total_minor',v_financials.total_paid_minor,'code','applied');
end;
$$;

create or replace function public.cancel_unfulfilled_order(p_order_id uuid,p_reason text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if auth.uid() is not null and v_order.customer_id<>auth.uid() then
    raise exception 'order_cancel_permission_denied';
  end if;
  if v_order.status::text in ('completed','cancelled','refunded','requires_op_review') then
    raise exception 'order_cannot_be_cancelled';
  end if;
  update public.orders
  set status='cancelled',
      cancelled_at=now(),
      vendor_payout_due_at=null,
      courier_payout_minor=0,
      vendor_payout_minor=0
  where id=p_order_id;
  insert into public.order_status_events(order_id,actor_profile_id,from_status,to_status,reason)
  values(p_order_id,auth.uid(),v_order.status::text,'cancelled',coalesce(nullif(trim(p_reason),''),'customer cancelled'));
  return jsonb_build_object('ok',true,'order_id',p_order_id,'status','cancelled');
end;
$$;

revoke all on function public.cancel_unfulfilled_order(uuid,text) from public,anon;
grant execute on function public.cancel_unfulfilled_order(uuid,text) to authenticated,service_role;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  kind text not null default 'order',
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.notifications enable row level security;
grant select,update on public.notifications to authenticated;
drop policy if exists notifications_select_owner on public.notifications;
create policy notifications_select_owner on public.notifications
for select using (auth.uid()=user_id);
drop policy if exists notifications_update_owner on public.notifications;
create policy notifications_update_owner on public.notifications
for update using (auth.uid()=user_id) with check (auth.uid()=user_id);

create table if not exists public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  unique(user_id,endpoint)
);
alter table public.web_push_subscriptions enable row level security;
grant select,insert,update,delete on public.web_push_subscriptions to authenticated;
drop policy if exists web_push_subscriptions_owner on public.web_push_subscriptions;
create policy web_push_subscriptions_owner on public.web_push_subscriptions
for all using (auth.uid()=user_id) with check (auth.uid()=user_id);

create or replace function public.vendor_staff_order_queue(p_vendor_id uuid)
returns table (
  vendor_order_id uuid,
  order_id uuid,
  order_status text,
  workflow_status text,
  created_at timestamptz,
  items jsonb
)
language plpgsql
stable
security definer
set search_path=''
as $$
declare
  v_is_owner boolean;
  v_role text;
begin
  select vendor.owner_id=auth.uid() into v_is_owner
  from public.vendors vendor where vendor.id=p_vendor_id;
  select staff.staff_role into v_role
  from public.vendor_staff staff
  where staff.vendor_id=p_vendor_id and staff.user_id=auth.uid() and staff.is_active
  limit 1;
  if not coalesce(v_is_owner,false)
     and coalesce(v_role,'') not in ('manager','cashier_orders','dispatch_handoff')
  then raise exception 'vendor_access_denied'; end if;
  return query
  select ov.id,ov.order_id,order_row.status::text,
         coalesce(workflow.status,'received'),ov.created_at,
         jsonb_agg(jsonb_build_object(
           'name',line.item_name_snapshot,
           'quantity',line.quantity,
           'grossMinor',line.unit_price_minor*line.quantity,
           'commissionMinor',round((line.unit_price_minor*line.quantity)*
             case when coalesce(vendor.payout_schedule,'weekly')='48h' then 1500 else 1200 end/10000.0)::bigint,
           'netMinor',(line.unit_price_minor*line.quantity)-round((line.unit_price_minor*line.quantity)*
             case when coalesce(vendor.payout_schedule,'weekly')='48h' then 1500 else 1200 end/10000.0)::bigint,
           'vehicleClass',coalesce(order_row.vehicle_class,'bicycle')
         ) order by line.id)
  from public.order_vendors ov
  join public.orders order_row on order_row.id=ov.order_id
  join public.vendors vendor on vendor.id=ov.vendor_id
  join public.order_items line on line.order_vendor_id=ov.id
  left join public.vendor_order_workflow workflow on workflow.order_vendor_id=ov.id
  where ov.vendor_id=p_vendor_id
  group by ov.id,ov.order_id,order_row.status,workflow.status,ov.created_at,order_row.vehicle_class,vendor.payout_schedule
  order by ov.created_at desc;
end;
$$;
revoke all on function public.vendor_staff_order_queue(uuid) from public,anon;
grant execute on function public.vendor_staff_order_queue(uuid) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.order_vendors;
exception when duplicate_object then null;
end $$;

