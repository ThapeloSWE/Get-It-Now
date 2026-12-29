alter table public.towns
  add column if not exists submitted_by_user_id uuid null references auth.users(id) on delete set null;

alter table public.corridors
  add column if not exists submitted_by_user_id uuid null references auth.users(id) on delete set null;

insert into public.provinces(code, name) values
  ('EC', 'Eastern Cape'),
  ('FS', 'Free State'),
  ('GP', 'Gauteng'),
  ('KZN', 'KwaZulu-Natal'),
  ('LP', 'Limpopo'),
  ('MP', 'Mpumalanga'),
  ('NC', 'Northern Cape'),
  ('NW', 'North West'),
  ('WC', 'Western Cape')
on conflict (code) do update set name = excluded.name;

drop policy if exists towns_read_verified_or_owner_or_admin on public.towns;
create policy towns_read_verified_or_owner_or_admin on public.towns
  for select to anon, authenticated using (
    is_verified
    or submitted_by_user_id = (select auth.uid())
    or submitted_by_vendor_id in (
      select v.id from public.vendors v where v.owner_id = (select auth.uid())
    )
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
  );

drop policy if exists corridors_read_verified_or_owner_or_admin on public.corridors;
create policy corridors_read_verified_or_owner_or_admin on public.corridors
  for select to anon, authenticated using (
    is_verified
    or submitted_by_user_id = (select auth.uid())
    or submitted_by_vendor_id in (
      select v.id from public.vendors v where v.owner_id = (select auth.uid())
    )
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
  );

create or replace function public.submit_custom_corridor(
  p_town_name text,
  p_province_name text,
  p_corridor_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_province_code text;
  v_town public.towns%rowtype;
  v_corridor public.corridors%rowtype;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if p_town_name is null or length(trim(p_town_name)) not between 2 and 120 then
    raise exception 'invalid_town_name';
  end if;
  if p_province_name is null or length(trim(p_province_name)) not between 2 and 80 then
    raise exception 'invalid_province_name';
  end if;
  if p_corridor_name is null or length(trim(p_corridor_name)) not between 2 and 120 then
    raise exception 'invalid_corridor_name';
  end if;

  select p.code into v_province_code
  from public.provinces p
  where lower(p.name) = lower(trim(p_province_name))
     or upper(p.code) = upper(trim(p_province_name))
  limit 1;
  if v_province_code is null then raise exception 'province_not_found'; end if;

  select * into v_town
  from public.towns
  where province_code = v_province_code
    and lower(name) = lower(trim(p_town_name))
  limit 1;

  if not found then
    insert into public.towns(
      province_code, name, is_active_launch_corridor, is_verified,
      is_custom_submission, submitted_by_user_id
    )
    values(v_province_code, trim(p_town_name), false, false, true, v_user)
    returning * into v_town;
  end if;

  if exists (
    select 1 from public.corridors c
    where c.town_id = v_town.id and lower(c.name) = lower(trim(p_corridor_name))
  ) then
    raise exception 'corridor_already_exists';
  end if;

  insert into public.corridors(
    town_id, name, is_verified, is_custom_submission, submitted_by_user_id
  )
  values(v_town.id, trim(p_corridor_name), false, true, v_user)
  returning * into v_corridor;

  return jsonb_build_object(
    'status', 'pending_review',
    'town', v_town.name,
    'province', v_province_code,
    'corridor', jsonb_build_object('id', v_corridor.id, 'name', v_corridor.name)
  );
end;
$$;

revoke all on function public.submit_custom_corridor(text, text, text) from public, anon;
grant execute on function public.submit_custom_corridor(text, text, text) to authenticated;

create or replace function public.review_custom_corridor(
  p_corridor_id uuid,
  p_approved boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_corridor public.corridors%rowtype;
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'master_admin'
     or coalesce((select auth.jwt() ->> 'aal'), '') <> 'aal2' then
    raise exception 'master_admin_mfa_required';
  end if;

  select * into v_corridor
  from public.corridors
  where id = p_corridor_id and is_custom_submission = true and is_verified = false
  for update;
  if not found then raise exception 'corridor_submission_not_found'; end if;

  if p_approved then
    update public.corridors set is_verified = true where id = v_corridor.id;
    update public.towns set is_verified = true, is_active_launch_corridor = true
    where id = v_corridor.town_id;
  else
    delete from public.corridors where id = v_corridor.id;
    delete from public.towns t
    where t.id = v_corridor.town_id
      and t.is_custom_submission = true
      and t.is_verified = false
      and t.submitted_by_user_id = v_corridor.submitted_by_user_id
      and not exists (select 1 from public.corridors c where c.town_id = t.id)
      and not exists (select 1 from public.shopping_centres s where s.town_id = t.id);
  end if;
end;
$$;

revoke all on function public.review_custom_corridor(uuid, boolean) from public, anon;
grant execute on function public.review_custom_corridor(uuid, boolean) to authenticated;
