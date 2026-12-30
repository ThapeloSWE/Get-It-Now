do $$ begin
  create type public.coupon_code_mode as enum ('shared_code','unique_batch','auto_apply');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.coupon_funding_class as enum ('platform_promo','vendor_funded','goodwill_credit','paid_prepaid_voucher');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.coupon_discount_type as enum ('fixed_rand','percent','free_delivery');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.coupon_status as enum ('draft','active','paused','archived');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.coupon_kyc_tier as enum ('tier_0_none','tier_1_phone_otp','tier_2_identity_lite','tier_3_sa_id_verified','tier_4_merchant_b2b');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.coupon_redemption_state as enum ('reserved','redeemed','expired','reversed','partially_reversed');
exception when duplicate_object then null; end $$;

create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text,
  code_mode public.coupon_code_mode not null default 'shared_code',
  funding_class public.coupon_funding_class not null,
  vendor_id uuid references public.vendors(id) on delete restrict,
  discount_type public.coupon_discount_type not null,
  discount_value_minor bigint not null default 0 check (discount_value_minor >= 0),
  discount_percent_bps integer not null default 0 check (discount_percent_bps between 0 and 10000),
  max_discount_minor bigint not null default 0 check (max_discount_minor >= 0),
  status public.coupon_status not null default 'draft',
  disclosure text not null default '',
  min_item_subtotal_minor bigint not null default 0 check (min_item_subtotal_minor >= 0),
  max_item_subtotal_minor bigint,
  allowed_rails text[] not null default '{}'::text[],
  allowed_vehicle_classes text[] not null default '{}'::text[],
  allowed_store_ids uuid[] not null default '{}'::uuid[],
  excluded_store_ids uuid[] not null default '{}'::uuid[],
  included_category_slugs text[] not null default '{}'::text[],
  excluded_category_slugs text[] not null default '{}'::text[],
  kyc_tier public.coupon_kyc_tier not null default 'tier_0_none',
  lifetime_limit integer not null default 1 check (lifetime_limit >= 0),
  daily_limit integer not null default 0 check (daily_limit >= 0),
  weekly_limit integer not null default 0 check (weekly_limit >= 0),
  monthly_limit integer not null default 0 check (monthly_limit >= 0),
  rolling_30d_limit integer not null default 0 check (rolling_30d_limit >= 0),
  cooldown_minutes integer not null default 0 check (cooldown_minutes >= 0),
  total_redemption_limit integer,
  reserved_budget_minor bigint not null default 0 check (reserved_budget_minor >= 0),
  redeemed_budget_minor bigint not null default 0 check (redeemed_budget_minor >= 0),
  budget_minor bigint,
  valid_from timestamptz,
  valid_until timestamptz,
  allowed_weekdays integer[] not null default array[0,1,2,3,4,5,6],
  allowed_start_sast time,
  allowed_end_sast time,
  stacking_mode text not null default 'exclusive'
    check (stacking_mode in ('exclusive','stack_with_paid_voucher','stack_group_id')),
  stack_group_id text,
  first_redeemed_at timestamptz,
  version integer not null default 1,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_until is null or valid_from is null or valid_until > valid_from),
  check (code_mode <> 'shared_code' or code is not null),
  check (funding_class <> 'vendor_funded' or vendor_id is not null),
  check (budget_minor is null or budget_minor >= reserved_budget_minor + redeemed_budget_minor),
  check (discount_type <> 'fixed_rand' or discount_value_minor > 0),
  check (discount_type <> 'percent' or discount_percent_bps > 0)
);
create unique index if not exists coupons_shared_code_uidx
  on public.coupons(upper(code)) where code_mode='shared_code' and code is not null;

create table if not exists public.coupon_unique_codes (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.coupons(id) on delete cascade,
  code text not null,
  is_claimed boolean not null default false,
  claimed_by uuid,
  claimed_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique(campaign_id,code)
);

create table if not exists public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null references public.coupons(id) on delete restrict,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  order_id uuid references public.orders(id) on delete set null,
  payment_reference text,
  idempotency_key text not null,
  state public.coupon_redemption_state not null default 'reserved',
  held_discount_minor bigint not null default 0 check (held_discount_minor >= 0),
  final_discount_minor bigint not null default 0 check (final_discount_minor >= 0),
  rule_snapshot jsonb not null default '{}'::jsonb,
  kyc_tier public.coupon_kyc_tier not null,
  reservation_expires_at timestamptz not null,
  reversed_reason text,
  created_at timestamptz not null default now(),
  finalized_at timestamptz,
  unique(coupon_id,customer_id,idempotency_key)
);
create index if not exists coupon_redemptions_coupon_customer_idx
  on public.coupon_redemptions(coupon_id,customer_id,state,created_at desc);
