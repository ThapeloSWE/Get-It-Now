alter table public.profiles
  add column if not exists phone text,
  add column if not exists default_town text;
grant update (phone, default_town) on public.profiles to authenticated;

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
  insert into public.profiles (id, display_name, full_name, phone, default_town)
  values (
    new.id,
    left(v_display_name, 120),
    left(v_full_name, 160),
    nullif(trim(new.raw_user_meta_data ->> 'phone'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'default_town'), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create table if not exists public.kyc_applications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  application_role text not null check (application_role in ('vendor', 'driver')),
  phone text not null check (length(trim(phone)) between 10 and 25),
  national_id text not null check (national_id ~ '^[0-9]{13}$'),
  district text not null check (length(trim(district)) between 2 and 120),
  business_name text,
  category text check (category is null or category in ('kotas', 'spaza', 'hardware', 'pharmacy', 'services')),
  vehicle_class text check (vehicle_class is null or vehicle_class in ('bicycle', 'motorbike', 'car', 'bakkie', 'truck')),
  identity_document_type text not null check (identity_document_type in ('smart_id', 'drivers_licence')),
  identity_front_path text not null,
  identity_back_path text,
  bank_proof_path text not null,
  vendor_id uuid references public.vendors(id) on delete set null,
  driver_profile_id uuid references public.driver_profiles(profile_id) on delete set null,
  status text not null default 'pending_review' check (status in ('pending_review', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(profile_id, application_role),
  check ((application_role = 'vendor' and business_name is not null and category is not null and vehicle_class is null)
      or (application_role = 'driver' and vehicle_class is not null and business_name is null and category is null)),
  check ((identity_document_type = 'smart_id' and identity_back_path is not null)
      or (identity_document_type = 'drivers_licence' and identity_back_path is null))
);

create or replace function private.is_valid_sa_id(p_id text)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_year integer;
  v_month integer;
  v_day integer;
  v_birth date;
  v_sum integer := 0;
  v_digit integer;
  v_doubled integer;
  v_index integer;
begin
  if p_id is null or p_id !~ '^[0-9]{13}$' then return false; end if;
  v_year := substring(p_id, 1, 2)::integer;
  v_year := case when v_year <= mod(extract(year from current_date)::integer, 100)
    then 2000 + v_year else 1900 + v_year end;
  v_month := substring(p_id, 3, 2)::integer;
  v_day := substring(p_id, 5, 2)::integer;
  begin
    v_birth := make_date(v_year, v_month, v_day);
  exception when others then
    return false;
  end;
  for v_index in 1..12 loop
    v_digit := substring(p_id, v_index, 1)::integer;
    if mod(v_index, 2) = 1 then
      v_sum := v_sum + v_digit;
    else
      v_doubled := v_digit * 2;
      v_sum := v_sum + (v_doubled / 10) + mod(v_doubled, 10);
    end if;
  end loop;
  return mod(10 - mod(v_sum, 10), 10) = substring(p_id, 13, 1)::integer;
end;
$$;
revoke all on function private.is_valid_sa_id(text) from public, anon, authenticated;

alter table public.kyc_applications enable row level security;
grant select on public.kyc_applications to authenticated;
grant update (status, reviewed_by, reviewed_at) on public.kyc_applications to authenticated;
drop policy if exists kyc_applications_owner_or_admin_read on public.kyc_applications;
create policy kyc_applications_owner_or_admin_read on public.kyc_applications
for select to authenticated
using (
  profile_id = (select auth.uid())
  or (
    (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  )
);
drop policy if exists kyc_applications_admin_review on public.kyc_applications;
create policy kyc_applications_admin_review on public.kyc_applications
for update to authenticated
using (
  (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
  and (select auth.jwt() ->> 'aal') = 'aal2'
)
with check (
  (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
  and (select auth.jwt() ->> 'aal') = 'aal2'
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('private-kyc', 'private-kyc', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists private_kyc_owner_upload on storage.objects;
create policy private_kyc_owner_upload on storage.objects
for insert to authenticated
with check (bucket_id = 'private-kyc' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists private_kyc_owner_or_admin_read on storage.objects;
create policy private_kyc_owner_or_admin_read on storage.objects
for select to authenticated
using (
  bucket_id = 'private-kyc'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (
      (select auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
      and (select auth.jwt() ->> 'aal') = 'aal2'
    )
  )
);
drop policy if exists private_kyc_owner_update on storage.objects;
create policy private_kyc_owner_update on storage.objects
for update to authenticated
using (bucket_id = 'private-kyc' and (storage.foldername(name))[1] = (select auth.uid())::text)
with check (bucket_id = 'private-kyc' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists private_kyc_owner_delete on storage.objects;
create policy private_kyc_owner_delete on storage.objects
for delete to authenticated
using (bucket_id = 'private-kyc' and (storage.foldername(name))[1] = (select auth.uid())::text);

revoke all on function public.onboard_vendor(text, text, double precision, double precision) from authenticated;
revoke all on function public.onboard_driver(public.vehicle_class, integer) from authenticated;

create or replace function public.submit_vendor_application(
  p_display_name text,
  p_district text,
  p_latitude double precision,
  p_longitude double precision,
  p_phone text,
  p_national_id text,
  p_category text,
  p_identity_document_type text,
  p_identity_front_path text,
  p_identity_back_path text,
  p_bank_proof_path text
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
  if v_owner is null then raise exception 'authentication_required'; end if;
  if exists (select 1 from public.kyc_applications where profile_id = v_owner and application_role = 'vendor') then
    raise exception 'vendor_profile_exists';
  end if;
  if p_display_name is null or length(trim(p_display_name)) not between 2 and 160
     or p_district is null or length(trim(p_district)) not between 2 and 120
     or p_phone is null or length(trim(p_phone)) not between 10 and 25
     or not private.is_valid_sa_id(p_national_id)
     or p_category not in ('kotas', 'spaza', 'hardware', 'pharmacy', 'services')
     or p_identity_document_type not in ('smart_id', 'drivers_licence')
     or p_identity_front_path not like v_owner::text || '/vendor/%'
     or p_bank_proof_path not like v_owner::text || '/vendor/%'
     or (p_identity_document_type = 'smart_id' and (p_identity_back_path is null or p_identity_back_path not like v_owner::text || '/vendor/%'))
     or (p_identity_document_type = 'drivers_licence' and p_identity_back_path is not null)
     or p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180 then
    raise exception 'invalid_vendor_application';
  end if;

  insert into public.kyc_applications (
    profile_id, application_role, phone, national_id, district, business_name, category,
    identity_document_type, identity_front_path, identity_back_path, bank_proof_path
  ) values (
    v_owner, 'vendor', trim(p_phone), p_national_id, trim(p_district), trim(p_display_name), p_category,
    p_identity_document_type, p_identity_front_path, p_identity_back_path, p_bank_proof_path
  );
  update public.profiles set phone = trim(p_phone) where id = v_owner;
  v_vendor_id := public.onboard_vendor(
    p_display_name, p_district, p_latitude, p_longitude
  );
  update public.kyc_applications set vendor_id = v_vendor_id
  where profile_id = v_owner and application_role = 'vendor';
  return v_vendor_id;
end;
$$;

create or replace function public.submit_driver_application(
  p_vehicle_class text,
  p_max_volume_l integer,
  p_district text,
  p_phone text,
  p_national_id text,
  p_identity_document_type text,
  p_identity_front_path text,
  p_identity_back_path text,
  p_bank_proof_path text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_legacy_vehicle public.vehicle_class;
begin
  if v_owner is null then raise exception 'authentication_required'; end if;
  if exists (select 1 from public.kyc_applications where profile_id = v_owner and application_role = 'driver')
     or exists (select 1 from public.driver_profiles where profile_id = v_owner) then
    raise exception 'driver_profile_exists';
  end if;
  if p_vehicle_class not in ('bicycle', 'motorbike', 'car', 'bakkie', 'truck')
     or p_max_volume_l is null or p_max_volume_l not between 1 and 100000
     or p_district is null or length(trim(p_district)) not between 2 and 120
     or p_phone is null or length(trim(p_phone)) not between 10 and 25
     or not private.is_valid_sa_id(p_national_id)
     or p_identity_document_type not in ('smart_id', 'drivers_licence')
     or p_identity_front_path not like v_owner::text || '/driver/%'
     or p_bank_proof_path not like v_owner::text || '/driver/%'
     or (p_identity_document_type = 'smart_id' and (p_identity_back_path is null or p_identity_back_path not like v_owner::text || '/driver/%'))
     or (p_identity_document_type = 'drivers_licence' and p_identity_back_path is not null) then
    raise exception 'invalid_driver_application';
  end if;

  v_legacy_vehicle := case p_vehicle_class
    when 'bicycle' then 'class_1'::public.vehicle_class
    when 'motorbike' then 'class_2'::public.vehicle_class
    when 'car' then 'class_3'::public.vehicle_class
    when 'bakkie' then 'class_4'::public.vehicle_class
    else 'class_5'::public.vehicle_class end;
  insert into public.kyc_applications (
    profile_id, application_role, phone, national_id, district, vehicle_class,
    identity_document_type, identity_front_path, identity_back_path, bank_proof_path
  ) values (
    v_owner, 'driver', trim(p_phone), p_national_id, trim(p_district), p_vehicle_class,
    p_identity_document_type, p_identity_front_path, p_identity_back_path, p_bank_proof_path
  );
  update public.profiles set phone = trim(p_phone) where id = v_owner;
  perform public.onboard_driver(v_legacy_vehicle, p_max_volume_l);
  update public.driver_profiles set active_vehicle_class = p_vehicle_class
  where profile_id = v_owner;
  update public.kyc_applications set driver_profile_id = v_owner
  where profile_id = v_owner and application_role = 'driver';
end;
$$;

revoke all on function public.submit_vendor_application(text, text, double precision, double precision, text, text, text, text, text, text, text)
  from public, anon;
revoke all on function public.submit_driver_application(text, integer, text, text, text, text, text, text, text)
  from public, anon;
grant execute on function public.submit_vendor_application(text, text, double precision, double precision, text, text, text, text, text, text, text)
  to authenticated;
grant execute on function public.submit_driver_application(text, integer, text, text, text, text, text, text, text)
  to authenticated;

create or replace function private.require_approved_vendor_kyc()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active'
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and not exists (
       select 1 from public.kyc_applications application
       where application.vendor_id = new.id
         and application.application_role = 'vendor'
         and application.status = 'approved'
     ) then
    raise exception 'kyc_review_required';
  end if;
  return new;
end;
$$;
create trigger vendors_require_approved_kyc
before insert or update of status on public.vendors
for each row execute function private.require_approved_vendor_kyc();

create or replace function private.require_approved_driver_kyc()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_verified
     and (tg_op = 'INSERT' or old.is_verified is distinct from new.is_verified)
     and not exists (
       select 1 from public.kyc_applications application
       where application.profile_id = new.profile_id
         and application.application_role = 'driver'
         and application.status = 'approved'
     ) then
    raise exception 'kyc_review_required';
  end if;
  return new;
end;
$$;
create trigger driver_profiles_require_approved_kyc
before insert or update of is_verified on public.driver_profiles
for each row execute function private.require_approved_driver_kyc();

do $$
declare
  v_admin_email text := nullif(trim(current_setting('app.settings.master_admin_email', true)), '');
begin
  if v_admin_email is not null then
    update auth.users
    set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'master_admin')
    where lower(email) = lower(v_admin_email);
  end if;
end;
$$;
