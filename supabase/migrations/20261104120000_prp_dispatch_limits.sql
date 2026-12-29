-- Align driver freshness and handoff PIN lockout with the approved PRP.

alter type public.order_status add value if not exists 'requires_op_review';

create or replace function public.find_eligible_dispatch_drivers(
  p_order_id uuid,
  p_radius_m integer default 5000,
  p_limit integer default 20,
  p_max_location_age interval default interval '3 minutes'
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

create or replace function public.complete_delivery_with_pin(
  p_order_id uuid,
  p_driver_id uuid,
  p_pin text,
  p_latitude double precision,
  p_longitude double precision,
  p_max_distance_m integer default 150,
  p_max_attempts integer default 3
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
  p_max_attempts := least(greatest(coalesce(p_max_attempts, 3), 1), 3);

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

    if v_attempts >= p_max_attempts then
      update public.orders
      set status = 'requires_op_review'
      where id = p_order_id;

      insert into public.order_status_events
        (order_id, actor_profile_id, from_status, to_status, reason)
      values (p_order_id, p_driver_id, v_order.status, 'requires_op_review', 'handoff PIN attempt limit reached');
    end if;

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

revoke all on function public.find_eligible_dispatch_drivers(uuid, integer, integer, interval)
  from public, anon, authenticated;
grant execute on function public.find_eligible_dispatch_drivers(uuid, integer, integer, interval)
  to service_role;

revoke all on function public.complete_delivery_with_pin(uuid, uuid, text, double precision, double precision, integer, integer)
  from public, anon, authenticated;
grant execute on function public.complete_delivery_with_pin(uuid, uuid, text, double precision, double precision, integer, integer)
  to service_role;
