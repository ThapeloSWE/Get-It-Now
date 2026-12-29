create table if not exists public.provinces (
  code text primary key,
  name text not null unique
);

create table if not exists public.districts (
  code text primary key,
  province_code text not null references public.provinces(code),
  name text not null,
  district_type text not null check (district_type in ('metropolitan', 'district')),
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null references public.vendors(id) on delete set null,
  unique(province_code, name)
);

create table if not exists public.local_municipalities (
  id uuid primary key default gen_random_uuid(),
  district_code text not null references public.districts(code),
  name text not null,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null references public.vendors(id) on delete set null,
  unique(district_code, name)
);

create table if not exists public.towns (
  id uuid primary key default gen_random_uuid(),
  province_code text not null references public.provinces(code),
  district_code text references public.districts(code),
  municipality_id uuid references public.local_municipalities(id),
  name text not null,
  latitude double precision,
  longitude double precision,
  is_active_launch_corridor boolean not null default false,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  unique(province_code,name)
);

create table if not exists public.corridors (
  id uuid primary key default gen_random_uuid(),
  town_id uuid not null references public.towns(id) on delete cascade,
  name text not null,
  latitude double precision,
  longitude double precision,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  unique(town_id,name)
);

create table if not exists public.shopping_centres (
  id uuid primary key default gen_random_uuid(),
  town_id uuid not null references public.towns(id) on delete cascade,
  name text not null,
  latitude double precision,
  longitude double precision,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  unique(town_id,name)
);

alter table public.towns add column if not exists is_verified boolean not null default true;
alter table public.towns add column if not exists is_custom_submission boolean not null default false;
alter table public.towns add column if not exists submitted_by_vendor_id uuid null references public.vendors(id) on delete set null;
alter table public.towns add column if not exists is_active_launch_corridor boolean not null default false;

alter table public.corridors add column if not exists is_verified boolean not null default true;
alter table public.corridors add column if not exists is_custom_submission boolean not null default false;
alter table public.corridors add column if not exists submitted_by_vendor_id uuid null references public.vendors(id) on delete set null;

alter table public.shopping_centres add column if not exists is_verified boolean not null default true;
alter table public.shopping_centres add column if not exists is_custom_submission boolean not null default false;
alter table public.shopping_centres add column if not exists submitted_by_vendor_id uuid null references public.vendors(id) on delete set null;

alter table public.provinces enable row level security;
alter table public.districts enable row level security;
alter table public.local_municipalities enable row level security;
alter table public.towns enable row level security;
alter table public.corridors enable row level security;
alter table public.shopping_centres enable row level security;

drop policy if exists provinces_read on public.provinces;
create policy provinces_read on public.provinces
  for select to anon, authenticated using (true);

drop policy if exists districts_read on public.districts;
create policy districts_read on public.districts
  for select to anon, authenticated using (is_verified or is_custom_submission = false);

drop policy if exists municipalities_read on public.local_municipalities;
create policy municipalities_read on public.local_municipalities
  for select to anon, authenticated using (is_verified or is_custom_submission = false);

drop policy if exists towns_read_verified_or_owner_or_admin on public.towns;
create policy towns_read_verified_or_owner_or_admin on public.towns
  for select to anon, authenticated using (
    is_verified
    or submitted_by_vendor_id in (
      select v.id from public.vendors v where v.owner_id = (select auth.uid())
    )
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
  );

drop policy if exists corridors_read_verified_or_owner_or_admin on public.corridors;
create policy corridors_read_verified_or_owner_or_admin on public.corridors
  for select to anon, authenticated using (
    is_verified
    or submitted_by_vendor_id in (
      select v.id from public.vendors v where v.owner_id = (select auth.uid())
    )
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
  );

drop policy if exists shopping_centres_read_verified_or_owner_or_admin on public.shopping_centres;
create policy shopping_centres_read_verified_or_owner_or_admin on public.shopping_centres
  for select to anon, authenticated using (
    is_verified
    or submitted_by_vendor_id in (
      select v.id from public.vendors v where v.owner_id = (select auth.uid())
    )
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
  );

create or replace function public.submit_custom_location(
  p_town_name text,
  p_centre_name text default null,
  p_latitude double precision default null,
  p_longitude double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user uuid := auth.uid();
  v_vendor public.vendors%rowtype;
  v_town public.towns%rowtype;
  v_centre public.shopping_centres%rowtype;
  v_province text;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  select * into v_vendor from public.vendors where owner_id=v_user limit 1;
  if not found then raise exception 'vendor_profile_required'; end if;
  if p_town_name is null or length(trim(p_town_name)) < 2 then raise exception 'invalid_town_name'; end if;
  if p_latitude is not null and (p_latitude not between -90 and 90) then raise exception 'invalid_latitude'; end if;
  if p_longitude is not null and (p_longitude not between -180 and 180) then raise exception 'invalid_longitude'; end if;

  select p.code into v_province
  from public.provinces p
  where lower(p.name)=lower(trim(split_part(v_vendor.district,' — ',1)))
     or upper(p.code)=upper(trim(split_part(v_vendor.district,' — ',1)))
  limit 1;
  if v_province is null then raise exception 'vendor_province_unresolved'; end if;

  select * into v_town
  from public.towns
  where province_code=v_province and lower(name)=lower(trim(p_town_name))
  limit 1;

  if not found then
    insert into public.towns(province_code,name,latitude,longitude,is_verified,is_custom_submission,submitted_by_vendor_id)
    values(v_province,trim(p_town_name),p_latitude,p_longitude,false,true,v_vendor.id)
    returning * into v_town;
  end if;

  if p_centre_name is not null and length(trim(p_centre_name)) >= 2 then
    select * into v_centre
    from public.shopping_centres
    where town_id=v_town.id and lower(name)=lower(trim(p_centre_name))
    limit 1;
    if not found then
      insert into public.shopping_centres(town_id,name,latitude,longitude,is_verified,is_custom_submission,submitted_by_vendor_id)
      values(v_town.id,trim(p_centre_name),p_latitude,p_longitude,false,true,v_vendor.id)
      returning * into v_centre;
    end if;
  end if;

  return jsonb_build_object(
    'town',jsonb_build_object('id',v_town.id,'name',v_town.name,'verified',v_town.is_verified,'custom',v_town.is_custom_submission),
    'shopping_centre',case when v_centre.id is null then null else jsonb_build_object('id',v_centre.id,'name',v_centre.name,'verified',v_centre.is_verified,'custom',v_centre.is_custom_submission) end
  );
end;
$$;

revoke all on function public.submit_custom_location(text,text,double precision,double precision) from public,anon;
grant execute on function public.submit_custom_location(text,text,double precision,double precision) to authenticated;
