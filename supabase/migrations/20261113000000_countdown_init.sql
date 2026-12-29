create table public.system_config (
  id boolean primary key default true check (id),
  platform_mode text not null default 'PRODUCTION_LIVE'
    check (platform_mode in ('PRODUCTION_LIVE', 'MAINTENANCE_LOCK'))
);

insert into public.system_config (id) values (true);

alter table public.system_config enable row level security;
revoke all on public.system_config from public, anon, authenticated;
grant select on public.system_config to anon, authenticated;
create policy "Public can read platform mode" on public.system_config
  for select to anon, authenticated using (true);

create table public.early_access_leads (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  email text not null check (length(trim(email)) between 3 and 254),
  whatsapp_number text not null check (length(trim(whatsapp_number)) between 10 and 25),
  role text not null check (role in ('Buyer', 'Vendor', 'Driver')),
  district text not null check (length(trim(district)) between 2 and 120),
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

insert into public.early_access_leads
  (id, full_name, email, whatsapp_number, role, district, consented_at, created_at)
select request_id, full_name, email, phone,
  case role when 'customer' then 'Buyer' when 'vendor' then 'Vendor' else 'Driver' end,
  district, consented_at, created_at
from public.early_access_signups;

alter table public.early_access_leads enable row level security;
revoke all on public.early_access_leads from public, anon, authenticated;
grant insert (full_name, email, whatsapp_number, role, district) on public.early_access_leads to anon, authenticated;
grant select on public.early_access_leads to authenticated;
create policy "Public can register interest" on public.early_access_leads
  for insert to anon, authenticated with check (true);
create policy "Verified master admins can read leads" on public.early_access_leads
  for select to authenticated using (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
  );

create function public.save_countdown_lead(
  p_request_id uuid, p_full_name text, p_email text,
  p_phone text, p_role text, p_district text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_created uuid;
begin
  v_role := case p_role
    when 'customer' then 'Buyer'
    when 'vendor' then 'Vendor'
    when 'driver' then 'Driver'
    else p_role
  end;
  insert into public.early_access_leads (id, full_name, email, whatsapp_number, role, district)
  values (p_request_id, p_full_name, p_email, p_phone, v_role, p_district)
  on conflict (id) do nothing returning id into v_created;

  if v_created is not null then return 'created'; end if;
  if exists (
    select 1 from public.early_access_leads
    where id = p_request_id and full_name = p_full_name and email = p_email
      and whatsapp_number = p_phone and role = v_role and district = p_district
  ) then return 'replayed'; end if;
  return 'conflict';
end;
$$;

revoke all on function public.save_countdown_lead(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.save_countdown_lead(uuid, text, text, text, text, text) to service_role;

-- Keep the existing static-site Edge Function writing to the same lead table.
create or replace function public.save_early_access_signup(
  p_request_id uuid, p_full_name text, p_email text,
  p_phone text, p_role text, p_district text
)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select public.save_countdown_lead(p_request_id, p_full_name, p_email, p_phone, p_role, p_district) <> 'conflict';
$$;
