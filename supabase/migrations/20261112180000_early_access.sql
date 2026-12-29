create table public.early_access_signups (
  request_id uuid primary key,
  full_name text not null check (length(full_name) between 2 and 120),
  email text not null check (length(email) between 3 and 254),
  phone text not null check (length(phone) between 10 and 25),
  role text not null check (role in ('customer', 'vendor', 'driver')),
  district text not null check (length(district) between 2 and 120),
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.early_access_signups enable row level security;
revoke all on public.early_access_signups from public, anon, authenticated;

create function public.save_early_access_signup(
  p_request_id uuid,
  p_full_name text,
  p_email text,
  p_phone text,
  p_role text,
  p_district text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_saved uuid;
begin
  insert into public.early_access_signups
    (request_id, full_name, email, phone, role, district)
  values
    (p_request_id, p_full_name, p_email, p_phone, p_role, p_district)
  on conflict (request_id) do update
    set request_id = excluded.request_id
    where (early_access_signups.full_name, early_access_signups.email,
           early_access_signups.phone, early_access_signups.role, early_access_signups.district)
        = (excluded.full_name, excluded.email, excluded.phone, excluded.role, excluded.district)
  returning request_id into v_saved;

  return v_saved is not null;
end;
$$;

revoke all on function public.save_early_access_signup(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.save_early_access_signup(uuid, text, text, text, text, text)
  to service_role;
