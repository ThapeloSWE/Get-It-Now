alter table public.vendors add column if not exists payout_schedule text not null default 'weekly';
alter table public.vendors add column if not exists commission_rate_bps integer not null default 1200;
alter table public.vendors drop constraint if exists vendors_payout_schedule_check;
alter table public.vendors add constraint vendors_payout_schedule_check
  check (payout_schedule in ('weekly','48h'));
alter table public.vendors drop constraint if exists vendors_commission_rate_bps_check;
alter table public.vendors add constraint vendors_commission_rate_bps_check
  check (commission_rate_bps in (1200,1500));

create or replace function public.live_vehicle_base_fee_minor(p_vehicle_class text)
returns bigint
language sql
immutable
set search_path=''
as $$
  select case p_vehicle_class
    when 'walker' then 1000
    when 'bicycle' then 1500
    when 'e_bike' then 1500
    when 'motorbike' then 2000
    when 'car' then 2800
    when 'bakkie' then 10000
    when 'truck' then 25000
    else null
  end::bigint;
$$;

create or replace function public.live_extra_store_fee_minor(p_vehicle_class text)
returns bigint
language sql
immutable
set search_path=''
as $$
  select case p_vehicle_class
    when 'walker' then 500
    when 'bicycle' then 500
    when 'e_bike' then 500
    when 'motorbike' then 600
    when 'car' then 700
    when 'bakkie' then 800
    when 'truck' then 1000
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
  v_extra_store bigint;
  v_delivery bigint;
begin
  v_base := public.live_vehicle_base_fee_minor(p_vehicle_class);
  if v_base is null then raise exception 'invalid_vehicle_class'; end if;
  if p_distance_m is null or p_distance_m < 0 or p_distance_m > 200000 then raise exception 'invalid_distance'; end if;
  if p_extra_stops is null or p_extra_stops < 0 or p_extra_stops > 50 then raise exception 'invalid_extra_stops'; end if;
  v_distance := greatest(ceil(p_distance_m::numeric/1000.0),0)::bigint*200;
  v_extra_store := public.live_extra_store_fee_minor(p_vehicle_class)*p_extra_stops;
  v_delivery := v_base+v_distance+v_extra_store;
  return jsonb_build_object(
    'vehicle_base_minor',v_base,
    'tiered_distance_minor',v_distance,
    'courier_surcharge_minor',0,
    'extra_stop_minor',v_extra_store,
    'delivery_fee_minor',v_delivery,
    'platform_delivery_fee_minor',0,
    'courier_payout_minor',v_delivery
  );
end;
$$;

alter table public.orders alter column vehicle_class type text;
update public.orders set vehicle_class='bicycle' where vehicle_class not in ('walker','bicycle','e_bike','motorbike','car','bakkie','truck');
alter table public.orders drop constraint if exists orders_vehicle_class_check;
alter table public.orders add constraint orders_vehicle_class_check
  check (vehicle_class in ('walker','bicycle','e_bike','motorbike','car','bakkie','truck'));

alter table public.driver_profiles alter column active_vehicle_class type text;
alter table public.driver_profiles drop constraint if exists driver_profiles_active_vehicle_class_check;
alter table public.driver_profiles add constraint driver_profiles_active_vehicle_class_check
  check (active_vehicle_class in ('walker','bicycle','e_bike','motorbike','car','bakkie','truck'));
