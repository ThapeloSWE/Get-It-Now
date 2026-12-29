create or replace function public.discover_active_vendors(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_m double precision default 50000
)
returns table (vendor_id uuid, display_name text, distance_m double precision)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.display_name,
    extensions.st_distance(
      v.location,
      extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography
    )
  from public.vendors v
  where v.status = 'active'
    and v.location is not null
    and extensions.st_dwithin(
      v.location,
      extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
      least(greatest(p_radius_m, 0), 50000)
    )
  order by 3 asc, v.id asc;
$$;

revoke all on function public.discover_active_vendors(double precision, double precision, double precision) from public;
grant execute on function public.discover_active_vendors(double precision, double precision, double precision) to anon, authenticated;