create index if not exists coupon_redemptions_order_idx on public.coupon_redemptions(order_id);

create table if not exists public.coupon_identity_registry (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  identity_type text not null check (identity_type in ('phone','payment_token','device')),
  identity_hash text not null,
  purpose text not null,
  retain_until timestamptz,
  created_at timestamptz not null default now(),
  unique(identity_type,identity_hash)
);

create table if not exists public.coupon_voucher_balances (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  coupon_id uuid not null references public.coupons(id) on delete restrict,
  balance_minor bigint not null default 0 check (balance_minor >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique(customer_id,coupon_id)
);

create table if not exists public.coupon_voucher_transactions (
  id uuid primary key default gen_random_uuid(),
  balance_id uuid not null references public.coupon_voucher_balances(id) on delete restrict,
  order_id uuid references public.orders(id) on delete set null,
  transaction_type text not null check (transaction_type in ('issue','reserve','redeem','reverse','expire')),
  amount_minor bigint not null check (amount_minor >= 0),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique(balance_id,idempotency_key)
);

create table if not exists public.coupon_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  action text not null,
  coupon_id uuid references public.coupons(id) on delete set null,
  target_type text not null,
  target_id text,
  reason text,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

insert into public.feature_flags(
  flag_key,enabled,scope,scope_targets,rollout_percent,description,is_kill_switch
) values (
  'promo_freeze',false,'global','{}',100,'Emergency freeze for new promotional coupon reservations',true
) on conflict(flag_key,scope) do nothing;

alter table public.order_financials
  add column if not exists coupon_discount_minor bigint not null default 0;
alter table public.order_financials
  add column if not exists gateway_fee_minor bigint not null default 0;

do $$
declare r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid='public.order_financials'::regclass
      and contype='c'
      and pg_get_constraintdef(oid) ilike '%total_paid_minor%'
  loop
    execute format('alter table public.order_financials drop constraint %I',r.conname);
  end loop;
end $$;

alter table public.order_financials
  add constraint order_financials_coupon_total_check
  check (total_paid_minor =
    items_total_minor + delivery_fee_minor + tips_minor - coupon_discount_minor + gateway_fee_minor);

alter table public.coupon_redemptions enable row level security;
alter table public.coupon_identity_registry enable row level security;
alter table public.coupon_voucher_balances enable row level security;
alter table public.coupon_voucher_transactions enable row level security;
alter table public.coupon_audit_log enable row level security;
alter table public.coupons enable row level security;
alter table public.coupon_unique_codes enable row level security;

revoke all on public.coupons, public.coupon_unique_codes, public.coupon_redemptions,
  public.coupon_identity_registry, public.coupon_voucher_balances,
  public.coupon_voucher_transactions, public.coupon_audit_log
  from public, anon, authenticated;

grant select on public.coupons to anon, authenticated;
grant select on public.coupon_redemptions to authenticated;
grant select on public.coupon_voucher_balances to authenticated;
grant select on public.coupon_voucher_transactions to authenticated;
grant select,insert,update,delete on public.coupons to authenticated;
grant select,insert,update,delete on public.coupon_unique_codes to authenticated;
grant select on public.coupon_redemptions to authenticated;
grant select on public.coupon_voucher_balances to authenticated;
grant select on public.coupon_voucher_transactions to authenticated;
grant select on public.coupon_audit_log to authenticated;
grant insert on public.coupon_audit_log to authenticated;
grant select on public.coupon_identity_registry to authenticated;
grant select,update on public.feature_flags to authenticated;

drop policy if exists coupons_public_active_read on public.coupons;
create policy coupons_public_active_read on public.coupons
  for select to anon, authenticated
  using (status='active' and (valid_from is null or valid_from <= now()) and (valid_until is null or valid_until > now()));

drop policy if exists coupon_redemptions_customer_read on public.coupon_redemptions;
create policy coupon_redemptions_customer_read on public.coupon_redemptions
  for select to authenticated using (customer_id=(select auth.uid()));

drop policy if exists coupon_vouchers_customer_read on public.coupon_voucher_balances;
create policy coupon_vouchers_customer_read on public.coupon_voucher_balances
  for select to authenticated using (customer_id=(select auth.uid()));

drop policy if exists coupon_voucher_transactions_customer_read on public.coupon_voucher_transactions;
create policy coupon_voucher_transactions_customer_read on public.coupon_voucher_transactions
  for select to authenticated using (exists (
    select 1 from public.coupon_voucher_balances b
    where b.id=balance_id and b.customer_id=(select auth.uid())
  ));

drop policy if exists coupons_master_admin_all on public.coupons;
create policy coupons_master_admin_all on public.coupons for all to authenticated
  using ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2')
  with check ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2');

drop policy if exists coupon_unique_codes_master_admin_all on public.coupon_unique_codes;
create policy coupon_unique_codes_master_admin_all on public.coupon_unique_codes for all to authenticated
  using ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2')
  with check ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2');

drop policy if exists coupon_redemptions_master_admin_read on public.coupon_redemptions;
create policy coupon_redemptions_master_admin_read on public.coupon_redemptions for select to authenticated
  using ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2');

drop policy if exists coupon_audit_master_admin_read on public.coupon_audit_log;
create policy coupon_audit_master_admin_read on public.coupon_audit_log for select to authenticated
  using ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2');

drop policy if exists coupon_identity_master_admin_read on public.coupon_identity_registry;
create policy coupon_identity_master_admin_read on public.coupon_identity_registry for select to authenticated
  using ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2');

drop policy if exists coupon_audit_master_admin_insert on public.coupon_audit_log;
create policy coupon_audit_master_admin_insert on public.coupon_audit_log for insert to authenticated
  with check ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2');

drop policy if exists feature_flags_master_admin_all on public.feature_flags;
create policy feature_flags_master_admin_all on public.feature_flags for all to authenticated
  using ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2')
  with check ((auth.jwt()->'app_metadata'->>'role')='master_admin' and (auth.jwt()->>'aal')='aal2');

create or replace function public.preview_coupon(
  p_customer_id uuid,
  p_coupon_code text,
  p_items_subtotal_minor bigint,
  p_delivery_minor bigint,
  p_rail text,
  p_vehicle_class text
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_coupon public.coupons%rowtype;
  v_discount bigint:=0;
  v_weekday integer:=extract(dow from timezone('Africa/Johannesburg',now()));
  v_sast_time time:= (timezone('Africa/Johannesburg',now()))::time;
  v_freeze boolean:=false;
begin
  if auth.uid() is distinct from p_customer_id then
    raise exception 'coupon_permission_denied';
  end if;
  select exists(select 1 from public.feature_flags
    where flag_key='promo_freeze' and scope='global' and enabled=true) into v_freeze;
  if v_freeze then raise exception 'global_promo_freeze'; end if;
  select c.* into v_coupon
  from public.coupons c
  left join public.coupon_unique_codes u on u.campaign_id=c.id
  where c.status='active'
    and (
      (c.code_mode='shared_code' and upper(c.code)=upper(trim(p_coupon_code)))
      or (c.code_mode='unique_batch' and upper(u.code)=upper(trim(p_coupon_code)) and u.claimed_by is null)
      or (c.code_mode='auto_apply' and upper(c.code)=upper(trim(p_coupon_code)))
    );
  if not found then raise exception 'coupon_not_found_or_inactive'; end if;

  if v_coupon.valid_from is not null and now()<v_coupon.valid_from then raise exception 'coupon_not_started'; end if;
  if v_coupon.valid_until is not null and now()>=v_coupon.valid_until then raise exception 'coupon_expired'; end if;
  if not (v_weekday=any(v_coupon.allowed_weekdays)) then raise exception 'coupon_not_available_today'; end if;
  if v_coupon.allowed_start_sast is not null and v_sast_time<v_coupon.allowed_start_sast then raise exception 'coupon_outside_time_window'; end if;
  if v_coupon.allowed_end_sast is not null and v_sast_time>=v_coupon.allowed_end_sast then raise exception 'coupon_outside_time_window'; end if;
  if v_coupon.allowed_rails <> '{}'::text[] and not (p_rail=any(v_coupon.allowed_rails)) then raise exception 'coupon_payment_rail_not_allowed'; end if;
  if v_coupon.allowed_vehicle_classes <> '{}'::text[] and not (p_vehicle_class=any(v_coupon.allowed_vehicle_classes)) then raise exception 'coupon_vehicle_not_allowed'; end if;
  if p_items_subtotal_minor<v_coupon.min_item_subtotal_minor then raise exception 'coupon_minimum_not_met'; end if;
  if v_coupon.max_item_subtotal_minor is not null and p_items_subtotal_minor>v_coupon.max_item_subtotal_minor then raise exception 'coupon_maximum_exceeded'; end if;
  if v_coupon.discount_type='fixed_rand' then v_discount:=least(v_coupon.discount_value_minor,p_items_subtotal_minor);
  elsif v_coupon.discount_type='percent' then
    v_discount:=round(p_items_subtotal_minor::numeric*v_coupon.discount_percent_bps/10000)::bigint;
    if v_coupon.max_discount_minor>0 then v_discount:=least(v_discount,v_coupon.max_discount_minor); end if;
  elsif v_coupon.discount_type='free_delivery' then v_discount:=p_delivery_minor;
  end if;
  return jsonb_build_object(
    'coupon_id',v_coupon.id,'code',v_coupon.code,'discount_minor',greatest(v_discount,0),
    'funding_class',v_coupon.funding_class,'disclosure',v_coupon.disclosure,
    'valid_until',v_coupon.valid_until,'version',v_coupon.version
  );
end;
$$;

revoke all on function public.preview_coupon(uuid,text,bigint,bigint,text,text) from public, anon;
grant execute on function public.preview_coupon(uuid,text,bigint,bigint,text,text) to authenticated,service_role;

create or replace function public.reserve_coupon(
  p_customer_id uuid,
  p_order_id uuid,
  p_coupon_code text,
  p_idempotency_key text,
  p_items_subtotal_minor bigint,
  p_delivery_minor bigint,
  p_rail text,
  p_vehicle_class text
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_role text := coalesce(auth.jwt()->>'role','');
  v_coupon public.coupons%rowtype;
  v_hold bigint := 0;
  v_existing public.coupon_redemptions%rowtype;
  v_profile public.profiles%rowtype;
  v_weekday integer := extract(dow from timezone('Africa/Johannesburg', now()));
  v_sast_time time := (timezone('Africa/Johannesburg', now()))::time;
  v_state_count bigint;
  v_budget bigint;
  v_freeze boolean := false;
begin
  if v_role <> 'service_role' and auth.uid() is distinct from p_customer_id then
    raise exception 'coupon_permission_denied';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) < 8 then raise exception 'invalid_coupon_idempotency'; end if;
  if exists (
    select 1 from public.orders o
    where o.id=p_order_id and o.customer_id=p_customer_id
  ) then null;
  else raise exception 'coupon_order_not_found'; end if;

  select exists(
    select 1 from public.feature_flags
    where flag_key='promo_freeze' and scope='global' and enabled=true
  ) into v_freeze;
  if v_freeze then raise exception 'global_promo_freeze'; end if;

  select * into v_profile from public.profiles where id=p_customer_id;
  if not found then raise exception 'coupon_customer_not_found'; end if;

  select c.* into v_coupon
  from public.coupons c
  left join public.coupon_unique_codes u on u.campaign_id=c.id
  where c.status='active'
    and (
      (c.code_mode='shared_code' and upper(c.code)=upper(trim(p_coupon_code)))
      or (c.code_mode='unique_batch' and upper(u.code)=upper(trim(p_coupon_code)) and u.claimed_by is null)
      or (c.code_mode='auto_apply' and upper(c.code)=upper(trim(p_coupon_code)))
    )
  for update;
  if not found then raise exception 'coupon_not_found_or_inactive'; end if;

  if v_coupon.code_mode='unique_batch' then
    update public.coupon_unique_codes
    set is_claimed=true,claimed_by=p_customer_id,claimed_at=now()
    where campaign_id=v_coupon.id and upper(code)=upper(trim(p_coupon_code)) and claimed_by is null;
  end if;

  if v_coupon.valid_from is not null and now() < v_coupon.valid_from then raise exception 'coupon_not_started'; end if;
  if v_coupon.valid_until is not null and now() >= v_coupon.valid_until then raise exception 'coupon_expired'; end if;
  if not (v_weekday = any(v_coupon.allowed_weekdays)) then raise exception 'coupon_not_available_today'; end if;
  if v_coupon.allowed_start_sast is not null and v_sast_time < v_coupon.allowed_start_sast then raise exception 'coupon_outside_time_window'; end if;
  if v_coupon.allowed_end_sast is not null and v_sast_time >= v_coupon.allowed_end_sast then raise exception 'coupon_outside_time_window'; end if;
  if v_coupon.allowed_rails <> '{}'::text[] and not (p_rail = any(v_coupon.allowed_rails)) then raise exception 'coupon_payment_rail_not_allowed'; end if;
  if v_coupon.allowed_vehicle_classes <> '{}'::text[] and not (p_vehicle_class = any(v_coupon.allowed_vehicle_classes)) then raise exception 'coupon_vehicle_not_allowed'; end if;
  if p_items_subtotal_minor < v_coupon.min_item_subtotal_minor then raise exception 'coupon_minimum_not_met'; end if;
  if v_coupon.max_item_subtotal_minor is not null and p_items_subtotal_minor > v_coupon.max_item_subtotal_minor then raise exception 'coupon_maximum_exceeded'; end if;

  select * into v_existing
  from public.coupon_redemptions
  where coupon_id=v_coupon.id and customer_id=p_customer_id and idempotency_key=p_idempotency_key;
  if found then
    return jsonb_build_object('coupon_id',v_coupon.id,'reservation_id',v_existing.id,'held_discount_minor',v_existing.held_discount_minor,
      'state',v_existing.state,'replayed',true);
  end if;

  select count(*) into v_state_count
  from public.coupon_redemptions
  where coupon_id=v_coupon.id and customer_id=p_customer_id
    and state in ('reserved','redeemed');
  if v_state_count >= v_coupon.lifetime_limit then raise exception 'coupon_lifetime_limit'; end if;

  if v_coupon.weekly_limit>0 then
    select count(*) into v_state_count
    from public.coupon_redemptions
    where coupon_id=v_coupon.id and customer_id=p_customer_id
      and state in ('reserved','redeemed')
      and created_at>=date_trunc('week',timezone('Africa/Johannesburg',now()));
    if v_state_count>=v_coupon.weekly_limit then raise exception 'coupon_weekly_limit'; end if;
  end if;

  if v_coupon.monthly_limit>0 then
    select count(*) into v_state_count
    from public.coupon_redemptions
    where coupon_id=v_coupon.id and customer_id=p_customer_id
      and state in ('reserved','redeemed')
      and created_at>=date_trunc('month',timezone('Africa/Johannesburg',now()));
    if v_state_count>=v_coupon.monthly_limit then raise exception 'coupon_monthly_limit'; end if;
  end if;

  if v_coupon.daily_limit > 0 then
    select count(*) into v_state_count from public.coupon_redemptions
    where coupon_id=v_coupon.id and customer_id=p_customer_id and state in ('reserved','redeemed')
      and created_at >= timezone('Africa/Johannesburg', now())::date::timestamptz;
    if v_state_count >= v_coupon.daily_limit then raise exception 'coupon_daily_limit'; end if;
  end if;

  if v_coupon.rolling_30d_limit > 0 then
    select count(*) into v_state_count from public.coupon_redemptions
    where coupon_id=v_coupon.id and customer_id=p_customer_id and state in ('reserved','redeemed')
      and created_at >= now()-interval '30 days';
    if v_state_count >= v_coupon.rolling_30d_limit then raise exception 'coupon_rolling_limit'; end if;
  end if;

  if v_coupon.cooldown_minutes > 0 then
    select count(*) into v_state_count from public.coupon_redemptions
    where coupon_id=v_coupon.id and customer_id=p_customer_id and state in ('reserved','redeemed')
      and created_at >= now()-make_interval(mins=>v_coupon.cooldown_minutes);
    if v_state_count > 0 then raise exception 'coupon_cooldown_active'; end if;
  end if;

  if v_coupon.discount_type='fixed_rand' then
    v_hold := least(v_coupon.discount_value_minor,p_items_subtotal_minor);
  elsif v_coupon.discount_type='percent' then
    v_hold := round(p_items_subtotal_minor::numeric*v_coupon.discount_percent_bps/10000)::bigint;
    if v_coupon.max_discount_minor>0 then v_hold:=least(v_hold,v_coupon.max_discount_minor); end if;
  elsif v_coupon.discount_type='free_delivery' then
    v_hold:=p_delivery_minor;
  end if;

  v_hold := greatest(v_hold,0);
  if v_coupon.budget_minor is not null then
    if v_coupon.reserved_budget_minor+v_coupon.redeemed_budget_minor+v_hold > v_coupon.budget_minor then
      raise exception 'coupon_budget_exceeded';
    end if;
  end if;
  if v_coupon.total_redemption_limit is not null then
    select count(*) into v_state_count from public.coupon_redemptions
      where coupon_id=v_coupon.id and state in ('reserved','redeemed');
    if v_state_count >= v_coupon.total_redemption_limit then raise exception 'coupon_campaign_limit'; end if;
  end if;

  insert into public.coupon_redemptions(
    coupon_id,customer_id,order_id,idempotency_key,state,held_discount_minor,rule_snapshot,
    kyc_tier,reservation_expires_at
  ) values (
    v_coupon.id,p_customer_id,p_order_id,p_idempotency_key,'reserved',v_hold,
    jsonb_build_object('version',v_coupon.version,'funding_class',v_coupon.funding_class,
      'discount_type',v_coupon.discount_type,'discount_value_minor',v_coupon.discount_value_minor,
      'discount_percent_bps',v_coupon.discount_percent_bps,'max_discount_minor',v_coupon.max_discount_minor,
      'disclosure',v_coupon.disclosure),
    v_coupon.kyc_tier,now()+interval '15 minutes'
  ) returning * into v_existing;

  update public.coupons
  set reserved_budget_minor=reserved_budget_minor+v_hold, updated_at=now()
  where id=v_coupon.id;

  update public.order_financials
  set coupon_discount_minor=v_hold,
      total_paid_minor=greatest(items_total_minor+delivery_fee_minor+tips_minor+gateway_fee_minor-v_hold,0),
      pricing_snapshot=coalesce(pricing_snapshot,'{}'::jsonb)||jsonb_build_object('coupon_id',v_coupon.id,'coupon_discount_minor',v_hold)
  where order_id=p_order_id;

  insert into public.coupon_audit_log(actor_user_id,action,coupon_id,target_type,target_id,new_value)
  values (p_customer_id,'coupon_reserved',v_coupon.id,'order',p_order_id::text,
    jsonb_build_object('held_discount_minor',v_hold,'reservation_id',v_existing.id));

  return jsonb_build_object('coupon_id',v_coupon.id,'reservation_id',v_existing.id,
    'held_discount_minor',v_hold,'discount_minor',v_hold,'state','reserved','replayed',false);
end;
$$;

create or replace function public.finalize_coupon_redemption(p_order_id uuid,p_reference text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_redemption public.coupon_redemptions%rowtype;
begin
  select * into v_redemption
  from public.coupon_redemptions
  where order_id=p_order_id and state='reserved'
  for update;
  if not found then return jsonb_build_object('ok',true,'replayed',true); end if;

  update public.coupon_redemptions
  set state='redeemed',payment_reference=p_reference,final_discount_minor=held_discount_minor,finalized_at=now()
  where id=v_redemption.id;

  update public.coupons
  set reserved_budget_minor=greatest(reserved_budget_minor-v_redemption.held_discount_minor,0),
      redeemed_budget_minor=redeemed_budget_minor+v_redemption.held_discount_minor,
      first_redeemed_at=coalesce(first_redeemed_at,now()),
      updated_at=now()
  where id=v_redemption.coupon_id;

  insert into public.coupon_audit_log(action,coupon_id,target_type,target_id,new_value)
  values ('coupon_redeemed',v_redemption.coupon_id,'payment',p_reference,
    jsonb_build_object('order_id',p_order_id,'final_discount_minor',v_redemption.held_discount_minor));
  return jsonb_build_object('ok',true,'coupon_id',v_redemption.coupon_id,
    'final_discount_minor',v_redemption.held_discount_minor);
end;
$$;

create or replace function public.reverse_coupon_redemption(p_order_id uuid,p_reason text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_redemption public.coupon_redemptions%rowtype;
begin
  select * into v_redemption
  from public.coupon_redemptions
  where order_id=p_order_id and state in ('reserved','redeemed','partially_reversed')
  for update;
  if not found then return jsonb_build_object('ok',true,'replayed',true); end if;

  update public.coupon_redemptions
  set state='reversed',reversed_reason=p_reason,finalized_at=now()
  where id=v_redemption.id;

  update public.coupons
  set reserved_budget_minor=greatest(reserved_budget_minor-v_redemption.held_discount_minor,0),
      redeemed_budget_minor=greatest(redeemed_budget_minor-v_redemption.final_discount_minor,0),
      updated_at=now()
  where id=v_redemption.coupon_id;

  update public.order_financials
  set coupon_discount_minor=0,
      total_paid_minor=greatest(items_total_minor+delivery_fee_minor+tips_minor+gateway_fee_minor,0),
      pricing_snapshot=coalesce(pricing_snapshot,'{}'::jsonb)-'coupon_id'-'coupon_discount_minor'
  where order_id=p_order_id;

  insert into public.coupon_audit_log(action,coupon_id,target_type,target_id,reason,new_value)
  values ('coupon_reversed',v_redemption.coupon_id,'order',p_order_id::text,p_reason,
    jsonb_build_object('order_id',p_order_id));
  return jsonb_build_object('ok',true,'coupon_id',v_redemption.coupon_id);
end;
$$;

revoke all on function public.reserve_coupon(uuid,uuid,text,text,bigint,bigint,text,text) from public, anon;
grant execute on function public.reserve_coupon(uuid,uuid,text,text,bigint,bigint,text,text) to authenticated,service_role;
revoke all on function public.finalize_coupon_redemption(uuid,text) from public, anon, authenticated;
grant execute on function public.finalize_coupon_redemption(uuid,text) to service_role;
revoke all on function public.reverse_coupon_redemption(uuid,text) from public, anon, authenticated;
grant execute on function public.reverse_coupon_redemption(uuid,text) to service_role;

create or replace function public.admin_upsert_coupon(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_coupon public.coupons%rowtype;
  v_id uuid;
  v_paid_from timestamptz;
  v_paid_until timestamptz;
begin
  if (auth.jwt()->'app_metadata'->>'role') is distinct from 'master_admin'
     or (auth.jwt()->>'aal') is distinct from 'aal2' then
    raise exception 'master_admin_required';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'invalid_coupon_payload'; end if;

  v_id := nullif(p_payload->>'id','')::uuid;
  v_paid_from := nullif(p_payload->>'valid_from','')::timestamptz;
  v_paid_until := nullif(p_payload->>'valid_until','')::timestamptz;
  if p_payload->>'funding_class'='paid_prepaid_voucher'
     and (v_paid_from is null or v_paid_until is null or v_paid_until < v_paid_from+interval '3 years')
  then raise exception 'paid_voucher_minimum_three_year_validity'; end if;

  if v_id is not null then
    select * into v_coupon from public.coupons where id=v_id for update;
    if not found then raise exception 'coupon_not_found'; end if;
    if exists (select 1 from public.coupon_redemptions where coupon_id=v_id and state in ('reserved','redeemed','partially_reversed')) then
      if v_coupon.funding_class::text <> p_payload->>'funding_class'
         or v_coupon.discount_type::text <> p_payload->>'discount_type'
         or v_coupon.discount_value_minor <> coalesce((p_payload->>'discount_value_minor')::bigint,v_coupon.discount_value_minor)
         or v_coupon.valid_until is distinct from v_paid_until
      then raise exception 'coupon_material_terms_locked_create_new_version'; end if;
    end if;
  end if;

  insert into public.coupons(
    id,code,code_mode,funding_class,vendor_id,discount_type,discount_value_minor,
    discount_percent_bps,max_discount_minor,status,disclosure,min_item_subtotal_minor,
    max_item_subtotal_minor,allowed_rails,allowed_vehicle_classes,allowed_store_ids,
    excluded_store_ids,included_category_slugs,excluded_category_slugs,kyc_tier,
    lifetime_limit,daily_limit,weekly_limit,monthly_limit,rolling_30d_limit,cooldown_minutes,
    total_redemption_limit,budget_minor,valid_from,valid_until,allowed_weekdays,
    allowed_start_sast,allowed_end_sast,stacking_mode,stack_group_id,created_by
  ) values (
    coalesce(v_id,gen_random_uuid()),
    nullif(p_payload->>'code',''),
    coalesce(nullif(p_payload->>'code_mode',''),'shared_code')::public.coupon_code_mode,
    (p_payload->>'funding_class')::public.coupon_funding_class,
    nullif(p_payload->>'vendor_id','')::uuid,
    (p_payload->>'discount_type')::public.coupon_discount_type,
    coalesce((p_payload->>'discount_value_minor')::bigint,0),
    coalesce((p_payload->>'discount_percent_bps')::integer,0),
    coalesce((p_payload->>'max_discount_minor')::bigint,0),
    coalesce(nullif(p_payload->>'status',''),'draft')::public.coupon_status,
    coalesce(p_payload->>'disclosure',''),
    coalesce((p_payload->>'min_item_subtotal_minor')::bigint,0),
    nullif(p_payload->>'max_item_subtotal_minor','')::bigint,
    coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_payload->'allowed_rails','[]')) value), '{}'::text[]),
    coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_payload->'allowed_vehicle_classes','[]')) value), '{}'::text[]),
    coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'allowed_store_ids','[]')) value), '{}'::uuid[]),
    coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'excluded_store_ids','[]')) value), '{}'::uuid[]),
    coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_payload->'included_category_slugs','[]')) value), '{}'::text[]),
    coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_payload->'excluded_category_slugs','[]')) value), '{}'::text[]),
    coalesce(nullif(p_payload->>'kyc_tier',''),'tier_0_none')::public.coupon_kyc_tier,
    coalesce((p_payload->>'lifetime_limit')::integer,1),
    coalesce((p_payload->>'daily_limit')::integer,0),
    coalesce((p_payload->>'weekly_limit')::integer,0),
    coalesce((p_payload->>'monthly_limit')::integer,0),
    coalesce((p_payload->>'rolling_30d_limit')::integer,0),
    coalesce((p_payload->>'cooldown_minutes')::integer,0),
    nullif(p_payload->>'total_redemption_limit','')::integer,
    nullif(p_payload->>'budget_minor','')::bigint,
    v_paid_from,
    v_paid_until,
    coalesce((select array_agg(value::integer) from jsonb_array_elements_text(coalesce(p_payload->'allowed_weekdays','[0,1,2,3,4,5,6]')) value),array[0,1,2,3,4,5,6]),
    nullif(p_payload->>'allowed_start_sast','')::time,
    nullif(p_payload->>'allowed_end_sast','')::time,
    coalesce(nullif(p_payload->>'stacking_mode',''),'exclusive'),
    nullif(p_payload->>'stack_group_id',''),
    auth.uid()
  )
  on conflict(id) do update set
    code=excluded.code, code_mode=excluded.code_mode, funding_class=excluded.funding_class,
    vendor_id=excluded.vendor_id, discount_type=excluded.discount_type,
    discount_value_minor=excluded.discount_value_minor,discount_percent_bps=excluded.discount_percent_bps,
    max_discount_minor=excluded.max_discount_minor,status=excluded.status,disclosure=excluded.disclosure,
    min_item_subtotal_minor=excluded.min_item_subtotal_minor,max_item_subtotal_minor=excluded.max_item_subtotal_minor,
    allowed_rails=excluded.allowed_rails,allowed_vehicle_classes=excluded.allowed_vehicle_classes,
    allowed_store_ids=excluded.allowed_store_ids,excluded_store_ids=excluded.excluded_store_ids,
    included_category_slugs=excluded.included_category_slugs,excluded_category_slugs=excluded.excluded_category_slugs,
    kyc_tier=excluded.kyc_tier,lifetime_limit=excluded.lifetime_limit,daily_limit=excluded.daily_limit,
    weekly_limit=excluded.weekly_limit,monthly_limit=excluded.monthly_limit,
    rolling_30d_limit=excluded.rolling_30d_limit,cooldown_minutes=excluded.cooldown_minutes,
    total_redemption_limit=excluded.total_redemption_limit,budget_minor=excluded.budget_minor,
    valid_from=excluded.valid_from,valid_until=excluded.valid_until,allowed_weekdays=excluded.allowed_weekdays,
    allowed_start_sast=excluded.allowed_start_sast,allowed_end_sast=excluded.allowed_end_sast,
    stacking_mode=excluded.stacking_mode,stack_group_id=excluded.stack_group_id,
    updated_at=now()
  returning id into v_id;

  insert into public.coupon_audit_log(actor_user_id,action,coupon_id,target_type,target_id,reason,new_value)
  values (auth.uid(),case when v_coupon.id is null then 'coupon_created' else 'coupon_updated' end,
    v_id,'coupon',v_id::text,p_payload->>'reason',p_payload);

  return jsonb_build_object('id',v_id);
