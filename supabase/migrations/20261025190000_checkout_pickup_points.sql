-- Pickup coordinates for checkout routing. service_role only: vendor locations are
-- resolved server-side and never trusted from the client.

create function public.checkout_pickup_points(p_items jsonb)
returns table (
  vendor_id uuid,
  latitude double precision,
  longitude double precision
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    v.id,
    extensions.st_y(v.location::extensions.geometry),
    extensions.st_x(v.location::extensions.geometry)
  from public.vendors v
  where v.status = 'active'
    and v.location is not null
    and v.id in (
      select ci.vendor_id
      from public.catalog_items ci
      where ci.is_available
        and ci.id in (
          select (e->>'catalog_item_id')::uuid
          from jsonb_array_elements(p_items) e
        )
    )
  order by v.id;
$$;

revoke all on function public.checkout_pickup_points(jsonb) from public, anon, authenticated;
grant execute on function public.checkout_pickup_points(jsonb) to service_role;
