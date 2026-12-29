alter table public.vendors
  add column if not exists banner_url text,
  add column if not exists logo_url text;

alter table public.catalog_items
  add column if not exists image_url text,
  add column if not exists category text not null default 'General'
    check (length(trim(category)) between 1 and 80);

alter table public.profiles add column if not exists full_name text;
update public.profiles
set full_name = coalesce(nullif(trim(full_name), ''), display_name)
where full_name is null or length(trim(full_name)) = 0;
alter table public.profiles alter column full_name set not null;
grant update (full_name) on public.profiles to authenticated;

create or replace function private.create_profile_for_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_full_name text;
  v_display_name text;
begin
  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(concat_ws(
      ' ',
      nullif(trim(new.raw_user_meta_data ->> 'first_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'last_name'), '')
    )), ''),
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Get It Now user'
  );
  v_display_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    v_full_name
  );
  insert into public.profiles (id, display_name, full_name)
  values (new.id, left(v_display_name, 120), left(v_full_name, 160))
  on conflict (id) do nothing;
  return new;
end;
$$;

create table if not exists public.vendor_staff (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  first_name text not null check (length(trim(first_name)) between 1 and 80),
  last_name text not null check (length(trim(last_name)) between 1 and 80),
  email text not null check (length(trim(email)) between 3 and 254),
  staff_role text not null check (staff_role in (
    'manager', 'cashier_orders', 'catalog_clerk', 'dispatch_handoff'
  )),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists vendor_staff_email_unique
  on public.vendor_staff (vendor_id, lower(email));
create unique index if not exists vendor_staff_user_unique
  on public.vendor_staff (vendor_id, user_id)
  where user_id is not null;

alter table public.vendor_staff enable row level security;
alter table public.vendor_staff force row level security;
revoke all on public.vendor_staff from public, anon, authenticated;
grant select on public.vendor_staff to authenticated;
grant insert (vendor_id, first_name, last_name, email, staff_role, is_active)
  on public.vendor_staff to authenticated;
grant update (is_active) on public.vendor_staff to authenticated;

create or replace function private.is_active_vendor_staff(
  p_vendor_id uuid,
  p_staff_role text default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.vendor_staff staff
    where staff.vendor_id = p_vendor_id
      and staff.user_id = (select auth.uid())
      and staff.is_active
      and (p_staff_role is null or staff.staff_role = p_staff_role)
  );
$$;

revoke all on function private.is_active_vendor_staff(uuid, text) from public, anon;
grant execute on function private.is_active_vendor_staff(uuid, text) to authenticated;

drop policy if exists vendor_staff_select_owner_or_self on public.vendor_staff;
create policy vendor_staff_select_owner_or_self
  on public.vendor_staff for select to authenticated
  using (
    is_active and user_id = (select auth.uid())
    or exists (
      select 1 from public.vendors vendor
      where vendor.id = vendor_id and vendor.owner_id = (select auth.uid())
    )
  );

drop policy if exists vendor_staff_insert_owner on public.vendor_staff;
create policy vendor_staff_insert_owner
  on public.vendor_staff for insert to authenticated
  with check (
    exists (
      select 1 from public.vendors vendor
      where vendor.id = vendor_id and vendor.owner_id = (select auth.uid())
    )
  );

drop policy if exists vendor_staff_update_owner on public.vendor_staff;
create policy vendor_staff_update_owner
  on public.vendor_staff for update to authenticated
  using (
    exists (
      select 1 from public.vendors vendor
      where vendor.id = vendor_id and vendor.owner_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.vendors vendor
      where vendor.id = vendor_id and vendor.owner_id = (select auth.uid())
    )
  );

drop policy if exists vendors_select_assigned_staff on public.vendors;
create policy vendors_select_assigned_staff
  on public.vendors for select to authenticated
  using (private.is_active_vendor_staff(id, null));

drop policy if exists catalog_items_select_assigned_staff on public.catalog_items;
create policy catalog_items_select_assigned_staff
  on public.catalog_items for select to authenticated
  using (private.is_active_vendor_staff(vendor_id, null));

drop policy if exists catalog_items_insert_catalog_staff on public.catalog_items;
create policy catalog_items_insert_catalog_staff
  on public.catalog_items for insert to authenticated
  with check (
    private.is_active_vendor_staff(vendor_id, 'manager')
    or private.is_active_vendor_staff(vendor_id, 'catalog_clerk')
  );

drop policy if exists catalog_items_update_catalog_staff on public.catalog_items;
create policy catalog_items_update_catalog_staff
  on public.catalog_items for update to authenticated
  using (
    private.is_active_vendor_staff(vendor_id, 'manager')
    or private.is_active_vendor_staff(vendor_id, 'catalog_clerk')
  )
  with check (
    private.is_active_vendor_staff(vendor_id, 'manager')
    or private.is_active_vendor_staff(vendor_id, 'catalog_clerk')
  );

drop policy if exists catalog_items_delete_catalog_staff on public.catalog_items;
create policy catalog_items_delete_catalog_staff
  on public.catalog_items for delete to authenticated
  using (
    private.is_active_vendor_staff(vendor_id, 'manager')
    or private.is_active_vendor_staff(vendor_id, 'catalog_clerk')
  );

grant insert (image_url, category) on public.catalog_items to authenticated;
grant update (image_url, category) on public.catalog_items to authenticated;

create table if not exists public.vendor_order_workflow (
  order_vendor_id uuid primary key references public.order_vendors (id) on delete cascade,
  status text not null check (status in ('preparing', 'ready_for_pickup')),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id)
);