end;
$$;

create or replace function public.expire_coupon_reservations()
returns integer
language plpgsql
security definer
set search_path=''
as $$
declare
  v_count integer:=0;
  v_row public.coupon_redemptions%rowtype;
begin
  for v_row in
    select * from public.coupon_redemptions
    where state='reserved' and reservation_expires_at<=now()
    for update
  loop
    update public.coupon_redemptions set state='expired',finalized_at=now(),reversed_reason='reservation_expired'
      where id=v_row.id;
    update public.coupons
    set reserved_budget_minor=greatest(reserved_budget_minor-v_row.held_discount_minor,0),updated_at=now()
    where id=v_row.coupon_id;
    update public.order_financials
    set coupon_discount_minor=0,
        total_paid_minor=greatest(items_total_minor+delivery_fee_minor+tips_minor+gateway_fee_minor,0),
        pricing_snapshot=coalesce(pricing_snapshot,'{}'::jsonb)-'coupon_id'-'coupon_discount_minor'
    where order_id=v_row.order_id;
    insert into public.coupon_audit_log(action,coupon_id,target_type,target_id,reason,new_value)
    values ('coupon_reservation_expired',v_row.coupon_id,'order',
      v_row.order_id::text,'reservation_expired',jsonb_build_object('reservation_id',v_row.id));
    v_count:=v_count+1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.coupon_payment_status_trigger()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
begin
  if new.order_id is not null and new.status='paid_escrow' and (old.status is distinct from 'paid_escrow') then
    perform public.finalize_coupon_redemption(new.order_id,new.reference);
  elsif new.order_id is not null and new.status in ('cancelled','failed','refunded') and (old.status is distinct from new.status) then
    perform public.reverse_coupon_redemption(new.order_id,'payment_'||new.status);
  end if;
  return new;
end;
$$;

drop trigger if exists coupon_payment_status on public.payment_transactions;
create trigger coupon_payment_status
after update of status on public.payment_transactions
for each row execute function public.coupon_payment_status_trigger();

revoke all on function public.admin_upsert_coupon(jsonb) from public, anon, authenticated;
grant execute on function public.admin_upsert_coupon(jsonb) to authenticated;
revoke all on function public.expire_coupon_reservations() from public, anon, authenticated;
grant execute on function public.expire_coupon_reservations() to service_role;
