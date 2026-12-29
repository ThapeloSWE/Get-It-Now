revoke update on public.system_config from public, anon, authenticated;
grant update (platform_mode) on public.system_config to authenticated;

create policy "Master admins with MFA can update platform mode"
  on public.system_config
  for update
  to authenticated
  using (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
  )
  with check (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
  );

create function public.admin_early_access_lead_counts()
returns table (kind text, label text, count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select 'role'::text, leads.role, count(*)
  from public.early_access_leads as leads
  where (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
  group by leads.role
  union all
  select 'district'::text, leads.district, count(*)
  from public.early_access_leads as leads
  where (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2'
  group by leads.district;
$$;

revoke all on function public.admin_early_access_lead_counts() from public, anon, authenticated;
grant execute on function public.admin_early_access_lead_counts() to authenticated;