alter table public.vendor_order_workflow enable row level security;
alter table public.vendor_order_workflow force row level security;
revoke all on public.vendor_order_workflow from public, anon, authenticated;

create or replace function public.dispatch_next_driver(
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
  if exists (
    select 1
    from public.order_vendors ov
    left join public.vendor_order_workflow workflow on workflow.order_vendor_id = ov.id
    where ov.order_id = p_order_id
      and workflow.status is distinct from 'ready_for_pickup'
  ) then
    return jsonb_build_object('result', 'vendor_preparation_pending');
  end if;

  update public.dispatch_offers
  set status = 'expired'
  where order_id = p_order_id and status = 'offered' and expires_at <= now();
  select * into v_live from public.dispatch_offers where order_id = p_order_id and status = 'offered';
  if found then
    return jsonb_build_object('result', 'offer_active', 'offer_id', v_live.id, 'driver_id', v_live.driver_id, 'expires_at', v_live.expires_at);
  end if;

  select * into v_driver from public.find_eligible_dispatch_drivers(p_order_id, v_radius, 1);
  if not found and p_fallback_radius_m > p_radius_m then
    v_radius := p_fallback_radius_m;
    select * into v_driver from public.find_eligible_dispatch_drivers(p_order_id, v_radius, 1);
  end if;
  if not found then
    return jsonb_build_object('result', 'no_drivers');
  end if;

  insert into public.dispatch_offers (order_id, driver_id, offered_at, expires_at)
  values (p_order_id, v_driver.driver_id, now(), now() + make_interval(secs => p_offer_window_seconds))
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

create or replace function public.claim_vendor_staff_access()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
begin
  if v_user_id is null or v_email = '' then
    return false;
  end if;

  update public.vendor_staff
  set user_id = v_user_id
  where lower(email) = v_email
    and is_active
    and (user_id is null or user_id = v_user_id);
  return found;
end;
$$;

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
set search_path = ''
as $$
declare
  v_role text;
  v_is_owner boolean;
begin
  select vendor.owner_id = auth.uid()
    into v_is_owner
  from public.vendors vendor
  where vendor.id = p_vendor_id;

  select staff.staff_role into v_role
  from public.vendor_staff staff
  where staff.vendor_id = p_vendor_id
    and staff.user_id = auth.uid()
    and staff.is_active
  limit 1;

  if not coalesce(v_is_owner, false)
     and coalesce(v_role, '') not in ('manager', 'cashier_orders', 'dispatch_handoff') then
    raise exception 'vendor_access_denied';
  end if;

  return query
  select
    ov.id,
    ov.order_id,
    order_row.status::text,
    coalesce(workflow.status, 'received'),
    ov.created_at,
    jsonb_agg(jsonb_build_object(
      'name', line.item_name_snapshot,
      'quantity', line.quantity
    ) order by line.id)
  from public.order_vendors ov
  join public.orders order_row on order_row.id = ov.order_id
  join public.order_items line on line.order_vendor_id = ov.id
  left join public.vendor_order_workflow workflow on workflow.order_vendor_id = ov.id
  where ov.vendor_id = p_vendor_id
    and order_row.status not in ('completed', 'cancelled')
    and (v_role is distinct from 'dispatch_handoff'
      or coalesce(workflow.status, 'received') = 'ready_for_pickup')
  group by ov.id, ov.order_id, order_row.status, workflow.status, ov.created_at
  order by ov.created_at desc
  limit 100;
end;
$$;

create or replace function public.vendor_staff_set_order_stage(
  p_vendor_order_id uuid,
  p_next_status text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vendor_id uuid;
  v_order_id uuid;
  v_order_status public.order_status;
  v_role text;
  v_is_owner boolean;
  v_current_status text;
begin
  if p_next_status not in ('preparing', 'ready_for_pickup') then
    raise exception 'invalid_vendor_order_stage';
  end if;

  select ov.vendor_id, ov.order_id, order_row.status
    into v_vendor_id, v_order_id, v_order_status
  from public.order_vendors ov
  join public.orders order_row on order_row.id = ov.order_id
  where ov.id = p_vendor_order_id
  for update of ov;
  if not found then
    raise exception 'vendor_order_not_found';
  end if;

  select vendor.owner_id = auth.uid()
    into v_is_owner
  from public.vendors vendor
  where vendor.id = v_vendor_id;
  select staff.staff_role into v_role
  from public.vendor_staff staff
  where staff.vendor_id = v_vendor_id
    and staff.user_id = auth.uid()
    and staff.is_active
  limit 1;
  if not coalesce(v_is_owner, false) and coalesce(v_role, '') not in ('manager', 'cashier_orders') then
    raise exception 'vendor_access_denied';
  end if;
  if v_order_status not in ('ready_for_dispatch', 'dispatching') then
    raise exception 'order_not_ready_for_vendor_processing';
  end if;

  select workflow.status into v_current_status
  from public.vendor_order_workflow workflow
  where workflow.order_vendor_id = p_vendor_order_id
  for update;
  v_current_status := coalesce(v_current_status, 'received');
  if p_next_status = 'preparing' and v_current_status not in ('received', 'preparing') then
    raise exception 'invalid_vendor_order_transition';
  end if;
  if p_next_status = 'ready_for_pickup' and v_current_status not in ('preparing', 'ready_for_pickup') then
    raise exception 'invalid_vendor_order_transition';
  end if;

  insert into public.vendor_order_workflow (order_vendor_id, status, updated_by)
  values (p_vendor_order_id, p_next_status, auth.uid())
  on conflict (order_vendor_id) do update
  set status = excluded.status,
      updated_by = excluded.updated_by,
      updated_at = now();
  if p_next_status = 'ready_for_pickup'
     and not exists (
       select 1
       from public.order_vendors other_vendor_order
       left join public.vendor_order_workflow other_workflow
         on other_workflow.order_vendor_id = other_vendor_order.id
       where other_vendor_order.order_id = v_order_id
         and other_workflow.status is distinct from 'ready_for_pickup'
     ) then
    perform public.dispatch_next_driver(v_order_id);
  end if;
  return p_next_status;
end;
$$;

create or replace function public.vendor_top_products(p_vendor_ids uuid[])
returns table (vendor_id uuid, products jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with requested as (
    select distinct unnest(p_vendor_ids) as id
    where coalesce(array_length(p_vendor_ids, 1), 0) between 1 and 100
  ),
  sales as (
    select line.catalog_item_id, sum(line.quantity)::bigint as quantity_sold
    from public.order_items line
    join public.order_vendors ov on ov.id = line.order_vendor_id
    join public.orders order_row on order_row.id = ov.order_id
    where order_row.status = 'completed'
      and line.catalog_item_id is not null
    group by line.catalog_item_id
  ),
  ranked as (
    select
      item.vendor_id,
      item.id,
      item.name,
      item.price_minor,
      item.image_url,
      item.category,
      coalesce(sales.quantity_sold, 0) as quantity_sold,
      row_number() over (
        partition by item.vendor_id
        order by
          case when coalesce(sales.quantity_sold, 0) > 0 then 0 else 1 end,
          sales.quantity_sold desc nulls last,
          item.created_at desc,
          item.id
      ) as position
    from public.catalog_items item
    join requested on requested.id = item.vendor_id
    join public.vendors vendor on vendor.id = item.vendor_id and vendor.status = 'active'
    left join sales on sales.catalog_item_id = item.id
    where item.is_available
      and item.item_type = 'product'
  )
  select ranked.vendor_id,
    jsonb_agg(jsonb_build_object(
      'id', ranked.id,
      'name', ranked.name,
      'price_minor', ranked.price_minor,
      'image_url', ranked.image_url,
      'category', ranked.category,
      'quantity_sold', ranked.quantity_sold
    ) order by ranked.position)
  from ranked
  where ranked.position <= 3
  group by ranked.vendor_id;
$$;

revoke all on function public.claim_vendor_staff_access() from public, anon;
revoke all on function public.vendor_staff_order_queue(uuid) from public, anon;
revoke all on function public.vendor_staff_set_order_stage(uuid, text) from public, anon;
revoke all on function public.vendor_top_products(uuid[]) from public;
grant execute on function public.claim_vendor_staff_access() to authenticated;
grant execute on function public.vendor_staff_order_queue(uuid) to authenticated;
grant execute on function public.vendor_staff_set_order_stage(uuid, text) to authenticated;
grant execute on function public.vendor_top_products(uuid[]) to anon, authenticated;
