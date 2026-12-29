-- Jane Furse launch seed template.
-- Run in the linked project's Supabase Dashboard > SQL Editor after filling in
-- the staging INSERTs below with vendor-approved account IDs, real locations,
-- and the vendors' confirmed catalog/prices. This script deliberately fails
-- closed when no real rows are supplied; it does not invent merchants or stock.
-- Safe to re-run: vendor and catalog rows are upserted by the supplied stable IDs.
--
-- Do not run this in production until each owner has explicitly agreed to sell
-- and the launch operator has approved the listed vendor records.

begin;

create temporary table jane_furse_launch_vendors (
  seed_id uuid primary key,
  owner_id uuid not null references public.profiles (id),
  display_name text not null check (length(trim(display_name)) between 2 and 160),
  district text not null check (district = 'Sekhukhune District Municipality'),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  payout_tier public.vendor_payout_tier not null
) on commit drop;

create temporary table jane_furse_launch_items (
  seed_id uuid primary key,
  vendor_seed_id uuid not null references jane_furse_launch_vendors (seed_id),
  name text not null check (length(trim(name)) between 1 and 200),
  description text,
  item_type public.catalog_item_type not null,
  volume_l integer not null check (volume_l >= 0),
  price_minor bigint not null check (price_minor > 0),
  prep_time_minutes integer not null default 0 check (prep_time_minutes between 0 and 1440),
  constraint launch_item_volume_matches_type check (
    (item_type = 'product' and volume_l > 0)
    or (item_type = 'service' and volume_l = 0)
  )
) on commit drop;

-- Add one INSERT per approved vendor, using a stable seed_id and an existing
-- auth-backed public.profiles.id as owner_id. Do not use a lead's email or ID
-- as vendor authorization.
-- Example shape (replace every value with approved real data):
-- insert into jane_furse_launch_vendors
--   (seed_id, owner_id, display_name, district, latitude, longitude, payout_tier)
-- values
--   ('<stable-vendor-uuid>', '<approved-owner-profile-uuid>',
--    '<approved-store-name>', 'Sekhukhune District Municipality',
--    <verified-latitude>, <verified-longitude>, 'biweekly_5');

-- Add catalog entries only after the vendor row above exists in staging.
-- price_minor is cents (R100.00 = 10000). Use volume_l=0 for services.
-- Example shape:
-- insert into jane_furse_launch_items
--   (seed_id, vendor_seed_id, name, description, item_type, volume_l, price_minor, prep_time_minutes)
-- values
--   ('<stable-item-uuid>', '<stable-vendor-uuid>',
--    '<approved-item-name>', '<accurate item description>',
--    'product', <verified-volume-litres>, <confirmed-price-in-cents>, <prep-minutes>);

do $$
begin
  if not exists (select 1 from jane_furse_launch_vendors)
     or not exists (select 1 from jane_furse_launch_items) then
    raise exception 'Add approved Jane Furse vendors and their confirmed catalog items to the staging INSERTs before running this seed';
  end if;

  if exists (
    select 1
    from jane_furse_launch_vendors seed
    join public.vendors existing on existing.id = seed.seed_id
    where existing.owner_id <> seed.owner_id
  ) then
    raise exception 'A vendor seed ID already belongs to a different owner';
  end if;

  if exists (
    select 1
    from jane_furse_launch_items seed
    join public.catalog_items existing on existing.id = seed.seed_id
    join jane_furse_launch_vendors vendor_seed on vendor_seed.seed_id = seed.vendor_seed_id
    where existing.vendor_id <> vendor_seed.seed_id
  ) then
    raise exception 'A catalog seed ID already belongs to a different vendor';
  end if;
end;
$$;

insert into public.vendors
  (id, owner_id, display_name, status, payout_tier, district, location)
select
  seed.seed_id,
  seed.owner_id,
  trim(seed.display_name),
  'active',
  seed.payout_tier,
  seed.district,
  extensions.st_setsrid(extensions.st_makepoint(seed.longitude, seed.latitude), 4326)::extensions.geography
from jane_furse_launch_vendors seed
on conflict (id) do update set
  display_name = excluded.display_name,
  status = excluded.status,
  payout_tier = excluded.payout_tier,
  district = excluded.district,
  location = excluded.location
where public.vendors.owner_id = excluded.owner_id;

insert into public.catalog_items
  (id, vendor_id, name, description, item_type, volume_l, price_minor, prep_time_minutes, is_available)
select
  item.seed_id,
  vendor.seed_id,
  trim(item.name),
  item.description,
  item.item_type,
  item.volume_l,
  item.price_minor,
  item.prep_time_minutes,
  true
from jane_furse_launch_items item
join jane_furse_launch_vendors vendor on vendor.seed_id = item.vendor_seed_id
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  item_type = excluded.item_type,
  volume_l = excluded.volume_l,
  price_minor = excluded.price_minor,
  prep_time_minutes = excluded.prep_time_minutes,
  is_available = excluded.is_available
where public.catalog_items.vendor_id = excluded.vendor_id;

commit;