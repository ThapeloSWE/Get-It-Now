create or replace function private.create_profile_for_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display_name text;
begin
  v_display_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Get It Now user'
  );
  insert into public.profiles (id, display_name)
  values (new.id, left(v_display_name, 120))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger auth_user_create_profile
after insert on auth.users
for each row execute function private.create_profile_for_new_auth_user();

alter table public.vendors
  add column district text,
  add column allow_customer_messaging boolean not null default true;

alter table public.catalog_items
  add column prep_time_minutes integer not null default 0
    check (prep_time_minutes between 0 and 1440);

grant update (display_name, payout_tier, district, allow_customer_messaging)
  on public.vendors to authenticated;
grant update (prep_time_minutes)
  on public.catalog_items to authenticated;

create policy vendors_update_owned_profile
  on public.vendors for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy driver_profiles_update_verified_own
  on public.driver_profiles for update to authenticated
  using (profile_id = (select auth.uid()) and is_verified)
  with check (profile_id = (select auth.uid()) and is_verified);

grant update (is_online, last_location, location_updated_at)
  on public.driver_profiles to authenticated;

create function public.onboard_vendor(
  p_display_name text,
  p_district text,
  p_latitude double precision,
  p_longitude double precision
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_vendor_id uuid;
begin
  if v_owner is null or not exists (select 1 from public.profiles where id = v_owner) then
    raise exception 'authentication_required';
  end if;
  if p_display_name is null or length(trim(p_display_name)) not between 2 and 160
     or p_district is null or length(trim(p_district)) not between 2 and 120
     or p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180 then
    raise exception 'invalid_vendor_profile';
  end if;

  if exists (select 1 from public.vendors where owner_id = v_owner) then
    raise exception 'vendor_profile_exists';
  end if;

  insert into public.vendors (owner_id, display_name, district, location, status)
  values (
    v_owner, trim(p_display_name), trim(p_district),
    extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
    'pending'
  )
  returning id into v_vendor_id;
  return v_vendor_id;
end;
$$;

create function public.onboard_driver(
  p_vehicle_class public.vehicle_class,
  p_max_volume_l integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver uuid := auth.uid();
begin
  if v_driver is null or not exists (select 1 from public.profiles where id = v_driver) then
    raise exception 'authentication_required';
  end if;
  if p_vehicle_class is null or p_max_volume_l is null or p_max_volume_l not between 1 and 100000 then
    raise exception 'invalid_driver_profile';
  end if;
  insert into public.driver_profiles (profile_id, vehicle_class, max_volume_l)
  values (v_driver, p_vehicle_class, p_max_volume_l)
  on conflict (profile_id) do nothing;
end;
$$;

create function public.start_assigned_delivery(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_driver uuid := auth.uid();
begin
  if v_driver is null then
    return jsonb_build_object('ok', false, 'code', 'authentication_required');
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.assigned_driver_id is distinct from v_driver then
    return jsonb_build_object('ok', false, 'code', 'not_assigned');
  end if;
  if v_order.status = 'in_progress' then
    return jsonb_build_object('ok', true, 'code', 'already_started');
  end if;
  if v_order.status <> 'assigned' then
    return jsonb_build_object('ok', false, 'code', 'invalid_order_status');
  end if;
  update public.orders set status = 'in_progress' where id = p_order_id;
  update public.order_vendors set status = 'in_progress' where order_id = p_order_id;
  insert into public.order_status_events (order_id, actor_profile_id, from_status, to_status, reason)
  values (p_order_id, v_driver, 'assigned', 'in_progress', 'driver started delivery');
  return jsonb_build_object('ok', true, 'code', 'started');
end;
$$;

create function public.set_driver_availability(
  p_is_online boolean,
  p_latitude double precision,
  p_longitude double precision
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver uuid := auth.uid();
begin
  if v_driver is null or p_is_online is null
     or p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180 then
    return false;
  end if;
  update public.driver_profiles
  set is_online = p_is_online,
      last_location = extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
      location_updated_at = now()
  where profile_id = v_driver and is_verified;
  return found;
end;
$$;

create function public.admin_commercial_metrics()
returns table (kind text, count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select 'active_vendors'::text, count(*)
  from public.vendors
  where (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
    and status = 'active'
  union all
  select 'paid_orders'::text, count(distinct pa.order_id)
  from public.payment_attempts pa
  where (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
    and pa.status = 'succeeded'
  union all
  select 'gmv_minor'::text, coalesce(sum(pa.amount_minor), 0)
  from public.payment_attempts pa
  where (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
    and pa.status = 'succeeded';
$$;

revoke all on function public.onboard_vendor(text, text, double precision, double precision)
  from public, anon;
revoke all on function public.onboard_driver(public.vehicle_class, integer)
  from public, anon;
revoke all on function public.start_assigned_delivery(uuid)
  from public, anon;
revoke all on function public.set_driver_availability(boolean, double precision, double precision)
  from public, anon;
revoke all on function public.admin_commercial_metrics()
  from public, anon, authenticated;
grant execute on function public.onboard_vendor(text, text, double precision, double precision)
  to authenticated;
grant execute on function public.onboard_driver(public.vehicle_class, integer)
  to authenticated;
grant execute on function public.start_assigned_delivery(uuid)
  to authenticated;
grant execute on function public.set_driver_availability(boolean, double precision, double precision)
  to authenticated;
grant execute on function public.admin_commercial_metrics()
  to authenticated;
