-- Additive regional governance and grouped-order metadata.

alter table public.orders
  add column if not exists is_group_order boolean not null default false,
  add column if not exists group_name text,
  add column if not exists group_owner_id uuid references public.profiles(id);

alter table public.order_vendors
  add column if not exists fulfillment_status text not null default 'pending',
  add column if not exists cancellation_reason text,
  add column if not exists refunded_minor bigint not null default 0 check (refunded_minor >= 0);

create table if not exists public.group_order_participants (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  participant_profile_id uuid references public.profiles(id),
  display_name text not null,
  line_items jsonb not null default '[]'::jsonb,
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  is_owner boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.regional_manager_assignments (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id),
  role text not null check (role in ('regional_manager','chief_regional_manager')),
  region_code text not null,
  region_name text not null,
  commencement_date date not null,
  termination_date date,
  agreement_reference text,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (termination_date is null or termination_date >= commencement_date)
);

create table if not exists public.regional_profit_statements (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.regional_manager_assignments(id),
  period_start date not null,
  period_end date not null,
  revenue_attributable_minor bigint not null default 0 check (revenue_attributable_minor >= 0),
  approved_operating_expenses_minor bigint not null default 0 check (approved_operating_expenses_minor >= 0),
  double_deduction_adjustment_minor bigint not null default 0 check (double_deduction_adjustment_minor >= 0),
  distributable_profit_minor bigint not null default 0,
  profit_share_percent numeric(5,2) not null default 15 check (profit_share_percent between 0 and 100),
  compensation_minor bigint not null default 0 check (compensation_minor >= 0),
  status text not null default 'draft' check (status in ('draft','review','approved','paid','void')),
  calculation_snapshot jsonb not null default '{}'::jsonb,
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end >= period_start)
);

create table if not exists public.regional_governance_audit (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid references public.regional_manager_assignments(id),
  statement_id uuid references public.regional_profit_statements(id),
  actor_id uuid references public.profiles(id),
  action text not null,
  reason text,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

create index if not exists regional_assignments_profile_idx
  on public.regional_manager_assignments(profile_id,is_active,commencement_date);
create index if not exists regional_statements_assignment_idx
  on public.regional_profit_statements(assignment_id,period_start,period_end);
create index if not exists group_order_participants_order_idx
  on public.group_order_participants(order_id);

alter table public.group_order_participants enable row level security;
alter table public.regional_manager_assignments enable row level security;
alter table public.regional_profit_statements enable row level security;
alter table public.regional_governance_audit enable row level security;

drop policy if exists group_order_participants_owner on public.group_order_participants;
create policy group_order_participants_owner on public.group_order_participants
  for select to authenticated
  using (
    participant_profile_id = (select auth.uid())
    or exists (
      select 1 from public.orders o
      where o.id = order_id and o.customer_id = (select auth.uid())
    )
  );

drop policy if exists regional_assignments_master_read on public.regional_manager_assignments;
create policy regional_assignments_master_read on public.regional_manager_assignments
  for select to authenticated
  using (
    (auth.jwt()->'app_metadata'->>'role')='master_admin'
    or profile_id=(select auth.uid())
  );

drop policy if exists regional_statements_master_read on public.regional_profit_statements;
create policy regional_statements_master_read on public.regional_profit_statements
  for select to authenticated
  using (
    (auth.jwt()->'app_metadata'->>'role')='master_admin'
    or exists (
      select 1 from public.regional_manager_assignments a
      where a.id=assignment_id and a.profile_id=(select auth.uid())
    )
  );

drop policy if exists regional_audit_master_read on public.regional_governance_audit;
create policy regional_audit_master_read on public.regional_governance_audit
  for select to authenticated
  using ((auth.jwt()->'app_metadata'->>'role')='master_admin');

create or replace function public.calculate_regional_statement(
  p_assignment_id uuid,
  p_period_start date,
  p_period_end date,
  p_revenue_minor bigint,
  p_approved_expenses_minor bigint,
  p_double_deduction_adjustment_minor bigint default 0,
  p_profit_share_percent numeric default 15
) returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_distributable bigint;
  v_compensation bigint;
begin
  if (auth.jwt()->'app_metadata'->>'role') is distinct from 'master_admin' then
    raise exception 'master_admin_required';
  end if;
  if p_period_end < p_period_start
    or p_revenue_minor < 0
    or p_approved_expenses_minor < 0
    or p_double_deduction_adjustment_minor < 0
    or p_profit_share_percent < 0
    or p_profit_share_percent > 100
  then
    raise exception 'invalid_regional_statement';
  end if;

  v_distributable := greatest(
    p_revenue_minor - p_approved_expenses_minor - p_double_deduction_adjustment_minor,
    0
  );
  v_compensation := round(v_distributable * p_profit_share_percent / 100.0)::bigint;

  insert into public.regional_profit_statements (
    assignment_id,period_start,period_end,revenue_attributable_minor,
    approved_operating_expenses_minor,double_deduction_adjustment_minor,
    distributable_profit_minor,profit_share_percent,compensation_minor,
    calculation_snapshot,created_at,updated_at
  ) values (
    p_assignment_id,p_period_start,p_period_end,p_revenue_minor,
    p_approved_expenses_minor,p_double_deduction_adjustment_minor,
    v_distributable,p_profit_share_percent,v_compensation,
    jsonb_build_object(
      'formula','distributable_profit = region_revenue - approved_operating_expenses - double_deduction_adjustment',
      'eligible_expenses','configured_by_signed_agreement',
      'calculated_at',now()
    )
  );

  return jsonb_build_object(
    'revenue_attributable_minor',p_revenue_minor,
    'approved_operating_expenses_minor',p_approved_expenses_minor,
    'double_deduction_adjustment_minor',p_double_deduction_adjustment_minor,
    'distributable_profit_minor',v_distributable,
    'profit_share_percent',p_profit_share_percent,
    'compensation_minor',v_compensation
  );
end;
$$;

revoke all on function public.calculate_regional_statement(uuid,date,date,bigint,bigint,bigint,numeric) from public, anon;
grant execute on function public.calculate_regional_statement(uuid,date,date,bigint,bigint,bigint,numeric) to authenticated;
