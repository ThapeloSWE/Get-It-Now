-- Master payments, immutable admin audit, recipient disbursements, and chat.
alter table public.system_config
  add column if not exists payout_fee_schedule jsonb not null
    default '{"min_withdrawal_minor":5000,"scheduled_batch_fee_minor":350,"instant_rtc_fee_minor":500,"instant_stitch_fee_minor":1350}'::jsonb,
  add column if not exists checkout_fee_rules jsonb not null
    default '{"min_item_subtotal_minor":3000,"small_order_threshold_minor":10000,"small_order_fee_minor":300,"card_min_basket_minor":8000}'::jsonb,
  add column if not exists active_zones jsonb not null default '[]'::jsonb
    check (jsonb_typeof(active_zones) = 'array'),
  add column if not exists surge_caps jsonb not null default '{}'::jsonb
    check (jsonb_typeof(surge_caps) = 'object'),
  add column if not exists emergency_banner jsonb not null
    default '{"enabled":false,"message":""}'::jsonb
    check (jsonb_typeof(emergency_banner) = 'object');
alter table public.system_config drop constraint if exists system_config_platform_mode_check;
alter table public.system_config
  add constraint system_config_platform_mode_check
  check (platform_mode in ('PRODUCTION_LIVE', 'MAINTENANCE_LOCK'));

alter table public.orders
  add column if not exists payout_hold boolean not null default false;
alter table public.service_bookings
  add column if not exists payout_hold boolean not null default false;
alter table public.vendors
  add column if not exists payout_hold boolean not null default false,
  add column if not exists is_featured boolean not null default false,
  add column if not exists custom_commission_rate_bps integer
    check (custom_commission_rate_bps is null or custom_commission_rate_bps between 0 and 10000);
alter table public.driver_profiles
  add column if not exists payout_hold boolean not null default false,
  add column if not exists is_suspended boolean not null default false,
  add column if not exists license_verified boolean not null default false,
  add column if not exists disc_verified boolean not null default false;
alter table public.catalog_items
  add column if not exists moderation_status text not null default 'visible'
    check (moderation_status in ('visible', 'hidden'));
alter table public.order_disputes_and_reviews
  add column if not exists moderation_status text not null default 'visible'
    check (moderation_status in ('visible', 'hidden'));
create table if not exists public.vendor_payout_requests (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete restrict,
  requested_by uuid not null references auth.users (id) on delete restrict,
  payout_speed text not null check (payout_speed in ('scheduled_batch', 'instant_rtc', 'instant_stitch')),
  gross_requested_minor bigint not null check (gross_requested_minor >= 5000),
  processing_fee_minor bigint not null check (processing_fee_minor >= 0),
  net_disbursed_minor bigint not null check (net_disbursed_minor = gross_requested_minor - processing_fee_minor and net_disbursed_minor > 0),
  status text not null default 'requested' check (status in ('requested', 'processing', 'paid', 'rejected')),
  bank_snapshot jsonb not null check (jsonb_typeof(bank_snapshot) = 'object'),
  created_at timestamptz not null default now()
);
alter table public.vendor_payout_requests
  add column if not exists admin_approved_at timestamptz;

alter table public.driver_payout_requests
  add column if not exists payout_speed text not null default 'scheduled_batch'
    check (payout_speed in ('scheduled_batch', 'instant_rtc', 'instant_stitch')),
  add column if not exists admin_approved_at timestamptz,
  add column if not exists gross_requested_minor bigint,
  add column if not exists processing_fee_minor bigint not null default 0
    check (processing_fee_minor >= 0),
  add column if not exists net_disbursed_minor bigint;

update public.driver_payout_requests
set gross_requested_minor = coalesce(gross_requested_minor, amount_minor),
    net_disbursed_minor = coalesce(net_disbursed_minor, amount_minor)
where gross_requested_minor is null or net_disbursed_minor is null;

alter table public.driver_payout_requests
  alter column gross_requested_minor set not null,
  alter column net_disbursed_minor set not null;
alter table public.driver_payout_requests
  drop constraint if exists driver_payout_requests_amount_breakdown_check;
alter table public.driver_payout_requests
  add constraint driver_payout_requests_amount_breakdown_check
  check (
    net_disbursed_minor = gross_requested_minor - processing_fee_minor
    and net_disbursed_minor > 0
    and amount_minor = net_disbursed_minor
  );

create table if not exists public.payout_disbursements (
  id uuid primary key default gen_random_uuid(),
  batch_reference text not null unique,
  recipient_type text not null check (recipient_type in ('vendor', 'driver')),
  recipient_id uuid,
  recipient_name text,
  bank_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(bank_snapshot) = 'object'),
  gross_requested_minor bigint not null check (gross_requested_minor > 0),
  processing_fee_minor bigint not null default 0 check (processing_fee_minor >= 0),
  net_disbursed_minor bigint not null check (net_disbursed_minor = gross_requested_minor - processing_fee_minor and net_disbursed_minor > 0),
  rail text not null check (rail in ('discovery_eft_batch', 'ozow_payout', 'stitch_payout')),
  provider_tx_id text unique,
  bank_reference text,
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  initiated_by uuid not null references auth.users (id) on delete restrict,
  settled_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.payout_disbursement_items (
  id uuid primary key default gen_random_uuid(),
  disbursement_id uuid not null references public.payout_disbursements (id) on delete restrict,
  recipient_type text not null check (recipient_type in ('vendor', 'driver')),
  recipient_id uuid not null,
  recipient_name text not null,
  bank_snapshot jsonb not null check (jsonb_typeof(bank_snapshot) = 'object'),
  order_id uuid references public.orders (id) on delete restrict,
  booking_id uuid references public.service_bookings (id) on delete restrict,
  vendor_payout_request_id uuid references public.vendor_payout_requests (id) on delete restrict,
  driver_payout_request_id uuid references public.driver_payout_requests (id) on delete restrict,
  net_minor bigint not null check (net_minor > 0),
  check (num_nonnulls(order_id, booking_id, vendor_payout_request_id, driver_payout_request_id) = 1)
);

create unique index if not exists payout_items_order_recipient_once
  on public.payout_disbursement_items (order_id, recipient_type) where order_id is not null;
create unique index if not exists payout_items_booking_recipient_once
  on public.payout_disbursement_items (booking_id, recipient_type) where booking_id is not null;
create unique index if not exists payout_items_vendor_request_once
  on public.payout_disbursement_items (vendor_payout_request_id) where vendor_payout_request_id is not null;
create unique index if not exists payout_items_driver_request_once
  on public.payout_disbursement_items (driver_payout_request_id) where driver_payout_request_id is not null;
create index if not exists payout_disbursements_status_created_idx
  on public.payout_disbursements (status, created_at desc);

create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null check (length(action) between 1 and 120),
  target_type text not null check (length(target_type) between 1 and 80),
  target_id text,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_logs_created_idx
  on public.admin_audit_logs (created_at desc);

create or replace function private.prevent_admin_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'admin_audit_logs_are_immutable';
end;
$$;
drop trigger if exists admin_audit_logs_append_only on public.admin_audit_logs;
create trigger admin_audit_logs_append_only
before update or delete on public.admin_audit_logs
for each row execute function private.prevent_admin_audit_mutation();

alter table public.vendor_payout_requests enable row level security;
alter table public.vendor_payout_requests force row level security;
alter table public.payout_disbursements enable row level security;
alter table public.payout_disbursements force row level security;
alter table public.payout_disbursement_items enable row level security;
alter table public.payout_disbursement_items force row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.admin_audit_logs force row level security;

revoke all on public.vendor_payout_requests, public.payout_disbursements,
  public.payout_disbursement_items, public.admin_audit_logs
  from public, anon, authenticated;
grant select on public.vendor_payout_requests, public.payout_disbursements,
  public.payout_disbursement_items, public.admin_audit_logs to authenticated;

drop policy if exists vendor_payout_requests_owner_read on public.vendor_payout_requests;
create policy vendor_payout_requests_owner_read on public.vendor_payout_requests
  for select to authenticated using (
    exists (select 1 from public.vendors v where v.id = vendor_id and v.owner_id = (select auth.uid()))
    or private.is_unified_control_admin()
  );
drop policy if exists payout_disbursements_admin_read on public.payout_disbursements;
create policy payout_disbursements_admin_read on public.payout_disbursements
  for select to authenticated using (private.is_unified_control_admin());
drop policy if exists payout_items_admin_read on public.payout_disbursement_items;
create policy payout_items_admin_read on public.payout_disbursement_items
  for select to authenticated using (private.is_unified_control_admin());
drop policy if exists admin_audit_logs_admin_read on public.admin_audit_logs;
create policy admin_audit_logs_admin_read on public.admin_audit_logs
  for select to authenticated using (private.is_unified_control_admin());

create or replace function public.request_recipient_payout(
  p_recipient_type text,
  p_gross_requested_minor bigint,
  p_payout_speed text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_vendor_id uuid;
  v_bank jsonb;
  v_account_id uuid;
  v_balance bigint;
  v_reserved bigint;
  v_fee bigint;
  v_minimum bigint;
  v_request_id uuid;
  v_schedule jsonb;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_recipient_type not in ('vendor', 'driver')
     or p_payout_speed not in ('scheduled_batch', 'instant_rtc', 'instant_stitch')
     or p_gross_requested_minor is null then
    raise exception 'invalid_payout_request';
  end if;
  select payout_fee_schedule into v_schedule from public.system_config where id = true;
  v_minimum := coalesce((v_schedule->>'min_withdrawal_minor')::bigint, 5000);
  if p_gross_requested_minor < v_minimum then raise exception 'invalid_payout_request'; end if;
  v_fee := case p_payout_speed
    when 'scheduled_batch' then (v_schedule->>'scheduled_batch_fee_minor')::bigint
    when 'instant_rtc' then (v_schedule->>'instant_rtc_fee_minor')::bigint
    else (v_schedule->>'instant_stitch_fee_minor')::bigint end;
  if p_gross_requested_minor <= v_fee then raise exception 'payout_net_not_positive'; end if;

  if p_recipient_type = 'vendor' then
    select id, payout_bank_details into v_vendor_id, v_bank
    from public.vendors where owner_id = v_user_id for update;
    if not found then raise exception 'vendor_owner_required'; end if;
    if exists (select 1 from public.vendors where id = v_vendor_id and payout_hold) then
      raise exception 'payout_on_hold';
    end if;
    select id into v_account_id from public.ledger_accounts
      where owner_type = 'vendor' and vendor_id = v_vendor_id and account_type = 'vendor_payable'
      for update;
    if not found then raise exception 'insufficient_available_balance'; end if;
    select coalesce(sum(case when direction = 'credit' then amount_minor else -amount_minor end), 0)
      into v_balance from public.ledger_entries where account_id = v_account_id;
    select coalesce(sum(gross_requested_minor), 0) into v_reserved
      from public.vendor_payout_requests where vendor_id = v_vendor_id and status <> 'rejected';
    if v_bank is null or v_bank = '{}'::jsonb then raise exception 'bank_details_required'; end if;
    if p_gross_requested_minor > greatest(v_balance - v_reserved, 0) then
      raise exception 'insufficient_available_balance';
    end if;
    insert into public.vendor_payout_requests (
      vendor_id, requested_by, payout_speed, gross_requested_minor,
      processing_fee_minor, net_disbursed_minor, bank_snapshot
    ) values (
      v_vendor_id, v_user_id, p_payout_speed, p_gross_requested_minor,
      v_fee, p_gross_requested_minor - v_fee, v_bank
    ) returning id into v_request_id;
  else
    select payout_bank_details into v_bank from public.driver_profiles
      where profile_id = v_user_id and is_verified for update;
    if not found then raise exception 'verified_driver_required'; end if;
    if exists (select 1 from public.driver_profiles where profile_id = v_user_id and payout_hold) then
      raise exception 'payout_on_hold';
    end if;
    select id into v_account_id from public.ledger_accounts
      where owner_type = 'profile' and profile_id = v_user_id and account_type = 'driver_payable'
      for update;
    if not found then raise exception 'insufficient_available_balance'; end if;
    select coalesce(sum(case when direction = 'credit' then amount_minor else -amount_minor end), 0)
      into v_balance from public.ledger_entries where account_id = v_account_id;
    select coalesce(sum(gross_requested_minor), 0) into v_reserved
      from public.driver_payout_requests where driver_id = v_user_id and status <> 'rejected';
    if v_bank is null or v_bank = '{}'::jsonb then raise exception 'bank_details_required'; end if;
    if p_gross_requested_minor > greatest(v_balance - v_reserved, 0) then
      raise exception 'insufficient_available_balance';
    end if;
    insert into public.driver_payout_requests (
      driver_id, amount_minor, status, bank_snapshot, payout_speed,
      gross_requested_minor, processing_fee_minor, net_disbursed_minor
    ) values (
      v_user_id, p_gross_requested_minor - v_fee, 'requested', v_bank,
      p_payout_speed, p_gross_requested_minor, v_fee, p_gross_requested_minor - v_fee
    ) returning id into v_request_id;
  end if;

  return jsonb_build_object(
    'id', v_request_id, 'gross_requested_minor', p_gross_requested_minor,
    'processing_fee_minor', v_fee, 'net_disbursed_minor', p_gross_requested_minor - v_fee,
    'payout_speed', p_payout_speed, 'status', 'requested'
  );
end;
$$;
revoke all on function public.request_recipient_payout(text, bigint, text) from public, anon;
grant execute on function public.request_recipient_payout(text, bigint, text) to authenticated;

create or replace function public.create_admin_disbursement_batch(
  p_items jsonb,
  p_rail text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_item jsonb;
  v_disbursement uuid := gen_random_uuid();
  v_reference text := 'GIN-DISB-' || replace(v_disbursement::text, '-', '');
  v_count integer := 0;
  v_total bigint := 0;
  v_order public.orders%rowtype;
  v_booking public.service_bookings%rowtype;
  v_recipient text;
  v_recipient_id uuid;
  v_net bigint;
  v_expected bigint;
  v_account uuid;
  v_bank jsonb;
  v_name text;
  v_gross bigint;
  v_fee bigint;
  v_gross_total bigint := 0;
  v_fee_total bigint := 0;
  v_vendor_request public.vendor_payout_requests%rowtype;
  v_driver_request public.driver_payout_requests%rowtype;
  v_request_item boolean;
  v_batch_recipient_type text;
begin
  if v_actor is null or not private.is_unified_control_admin() then
    raise exception 'master_admin_required';
  end if;
  if p_rail not in ('discovery_eft_batch', 'ozow_payout', 'stitch_payout')
     or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 500 then
    raise exception 'invalid_disbursement_batch';
  end if;
  v_batch_recipient_type := p_items->0->>'recipient_type';
  if v_batch_recipient_type not in ('vendor', 'driver') then
    raise exception 'invalid_disbursement_item';
  end if;

  insert into public.payout_disbursements (
    id, batch_reference, recipient_type, gross_requested_minor,
    processing_fee_minor, net_disbursed_minor, rail, initiated_by
  ) values (v_disbursement, v_reference, v_batch_recipient_type, 1, 0, 1, p_rail, v_actor);

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_account := null;
    v_expected := null;
    v_bank := null;
    v_name := null;
    v_request_item := false;
    v_recipient := v_item->>'recipient_type';
    v_recipient_id := (v_item->>'recipient_id')::uuid;
    v_net := (v_item->>'net_minor')::bigint;
    v_gross := v_net;
    v_fee := 0;
    if v_recipient not in ('vendor', 'driver') or v_recipient <> v_batch_recipient_type
       or v_recipient_id is null or v_net <= 0 then
      raise exception 'invalid_disbursement_item';
    end if;
    if v_item ? 'vendor_payout_request_id' and v_item->>'vendor_payout_request_id' is not null then
      if v_recipient <> 'vendor' then raise exception 'payout_request_recipient_mismatch'; end if;
      select * into v_vendor_request from public.vendor_payout_requests
        where id = (v_item->>'vendor_payout_request_id')::uuid and vendor_id = v_recipient_id
        for update;
      if not found or v_vendor_request.status <> 'requested' or v_vendor_request.net_disbursed_minor <> v_net then
        raise exception 'payout_request_not_payable';
      end if;
      if exists (select 1 from public.vendors where id = v_recipient_id and payout_hold) then
        raise exception 'payout_on_hold';
      end if;
      v_bank := v_vendor_request.bank_snapshot;
      select display_name into v_name from public.vendors where id = v_recipient_id;
      v_gross := v_vendor_request.gross_requested_minor;
      v_fee := v_vendor_request.processing_fee_minor;
      v_request_item := true;
      update public.vendor_payout_requests set status = 'processing' where id = v_vendor_request.id;
    elsif v_item ? 'driver_payout_request_id' and v_item->>'driver_payout_request_id' is not null then
      if v_recipient <> 'driver' then raise exception 'payout_request_recipient_mismatch'; end if;
      select * into v_driver_request from public.driver_payout_requests
        where id = (v_item->>'driver_payout_request_id')::uuid and driver_id = v_recipient_id
        for update;
      if not found or v_driver_request.status <> 'requested' or v_driver_request.net_disbursed_minor <> v_net then
        raise exception 'payout_request_not_payable';
      end if;
      if exists (select 1 from public.driver_profiles where profile_id = v_recipient_id and payout_hold) then
        raise exception 'payout_on_hold';
      end if;
      v_bank := v_driver_request.bank_snapshot;
      select display_name into v_name from public.profiles where id = v_recipient_id;
      v_gross := v_driver_request.gross_requested_minor;
      v_fee := v_driver_request.processing_fee_minor;
      v_request_item := true;
      update public.driver_payout_requests set status = 'processing' where id = v_driver_request.id;
    elsif v_item ? 'order_id' and v_item->>'order_id' is not null then
      select * into v_order from public.orders where id = (v_item->>'order_id')::uuid for update;
      if not found or v_order.status <> 'completed' or v_order.payout_hold then
        raise exception 'order_not_payable';
      end if;
      if not exists (select 1 from public.payment_transactions pt
          where pt.order_id = v_order.id and pt.status in ('paid_escrow', 'released'))
         or not exists (select 1 from public.order_handoff_pins hp
          where hp.order_id = v_order.id and hp.pin_hash is not null)
         or exists (select 1 from public.disputes d where d.order_id = v_order.id and d.status in ('open', 'under_review'))
         or exists (select 1 from public.order_disputes_and_reviews d
          where d.order_id = v_order.id and d.issue_type is not null and d.resolution_status = 'open') then
        raise exception 'order_payout_checks_failed';
      end if;
      if v_recipient = 'vendor' then
        if exists (select 1 from public.vendors where id = v_recipient_id and payout_hold) then
          raise exception 'payout_on_hold';
        end if;
        select f.vendor_share_minor into v_expected
        from public.order_vendors ov join public.order_vendor_financials f on f.order_vendor_id = ov.id
        where ov.order_id = v_order.id and ov.vendor_id = v_recipient_id;
        select payout_bank_details, display_name into v_bank, v_name
        from public.vendors where id = v_recipient_id;
        select id into v_account from public.ledger_accounts
        where owner_type = 'vendor' and vendor_id = v_recipient_id and account_type = 'vendor_payable' for update;
        if v_account is not null then
          select coalesce(sum(case when direction = 'credit' then amount_minor else -amount_minor end), 0)
            into v_expected from public.ledger_entries
            where account_id = v_account and order_id = v_order.id;
        end if;
      else
        if exists (select 1 from public.driver_profiles where profile_id = v_recipient_id and payout_hold) then
          raise exception 'payout_on_hold';
        end if;
        if v_order.assigned_driver_id is distinct from v_recipient_id then raise exception 'driver_order_mismatch'; end if;
        select coalesce(sum(case when le.direction = 'credit' then le.amount_minor else -le.amount_minor end), 0)
          into v_expected
        from public.ledger_entries le join public.ledger_accounts la on la.id = le.account_id
        where la.owner_type = 'profile' and la.profile_id = v_recipient_id and la.account_type = 'driver_payable'
          and le.order_id = v_order.id;
        select id into v_account from public.ledger_accounts
        where owner_type = 'profile' and profile_id = v_recipient_id and account_type = 'driver_payable' for update;
        select driver.payout_bank_details, profile.display_name into v_bank, v_name
        from public.driver_profiles driver
        join public.profiles profile on profile.id = driver.profile_id
        where driver.profile_id = v_recipient_id and driver.is_verified;
      end if;
    elsif v_item ? 'booking_id' and v_item->>'booking_id' is not null then
      select * into v_booking from public.service_bookings where id = (v_item->>'booking_id')::uuid for update;
      if not found or v_booking.status <> 'completed' or v_booking.payout_hold or v_booking.completion_pin_hash is not null then
        raise exception 'booking_not_payable';
      end if;
      if not exists (select 1 from public.payment_transactions pt
          where pt.booking_id = v_booking.id and pt.status in ('paid_escrow', 'released'))
         or exists (select 1 from public.order_disputes_and_reviews d
          where d.booking_id = v_booking.id and d.issue_type is not null and d.resolution_status = 'open') then
        raise exception 'booking_payout_checks_failed';
      end if;
      if v_recipient <> 'vendor' then raise exception 'booking_driver_payout_not_supported'; end if;
      v_recipient_id := v_booking.vendor_id;
      select id into v_account from public.ledger_accounts
        where owner_type = 'vendor' and vendor_id = v_recipient_id and account_type = 'vendor_payable' for update;
      select coalesce(sum(case when direction = 'credit' then amount_minor else -amount_minor end), 0)
        into v_expected from public.ledger_entries where account_id = v_account and booking_id = v_booking.id;
      select payout_bank_details, display_name into v_bank, v_name
      from public.vendors where id = v_recipient_id;
      if exists (select 1 from public.vendors where id = v_recipient_id and payout_hold) then
        raise exception 'payout_on_hold';
      end if;
    else
      raise exception 'disbursement_item_must_reference_fulfillment';
    end if;
    if (not v_request_item and (v_account is null or v_expected is null or v_net > v_expected))
       or v_bank is null or v_bank = '{}'::jsonb or v_name is null then
      raise exception 'disbursement_exceeds_earned_balance';
    end if;
    if exists (
      select 1 from public.payout_disbursement_items existing
      where existing.recipient_type = v_recipient
        and ((v_item ? 'order_id' and existing.order_id = (v_item->>'order_id')::uuid)
          or (v_item ? 'booking_id' and existing.booking_id = (v_item->>'booking_id')::uuid))
    ) then raise exception 'fulfillment_already_disbursed'; end if;
    insert into public.payout_disbursement_items (
      disbursement_id, recipient_type, recipient_id, recipient_name, bank_snapshot,
      order_id, booking_id, vendor_payout_request_id, driver_payout_request_id, net_minor
    ) values (
      v_disbursement, v_recipient, v_recipient_id, v_name, v_bank,
      nullif(v_item->>'order_id', '')::uuid,
      nullif(v_item->>'booking_id', '')::uuid,
      nullif(v_item->>'vendor_payout_request_id', '')::uuid,
      nullif(v_item->>'driver_payout_request_id', '')::uuid,
      v_net
    );
    v_count := v_count + 1;
    v_total := v_total + v_net;
    v_fee_total := v_fee_total + v_fee;
    v_gross_total := v_gross_total + v_gross;
  end loop;

  update public.payout_disbursements
  set gross_requested_minor = v_gross_total,
      processing_fee_minor = v_fee_total,
      net_disbursed_minor = v_total
  where id = v_disbursement;
  update public.vendor_payout_requests request
  set status = 'processing'
  where request.id in (
    select item.vendor_payout_request_id from public.payout_disbursement_items item
    where item.disbursement_id = v_disbursement and item.vendor_payout_request_id is not null
  );
  update public.driver_payout_requests request
  set status = 'processing'
  where request.id in (
    select item.driver_payout_request_id from public.payout_disbursement_items item
    where item.disbursement_id = v_disbursement and item.driver_payout_request_id is not null
  );
  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
  values (v_actor, 'create_disbursement_batch', 'payout_disbursement', v_reference,
    jsonb_build_object('items', v_count, 'net_minor', v_total, 'rail', p_rail));
  return jsonb_build_object('id', v_disbursement, 'batch_reference', v_reference, 'items', v_count, 'net_disbursed_minor', v_total);
end;
$$;
revoke all on function public.create_admin_disbursement_batch(jsonb, text) from public, anon;
grant execute on function public.create_admin_disbursement_batch(jsonb, text) to authenticated;

create or replace function public.confirm_disbursement_settled(
  p_disbursement_id uuid,
  p_provider_tx_id text,
  p_bank_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.payout_disbursements%rowtype;
begin
  if v_actor is null or not private.is_unified_control_admin() then
    raise exception 'master_admin_required';
  end if;
  if p_disbursement_id is null or length(trim(coalesce(p_bank_reference, ''))) not between 1 and 120
     or length(trim(coalesce(p_provider_tx_id, p_bank_reference))) not between 1 and 200 then
    raise exception 'invalid_settlement_reference';
  end if;
  select * into v_row from public.payout_disbursements where id = p_disbursement_id for update;
  if not found then raise exception 'disbursement_not_found'; end if;
  if v_row.status = 'completed' then
    if v_row.provider_tx_id = p_provider_tx_id and v_row.bank_reference = p_bank_reference then
      return jsonb_build_object('ok', true, 'code', 'already_settled');
    end if;
    raise exception 'settlement_conflict';
  end if;
  if v_row.status not in ('queued', 'processing') then raise exception 'disbursement_not_settleable'; end if;
  update public.payout_disbursements
  set status = 'completed',
      provider_tx_id = nullif(trim(p_provider_tx_id), ''),
      bank_reference = trim(p_bank_reference),
      settled_at = now()
  where id = p_disbursement_id;
  update public.vendor_payout_requests request
  set status = 'paid'
  where request.id in (
    select item.vendor_payout_request_id from public.payout_disbursement_items item
    where item.disbursement_id = p_disbursement_id and item.vendor_payout_request_id is not null
  );
  update public.driver_payout_requests request
  set status = 'paid'
  where request.id in (
    select item.driver_payout_request_id from public.payout_disbursement_items item
    where item.disbursement_id = p_disbursement_id and item.driver_payout_request_id is not null
  );
  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
  values (v_actor, 'confirm_disbursement_settled', 'payout_disbursement', v_row.batch_reference,
    jsonb_build_object('provider_tx_id', p_provider_tx_id, 'bank_reference', p_bank_reference));
  return jsonb_build_object('ok', true, 'code', 'settled');
end;
$$;
revoke all on function public.confirm_disbursement_settled(uuid, text, text) from public, anon;
grant execute on function public.confirm_disbursement_settled(uuid, text, text) to authenticated;

create or replace function public.admin_dashboard_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not private.is_unified_control_admin() then raise exception 'master_admin_required'; end if;
  return jsonb_build_object(
    'platform_mode', (select platform_mode from public.system_config where id = true),
    'vendors_pending', (select count(*) from public.vendors where status = 'pending'),
    'vendors_active', (select count(*) from public.vendors where status = 'active'),
    'drivers_pending', (select count(*) from public.driver_profiles where not is_verified),
    'drivers_online', (select count(*) from public.driver_profiles where is_online and is_verified),
    'orders_in_escrow', (select count(*) from public.payment_transactions where status = 'paid_escrow'),
    'open_disputes', (select count(*) from public.disputes where status in ('open', 'under_review'))
      + (select count(*) from public.order_disputes_and_reviews where issue_type is not null and resolution_status = 'open'),
    'queued_transfers', (select count(*) from public.payout_disbursements where status in ('queued', 'processing'))
  );
end;
$$;
revoke all on function public.admin_dashboard_summary() from public, anon;
grant execute on function public.admin_dashboard_summary() to authenticated;

alter table public.service_bookings
  add column if not exists completed_at timestamptz;

create or replace function private.set_service_booking_completed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from new.status then
    new.completed_at := coalesce(new.completed_at, now());
  end if;
  return new;
end;
$$;
drop trigger if exists service_bookings_set_completed_at on public.service_bookings;
create trigger service_bookings_set_completed_at
before update of status on public.service_bookings
for each row execute function private.set_service_booking_completed_at();

create table if not exists public.order_chat_threads (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete cascade,
  booking_id uuid references public.service_bookings (id) on delete cascade,
  channel_type text not null check (channel_type in ('buyer_vendor', 'buyer_driver', 'vendor_driver', 'admin_dispute')),
  buyer_id uuid not null references auth.users (id) on delete restrict,
  vendor_id uuid not null references public.vendors (id) on delete restrict,
  driver_id uuid references public.driver_profiles (profile_id) on delete restrict,
  is_locked boolean not null default false,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  check (num_nonnulls(order_id, booking_id) = 1),
  check ((channel_type in ('buyer_driver', 'vendor_driver') and order_id is not null and driver_id is not null)
    or (channel_type in ('buyer_vendor', 'admin_dispute')))
);
create unique index if not exists order_chat_threads_order_channel_unique
  on public.order_chat_threads (order_id, channel_type) where order_id is not null;
create unique index if not exists order_chat_threads_booking_channel_unique
  on public.order_chat_threads (booking_id, channel_type) where booking_id is not null;

create table if not exists public.order_chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.order_chat_threads (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete restrict,
  sender_role text not null check (sender_role in ('buyer', 'vendor', 'driver', 'admin')),
  body text not null check (char_length(trim(body)) > 0 and char_length(body) <= 2000),
  attachment_url text,
  quick_reply_tag text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists order_chat_messages_thread_created_idx
  on public.order_chat_messages (thread_id, created_at desc);
create index if not exists order_chat_messages_unread_idx
  on public.order_chat_messages (thread_id, sender_id) where read_at is null;

alter table public.order_chat_threads enable row level security;
alter table public.order_chat_threads force row level security;
alter table public.order_chat_messages enable row level security;
alter table public.order_chat_messages force row level security;
revoke all on public.order_chat_threads, public.order_chat_messages from public, anon, authenticated;
grant select on public.order_chat_threads, public.order_chat_messages to authenticated;

create or replace function private.order_chat_actor_role(p_thread_id uuid, p_actor_id uuid default auth.uid())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_thread public.order_chat_threads%rowtype;
begin
  if p_actor_id is null then return null; end if;
  select * into v_thread from public.order_chat_threads where id = p_thread_id;
  if not found then return null; end if;
  if private.is_unified_control_admin() then return 'admin'; end if;

  if v_thread.channel_type in ('buyer_vendor', 'buyer_driver', 'admin_dispute')
     and v_thread.buyer_id = p_actor_id then
    return 'buyer';
  end if;
  if v_thread.channel_type in ('buyer_vendor', 'vendor_driver', 'admin_dispute')
     and (exists (select 1 from public.vendors v where v.id = v_thread.vendor_id and v.owner_id = p_actor_id)
       or private.is_active_vendor_staff(v_thread.vendor_id, 'manager')
       or private.is_active_vendor_staff(v_thread.vendor_id, 'cashier_orders')
       or private.is_active_vendor_staff(v_thread.vendor_id, 'dispatch_handoff')
       or private.is_active_vendor_staff(v_thread.vendor_id, 'catalog_clerk')
       or private.is_active_vendor_staff(v_thread.vendor_id, 'technician')) then
    return 'vendor';
  end if;
  if v_thread.channel_type in ('buyer_driver', 'vendor_driver', 'admin_dispute')
     and v_thread.driver_id = p_actor_id then
    return 'driver';
  end if;
  return null;
end;
$$;
revoke all on function private.order_chat_actor_role(uuid, uuid) from public, anon;
grant execute on function private.order_chat_actor_role(uuid, uuid) to authenticated;

create or replace function public.get_order_chat_whatsapp_contact(p_thread_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_thread public.order_chat_threads%rowtype;
  v_contact text;
begin
  v_role := private.order_chat_actor_role(p_thread_id, v_actor);
  if v_role is null then raise exception 'chat_participant_required'; end if;
  if v_role = 'admin' then return null; end if;
  select * into v_thread from public.order_chat_threads where id = p_thread_id;

  if v_thread.channel_type = 'buyer_vendor' then
    if v_role = 'buyer' then
      select au.phone into v_contact
      from public.vendors v join auth.users au on au.id = v.owner_id
      where v.id = v_thread.vendor_id and v.allow_customer_messaging
        and au.phone_confirmed_at is not null;
    else
      select au.phone into v_contact
      from public.profiles p join auth.users au on au.id = p.id
      where p.id = v_thread.buyer_id
        and p.notification_prefs #>> '{order_updates,whatsapp}' = 'true'
        and au.phone_confirmed_at is not null;
    end if;
  elsif v_thread.channel_type = 'buyer_driver' then
    if v_role = 'buyer' then
      select au.phone into v_contact
      from public.profiles p join auth.users au on au.id = p.id
      where p.id = v_thread.driver_id
        and p.notification_prefs #>> '{order_updates,whatsapp}' = 'true'
        and au.phone_confirmed_at is not null;
    else
      select au.phone into v_contact
      from public.profiles p join auth.users au on au.id = p.id
      where p.id = v_thread.buyer_id
        and p.notification_prefs #>> '{order_updates,whatsapp}' = 'true'
        and au.phone_confirmed_at is not null;
    end if;
  elsif v_thread.channel_type = 'vendor_driver' then
    if v_role = 'vendor' then
      select au.phone into v_contact
      from public.profiles p join auth.users au on au.id = p.id
      where p.id = v_thread.driver_id
        and p.notification_prefs #>> '{order_updates,whatsapp}' = 'true'
        and au.phone_confirmed_at is not null;
    else
      select au.phone into v_contact
      from public.vendors v join auth.users au on au.id = v.owner_id
      where v.id = v_thread.vendor_id and v.allow_customer_messaging
        and au.phone_confirmed_at is not null;
    end if;
  end if;
  return v_contact;
end;
$$;
revoke all on function public.get_order_chat_whatsapp_contact(uuid) from public, anon;
grant execute on function public.get_order_chat_whatsapp_contact(uuid) to authenticated;

drop policy if exists order_chat_threads_participants_read on public.order_chat_threads;
create policy order_chat_threads_participants_read on public.order_chat_threads
  for select to authenticated using (private.order_chat_actor_role(id, (select auth.uid())) is not null);
drop policy if exists order_chat_messages_participants_read on public.order_chat_messages;
create policy order_chat_messages_participants_read on public.order_chat_messages
  for select to authenticated using (private.order_chat_actor_role(thread_id, (select auth.uid())) is not null);

create or replace function public.get_or_create_order_chat_thread(
  p_order_id uuid,
  p_booking_id uuid,
  p_channel_type text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_thread_id uuid;
  v_buyer uuid;
  v_vendor uuid;
  v_driver uuid;
  v_existing public.order_chat_threads%rowtype;
begin
  if v_actor is null or num_nonnulls(p_order_id, p_booking_id) <> 1
     or p_channel_type not in ('buyer_vendor', 'buyer_driver', 'vendor_driver', 'admin_dispute') then
    raise exception 'invalid_chat_thread_request';
  end if;
  if p_order_id is not null then
    select customer_id, assigned_driver_id into v_buyer, v_driver
    from public.orders where id = p_order_id;
    if not found then raise exception 'chat_order_not_found'; end if;
    select vendor_id into v_vendor from public.order_vendors
      where order_id = p_order_id order by created_at, id limit 1;
    if v_vendor is null then raise exception 'chat_vendor_not_found'; end if;
  else
    select buyer_id, vendor_id into v_buyer, v_vendor
    from public.service_bookings where id = p_booking_id;
    if not found then raise exception 'chat_booking_not_found'; end if;
  end if;
  if p_channel_type in ('buyer_driver', 'vendor_driver') and v_driver is null then
    raise exception 'chat_driver_not_assigned';
  end if;
  if p_booking_id is not null and p_channel_type in ('buyer_driver', 'vendor_driver') then
    raise exception 'booking_driver_chat_unavailable';
  end if;

  insert into public.order_chat_threads (
    order_id, booking_id, channel_type, buyer_id, vendor_id, driver_id
  ) values (p_order_id, p_booking_id, p_channel_type, v_buyer, v_vendor, v_driver)
  on conflict do nothing returning id into v_thread_id;
  if v_thread_id is null then
    if p_order_id is not null then
      select * into v_existing from public.order_chat_threads
      where order_id = p_order_id and channel_type = p_channel_type;
    else
      select * into v_existing from public.order_chat_threads
      where booking_id = p_booking_id and channel_type = p_channel_type;
    end if;
    v_thread_id := v_existing.id;
  end if;
  if private.order_chat_actor_role(v_thread_id, v_actor) is null then
    raise exception 'chat_participant_required';
  end if;
  return v_thread_id;
end;
$$;
revoke all on function public.get_or_create_order_chat_thread(uuid, uuid, text) from public, anon;
grant execute on function public.get_or_create_order_chat_thread(uuid, uuid, text) to authenticated;

create or replace function public.send_order_chat_message(
  p_thread_id uuid,
  p_body text,
  p_attachment_url text default null,
  p_quick_reply_tag text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_thread public.order_chat_threads%rowtype;
  v_completed_at timestamptz;
  v_message public.order_chat_messages%rowtype;
begin
  if v_actor is null then raise exception 'authentication_required'; end if;
  if p_body is null or char_length(trim(p_body)) < 1 or char_length(p_body) > 2000 then
    raise exception 'invalid_chat_message';
  end if;
  if p_quick_reply_tag is not null and p_quick_reply_tag not in (
    'gate', 'stock_swap', 'five_minutes', 'landmark'
  ) then raise exception 'invalid_quick_reply_tag'; end if;
  select * into v_thread from public.order_chat_threads where id = p_thread_id for update;
  if not found then raise exception 'chat_thread_not_found'; end if;
  v_role := private.order_chat_actor_role(p_thread_id, v_actor);
  if v_role is null then raise exception 'chat_participant_required'; end if;
  if v_thread.order_id is not null then
    select completed_at into v_completed_at from public.orders where id = v_thread.order_id;
  else
    select completed_at into v_completed_at from public.service_bookings where id = v_thread.booking_id;
  end if;
  if v_thread.is_locked or (v_completed_at is not null and v_completed_at <= now() - interval '24 hours') then
    update public.order_chat_threads set is_locked = true, locked_at = coalesce(locked_at, now())
      where id = p_thread_id;
    if v_role <> 'admin' then return jsonb_build_object('ok', false, 'code', 'thread_locked'); end if;
  end if;
  if p_attachment_url is not null and p_attachment_url !~ (
    '^' || p_thread_id::text || '/' || v_actor::text || '/[A-Za-z0-9._-]+$'
  ) then
    raise exception 'invalid_chat_attachment';
  end if;
  insert into public.order_chat_messages (
    thread_id, sender_id, sender_role, body, attachment_url, quick_reply_tag
  ) values (p_thread_id, v_actor, v_role, trim(p_body), p_attachment_url, p_quick_reply_tag)
  returning * into v_message;
  return jsonb_build_object(
    'ok', true, 'message', to_jsonb(v_message)
  );
end;
$$;
revoke all on function public.send_order_chat_message(uuid, text, text, text) from public, anon;
grant execute on function public.send_order_chat_message(uuid, text, text, text) to authenticated;

create or replace function public.mark_order_chat_messages_read(p_thread_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_count integer;
begin
  if v_actor is null or private.order_chat_actor_role(p_thread_id, v_actor) is null then
    raise exception 'chat_participant_required';
  end if;
  update public.order_chat_messages
  set read_at = now()
  where thread_id = p_thread_id and sender_id <> v_actor and read_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.mark_order_chat_messages_read(uuid) from public, anon;
grant execute on function public.mark_order_chat_messages_read(uuid) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.order_chat_messages;
exception
  when duplicate_object then null;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-chat-attachments', 'order-chat-attachments', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
set public = false, file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg','image/png','image/webp'];

create or replace function private.chat_thread_id_from_storage_path(p_name text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;
revoke all on function private.chat_thread_id_from_storage_path(text) from public, anon;
grant execute on function private.chat_thread_id_from_storage_path(text) to authenticated;

drop policy if exists order_chat_attachments_participant_read on storage.objects;
create policy order_chat_attachments_participant_read on storage.objects
  for select to authenticated using (
    bucket_id = 'order-chat-attachments'
    and private.order_chat_actor_role(private.chat_thread_id_from_storage_path(name), (select auth.uid())) is not null
  );
drop policy if exists order_chat_attachments_sender_upload on storage.objects;
create policy order_chat_attachments_sender_upload on storage.objects
  for insert to authenticated with check (
    bucket_id = 'order-chat-attachments'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and private.order_chat_actor_role(private.chat_thread_id_from_storage_path(name), (select auth.uid())) is not null
  );

do $$
begin
  grant select on storage.objects to authenticated;
exception when undefined_table then null;
end;
$$;

create or replace function public.quote_cart(
  p_items jsonb,
  p_route_distance_m integer,
  p_tip_minor bigint default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e jsonb;
  v_qty integer;
  v_req jsonb;
  v_requested integer;
  v_found integer;
  v_unroutable integer;
  v_lines jsonb;
  v_vendors jsonb;
  v_vendor_count integer;
  v_items_total bigint;
  v_volume bigint;
  v_class public.vehicle_class;
  v_base bigint;
  v_batching bigint;
  v_distance_fee bigint;
  v_checkout_fee bigint;
  v_minimum bigint;
  v_threshold bigint;
  v_delivery bigint;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'cart_empty';
  end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'cart_too_large'; end if;
  if p_route_distance_m is null or p_route_distance_m < 0 or p_route_distance_m > 200000 then
    raise exception 'route_distance_required';
  end if;
  if p_tip_minor is null or p_tip_minor < 0 or p_tip_minor > 100000 then raise exception 'invalid_tip'; end if;

  for v_e in select value from jsonb_array_elements(p_items) loop
    v_qty := case when (v_e->>'quantity') ~ '^[0-9]{1,3}$' then (v_e->>'quantity')::integer else 0 end;
    if jsonb_typeof(v_e) <> 'object'
       or coalesce(v_e->>'catalog_item_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_qty not between 1 and 99 then
      raise exception 'invalid_cart_item';
    end if;
  end loop;

  select jsonb_agg(jsonb_build_object('id', g.id, 'qty', g.qty))
    into v_req
  from (
    select (e->>'catalog_item_id')::uuid as id, sum((e->>'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_items) e group by 1
  ) g;
  if exists (select 1 from jsonb_to_recordset(v_req) as r(id uuid, qty integer) where r.qty > 99) then
    raise exception 'invalid_cart_item';
  end if;
  select count(*)::integer into v_requested from jsonb_to_recordset(v_req) as r(id uuid, qty integer);
  select count(*)::integer, (count(*) filter (where v.location is null))::integer
    into v_found, v_unroutable
  from jsonb_to_recordset(v_req) as r(id uuid, qty integer)
  join public.catalog_items ci on ci.id = r.id
  join public.vendors v on v.id = ci.vendor_id
  where ci.is_available and v.status = 'active';
  if v_found <> v_requested then raise exception 'item_unavailable'; end if;
  if v_unroutable > 0 then raise exception 'vendor_not_routable'; end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'catalog_item_id', ci.id, 'vendor_id', ci.vendor_id, 'name', ci.name,
      'quantity', r.qty, 'unit_price_minor', ci.price_minor, 'volume_l', ci.volume_l,
      'line_total_minor', ci.price_minor * r.qty
    ) order by ci.vendor_id, ci.id), '[]'::jsonb),
    sum(ci.price_minor * r.qty)::bigint,
    sum(ci.volume_l::bigint * r.qty)::bigint
  into v_lines, v_items_total, v_volume
  from jsonb_to_recordset(v_req) as r(id uuid, qty integer)
  join public.catalog_items ci on ci.id = r.id;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'vendor_id', s.vendor_id, 'payout_tier', s.payout_tier,
      'commission_rate_bps', s.bps, 'item_subtotal_minor', s.subtotal,
      'commission_minor', (s.subtotal * s.bps + 5000) / 10000,
      'vendor_share_minor', s.subtotal - (s.subtotal * s.bps + 5000) / 10000
    ) order by s.vendor_id), '[]'::jsonb),
    count(*)::integer
  into v_vendors, v_vendor_count
  from (
    select ci.vendor_id, v.payout_tier,
      coalesce(v.custom_commission_rate_bps, public.commission_rate_bps(v.payout_tier)) as bps,
      sum(ci.price_minor * r.qty)::bigint as subtotal
    from jsonb_to_recordset(v_req) as r(id uuid, qty integer)
    join public.catalog_items ci on ci.id = r.id
    join public.vendors v on v.id = ci.vendor_id
    group by ci.vendor_id, v.payout_tier
  ) s;

  select
    coalesce((checkout_fee_rules->>'min_item_subtotal_minor')::bigint, 3000),
    coalesce((checkout_fee_rules->>'small_order_threshold_minor')::bigint, 10000),
    coalesce((checkout_fee_rules->>'small_order_fee_minor')::bigint, 300)
  into v_minimum, v_threshold, v_checkout_fee
  from public.system_config where id = true;
  if v_items_total < v_minimum then raise exception 'minimum_item_subtotal_not_met'; end if;
  if v_items_total >= v_threshold then v_checkout_fee := 0; end if;

  v_class := public.vehicle_class_for_volume(v_volume);
  v_base := public.vehicle_class_base_fee_minor(v_class);
  v_batching := public.pickup_fee_minor(v_vendor_count);
  v_distance_fee := public.distance_fee_minor(p_route_distance_m);
  v_delivery := v_base + v_batching + v_distance_fee + v_checkout_fee;

  return jsonb_build_object(
    'rule_version', '2026-12-v1', 'lines', v_lines, 'vendors', v_vendors,
    'vendor_count', v_vendor_count, 'volume_l', v_volume, 'vehicle_class', v_class,
    'distance_m', p_route_distance_m,
    'distance_bands', jsonb_build_array(
      jsonb_build_object('band', '0-3km', 'rate_minor_per_km', 200, 'meters', least(p_route_distance_m, 3000)),
      jsonb_build_object('band', '3-10km', 'rate_minor_per_km', 400, 'meters', least(greatest(p_route_distance_m - 3000, 0), 7000)),
      jsonb_build_object('band', '10km+', 'rate_minor_per_km', 550, 'meters', greatest(p_route_distance_m - 10000, 0))
    ),
    'items_total_minor', v_items_total,
    'base_fee_minor', v_base + v_checkout_fee,
    'vehicle_base_fee_minor', v_base,
    'checkout_fee_minor', v_checkout_fee,
    'batching_fee_minor', v_batching,
    'distance_fee_minor', v_distance_fee,
    'delivery_fee_minor', v_delivery,
    'tips_minor', p_tip_minor,
    'total_minor', v_items_total + v_delivery + p_tip_minor
  );
end;
$$;

create or replace function private.enforce_checkout_payment_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_items_total bigint;
  v_rules jsonb;
begin
  select financials.items_total_minor, config.checkout_fee_rules
    into v_items_total, v_rules
  from public.order_financials financials
  cross join public.system_config config
  where financials.order_id = new.order_id and config.id = true;
  if v_items_total is null then raise exception 'order_financials_not_found'; end if;
  if v_items_total < coalesce((v_rules->>'min_item_subtotal_minor')::bigint, 3000) then
    raise exception 'minimum_item_subtotal_not_met';
  end if;
  if new.provider::text = 'stitch'
     and v_items_total < coalesce((v_rules->>'card_min_basket_minor')::bigint, 8000) then
    raise exception 'card_minimum_not_met';
  end if;
  return new;
end;
$$;
drop trigger if exists payment_attempt_enforce_checkout_rules on public.payment_attempts;
create trigger payment_attempt_enforce_checkout_rules
before insert on public.payment_attempts
for each row execute function private.enforce_checkout_payment_rules();

alter table public.payout_disbursement_items
  add column if not exists payout_status text not null default 'processing'
    check (payout_status in ('processing', 'paid', 'failed'));
update public.payout_disbursement_items item
set payout_status = case when disbursement.status = 'completed' then 'paid'
  when disbursement.status = 'failed' then 'failed' else 'processing' end
from public.payout_disbursements disbursement
where disbursement.id = item.disbursement_id;
drop index if exists public.payout_items_order_recipient_once;
drop index if exists public.payout_items_booking_recipient_once;
create unique index payout_items_order_recipient_once
  on public.payout_disbursement_items (order_id, recipient_type)
  where order_id is not null and payout_status <> 'failed';
create unique index payout_items_booking_recipient_once
  on public.payout_disbursement_items (booking_id, recipient_type)
  where booking_id is not null and payout_status <> 'failed';

create or replace function public.record_disbursement_provider_state(
  p_disbursement_id uuid,
  p_provider_tx_id text,
  p_status text,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.payout_disbursements%rowtype;
begin
  if v_actor is null or not private.is_unified_control_admin() then
    raise exception 'master_admin_required';
  end if;
  if p_status not in ('processing', 'completed', 'failed')
     or p_action not in ('submit', 'status_check')
     or (p_provider_tx_id is not null and length(p_provider_tx_id) > 32768) then
    raise exception 'invalid_provider_disbursement_state';
  end if;
  select * into v_row
  from public.payout_disbursements
  where id = p_disbursement_id
  for update;
  if not found then raise exception 'disbursement_not_found'; end if;
  if v_row.rail = 'discovery_eft_batch' then raise exception 'provider_rail_required'; end if;
  if v_row.status in ('completed', 'failed') then
    if v_row.status = p_status and v_row.provider_tx_id is not distinct from p_provider_tx_id then
      return jsonb_build_object('ok', true, 'code', 'already_final', 'status', v_row.status);
    end if;
    raise exception 'provider_disbursement_final';
  end if;
  if p_action = 'status_check' and p_provider_tx_id is null then
    raise exception 'provider_reference_required';
  end if;

  update public.payout_disbursements
  set provider_tx_id = coalesce(p_provider_tx_id, provider_tx_id),
      status = p_status,
      bank_reference = case when p_status = 'completed' then coalesce(p_provider_tx_id, provider_tx_id) else bank_reference end,
      settled_at = case when p_status = 'completed' then now() else null end
  where id = p_disbursement_id;
  update public.payout_disbursement_items
  set payout_status = case p_status when 'completed' then 'paid' when 'failed' then 'failed' else 'processing' end
  where disbursement_id = p_disbursement_id;
  update public.vendor_payout_requests request
  set status = case p_status when 'completed' then 'paid' when 'failed' then 'rejected' else 'processing' end
  where request.id in (
    select item.vendor_payout_request_id from public.payout_disbursement_items item
    where item.disbursement_id = p_disbursement_id and item.vendor_payout_request_id is not null
  );
  update public.driver_payout_requests request
  set status = case p_status when 'completed' then 'paid' when 'failed' then 'rejected' else 'processing' end
  where request.id in (
    select item.driver_payout_request_id from public.payout_disbursement_items item
    where item.disbursement_id = p_disbursement_id and item.driver_payout_request_id is not null
  );
  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
  values (
    v_actor,
    'provider_disbursement_' || p_action,
    'payout_disbursement',
    p_disbursement_id::text,
    jsonb_build_object('status', p_status, 'provider_tx_id_present', p_provider_tx_id is not null, 'rail', v_row.rail)
  );
  return jsonb_build_object('ok', true, 'status', p_status, 'id', p_disbursement_id);
end;
$$;
revoke all on function public.record_disbursement_provider_state(uuid, text, text, text) from public, anon;
grant execute on function public.record_disbursement_provider_state(uuid, text, text, text) to authenticated;

create table if not exists public.wallet_credit_requests (
  reference text primary key,
  user_id uuid not null references auth.users (id) on delete restrict,
  entry_type text not null check (entry_type in ('credit_topup', 'credit_refund', 'credit_referral')),
  amount_minor bigint not null check (amount_minor > 0),
  transaction_id uuid not null references public.payment_transactions (id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.wallet_credit_requests enable row level security;
alter table public.wallet_credit_requests force row level security;
revoke all on public.wallet_credit_requests from public, anon, authenticated;
grant all on public.wallet_credit_requests to service_role;

create or replace function public.apply_wallet_credit(
  p_user_id uuid,
  p_amount_minor bigint,
  p_entry_type text,
  p_reference text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance bigint;
  v_credit public.wallet_credit_requests%rowtype;
  v_transaction_id uuid;
  v_transaction_reference text;
  v_inserted integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not private.is_unified_control_admin() then
    raise exception 'master_admin_required';
  end if;
  if p_user_id is null or p_amount_minor is null or p_amount_minor <= 0
     or p_entry_type not in ('credit_topup', 'credit_refund', 'credit_referral')
     or p_reference is null or length(trim(p_reference)) not between 1 and 200
     or p_description is null or length(trim(p_description)) not between 1 and 300 then
    raise exception 'invalid_wallet_credit';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_reference, 0));
  select * into v_credit from public.wallet_credit_requests
  where reference = trim(p_reference) for update;
  if found then
    if v_credit.user_id <> p_user_id or v_credit.amount_minor <> p_amount_minor or v_credit.entry_type <> p_entry_type then
      raise exception 'wallet_credit_idempotency_conflict';
    end if;
    select wallet_balance_minor into v_balance from public.profiles where id = p_user_id;
    return jsonb_build_object('ok', true, 'code', 'already_applied', 'balance_after_minor', v_balance);
  end if;

  select wallet_balance_minor into v_balance
  from public.profiles where id = p_user_id for update;
  if not found then raise exception 'wallet_profile_not_found'; end if;
  v_transaction_reference := 'WALLET-CREDIT-' || encode(
    extensions.digest(convert_to(p_user_id::text || ':' || p_entry_type || ':' || trim(p_reference), 'UTF8'), 'sha256'),
    'hex'
  );
  insert into public.payment_transactions (
    reference, user_id, provider, rail, amount_minor, currency, status, paid_at, released_at
  ) values (
    v_transaction_reference, p_user_id, 'wallet', 'wallet', p_amount_minor, 'ZAR', 'released', now(), now()
  )
  on conflict (reference) do nothing
  returning id into v_transaction_id;
  if v_transaction_id is null then
    select id into v_transaction_id from public.payment_transactions
    where reference = v_transaction_reference and user_id = p_user_id;
    if not found then raise exception 'wallet_credit_transaction_conflict'; end if;
  end if;
  insert into public.wallet_credit_requests (reference, user_id, entry_type, amount_minor, transaction_id)
  values (trim(p_reference), p_user_id, p_entry_type, p_amount_minor, v_transaction_id)
  on conflict (reference) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    select * into v_credit from public.wallet_credit_requests
    where reference = trim(p_reference) for update;
    if v_credit.user_id <> p_user_id or v_credit.amount_minor <> p_amount_minor or v_credit.entry_type <> p_entry_type then
      raise exception 'wallet_credit_idempotency_conflict';
    end if;
    return jsonb_build_object('ok', true, 'code', 'already_applied', 'balance_after_minor', v_balance);
  end if;
  update public.profiles
  set wallet_balance_minor = wallet_balance_minor + p_amount_minor
  where id = p_user_id
  returning wallet_balance_minor into v_balance;
  insert into public.wallet_ledger (
    user_id, transaction_id, entry_type, amount_minor, balance_after_minor, description
  ) values (
    p_user_id, v_transaction_id, p_entry_type, p_amount_minor, v_balance, trim(p_description)
  );
  if auth.uid() is not null then
    insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
    values (
      auth.uid(),
      'wallet_credit_' || p_entry_type,
      'profile',
      p_user_id::text,
      jsonb_build_object('amount_minor', p_amount_minor, 'reference', trim(p_reference))
    );
  end if;
  return jsonb_build_object('ok', true, 'code', 'applied', 'balance_after_minor', v_balance);
end;
$$;
revoke all on function public.apply_wallet_credit(uuid, bigint, text, text, text) from public, anon;
grant execute on function public.apply_wallet_credit(uuid, bigint, text, text, text) to authenticated, service_role;

create or replace function public.admin_refund_payment_to_wallet(
  p_transaction_id uuid,
  p_amount_minor bigint,
  p_reference text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_payment public.payment_transactions%rowtype;
  v_refunded bigint;
  v_credit jsonb;
  v_prefix text;
begin
  if v_actor is null or not private.is_unified_control_admin() then raise exception 'master_admin_required'; end if;
  if p_transaction_id is null or p_amount_minor is null or p_amount_minor <= 0
     or p_reference is null or length(trim(p_reference)) > 200
     or p_description is null or length(trim(p_description)) not between 1 and 300 then
    raise exception 'invalid_refund';
  end if;
  select * into v_payment from public.payment_transactions
  where id = p_transaction_id for update;
  if not found or v_payment.status not in ('paid_escrow', 'released', 'refunded') then
    raise exception 'payment_not_refundable';
  end if;
  v_prefix := 'PAYMENT-REFUND:' || p_transaction_id::text || ':';
  if trim(p_reference) !~ ('^PAYMENT-REFUND:' || p_transaction_id::text || ':[A-Za-z0-9._-]{1,100}$') then
    raise exception 'invalid_refund_reference';
  end if;
  select coalesce(sum(amount_minor), 0) into v_refunded
  from public.wallet_credit_requests where left(reference, length(v_prefix)) = v_prefix;
  if p_amount_minor > (v_payment.amount_minor + v_payment.wallet_applied_minor - v_refunded) then
    raise exception 'refund_exceeds_paid_total';
  end if;
  v_credit := public.apply_wallet_credit(
    v_payment.user_id, p_amount_minor, 'credit_refund', trim(p_reference), trim(p_description)
  );
  select coalesce(sum(amount_minor), 0) into v_refunded
  from public.wallet_credit_requests where left(reference, length(v_prefix)) = v_prefix;
  if v_refunded >= v_payment.amount_minor + v_payment.wallet_applied_minor then
    update public.payment_transactions set status = 'refunded' where id = p_transaction_id;
  end if;
  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
  values (v_actor, 'payment_refund_wallet', 'payment_transaction', p_transaction_id::text,
    jsonb_build_object('amount_minor', p_amount_minor, 'reference', trim(p_reference)));
  return jsonb_build_object('ok', true, 'credit', v_credit, 'refunded_minor', v_refunded);
end;
$$;
revoke all on function public.admin_refund_payment_to_wallet(uuid, bigint, text, text) from public, anon;
grant execute on function public.admin_refund_payment_to_wallet(uuid, bigint, text, text) to authenticated;

create or replace function public.admin_payout_recipient_contact(
  p_recipient_type text,
  p_recipient_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
  v_email text;
  v_phone text;
begin
  if auth.uid() is null or not private.is_unified_control_admin() then
    raise exception 'master_admin_required';
  end if;
  if p_recipient_type = 'vendor' then
    select owner_id into v_owner_id from public.vendors where id = p_recipient_id;
  elsif p_recipient_type = 'driver' then
    select profile_id into v_owner_id from public.driver_profiles where profile_id = p_recipient_id;
  else
    raise exception 'invalid_recipient_type';
  end if;
  if v_owner_id is null then raise exception 'recipient_not_found'; end if;
  select email, phone into v_email, v_phone from auth.users where id = v_owner_id;
  return jsonb_strip_nulls(jsonb_build_object('email', v_email, 'phone', v_phone));
end;
$$;
revoke all on function public.admin_payout_recipient_contact(text, uuid) from public, anon;
grant execute on function public.admin_payout_recipient_contact(text, uuid) to authenticated;

alter table public.order_financials
  add column if not exists gateway_fee_minor bigint not null default 0
    check (gateway_fee_minor >= 0),
  add column if not exists gateway_fee_rail text;
alter table public.order_financials
  drop constraint if exists order_financials_gateway_fee_rail_check;
alter table public.order_financials
  add constraint order_financials_gateway_fee_rail_check
  check (gateway_fee_rail is null or gateway_fee_rail in (
    'ozow:instant_eft', 'ozow:payshap', 'ozow:capitec_pay', 'stitch:card'
  ));

create or replace function public.apply_checkout_gateway_fee(
  p_order_id uuid,
  p_user_id uuid,
  p_provider text,
  p_rail text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_financials public.order_financials%rowtype;
  v_transaction public.payment_transactions%rowtype;
  v_rules jsonb;
  v_minimum bigint;
  v_card_minimum bigint;
  v_fee bigint;
  v_total bigint;
  v_rail_key text;
begin
  if auth.role() <> 'service_role' then raise exception 'service_role_required'; end if;
  if p_order_id is null or p_user_id is null
     or p_provider not in ('ozow', 'stitch')
     or (p_provider = 'ozow' and p_rail not in ('instant_eft', 'payshap', 'capitec_pay'))
     or (p_provider = 'stitch' and p_rail <> 'card') then
    raise exception 'invalid_checkout_payment_rail';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.customer_id <> p_user_id then raise exception 'order_not_payable'; end if;
  select * into v_financials from public.order_financials where order_id = p_order_id for update;
  if not found then raise exception 'order_financials_not_found'; end if;
  select checkout_fee_rules into v_rules from public.system_config where id = true;
  v_minimum := coalesce((v_rules->>'min_item_subtotal_minor')::bigint, 3000);
  v_card_minimum := coalesce((v_rules->>'card_min_basket_minor')::bigint, 8000);
  if v_financials.items_total_minor < v_minimum then raise exception 'minimum_item_subtotal_not_met'; end if;
  if p_provider = 'stitch' and v_financials.items_total_minor < v_card_minimum then
    raise exception 'card_minimum_not_met';
  end if;
  v_rail_key := p_provider || ':' || p_rail;
  if v_financials.gateway_fee_rail is not null then
    if v_financials.gateway_fee_rail <> v_rail_key then raise exception 'checkout_fee_conflict'; end if;
    return jsonb_build_object(
      'gateway_fee_minor', v_financials.gateway_fee_minor,
      'total_minor', v_financials.total_paid_minor,
      'code', 'already_applied'
    );
  end if;
  v_fee := case when p_provider = 'ozow'
    then greatest(100, floor((v_financials.total_paid_minor * 150 + 5000) / 10000)::bigint)
    else 0 end;
  v_total := v_financials.total_paid_minor + v_fee;
  update public.order_financials
  set gateway_fee_minor = v_fee,
      gateway_fee_rail = v_rail_key,
      total_paid_minor = v_total,
      pricing_snapshot = pricing_snapshot || jsonb_build_object(
        'gateway_processing_fee_minor', v_fee,
        'gateway_processing_fee_rate_bps', case when v_fee > 0 then 150 else 0 end,
        'gateway_processing_fee_min_minor', case when v_fee > 0 then 100 else 0 end,
        'gateway_processing_rail', v_rail_key
      )
  where order_id = p_order_id;
  select * into v_transaction from public.payment_transactions
  where order_id = p_order_id and status in ('initiated', 'pending_redirect')
  order by created_at, id limit 1 for update;
  if not found then raise exception 'payment_transaction_not_found'; end if;
  update public.payment_transactions
  set amount_minor = greatest(v_total - wallet_applied_minor, 0),
      rail = p_rail
  where id = v_transaction.id;
  update public.payment_attempts
  set amount_minor = greatest(v_total - v_transaction.wallet_applied_minor, 0)
  where order_id = p_order_id and provider_reference = v_transaction.reference
    and status::text in ('pending', 'processing');
  return jsonb_build_object('gateway_fee_minor', v_fee, 'total_minor', v_total, 'code', 'applied');
end;
$$;
revoke all on function public.apply_checkout_gateway_fee(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.apply_checkout_gateway_fee(uuid, uuid, text, text) to service_role;

create or replace function public.admin_apply_control(
  p_action text,
  p_target_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_result jsonb := '{}'::jsonb;
  v_mode text;
  v_value text;
  v_rate integer;
  v_driver_id uuid;
begin
  if v_actor is null or not private.is_unified_control_admin() then
    raise exception 'master_admin_required';
  end if;
  if jsonb_typeof(coalesce(p_payload, '{}'::jsonb)) <> 'object'
     or octet_length(coalesce(p_payload, '{}'::jsonb)::text) > 8192 then
    raise exception 'invalid_admin_payload';
  end if;

  case p_action
    when 'set_platform_mode' then
      v_mode := p_payload->>'mode';
      if v_mode not in ('PRODUCTION_LIVE', 'MAINTENANCE_LOCK') then raise exception 'invalid_platform_mode'; end if;
      update public.system_config set platform_mode = v_mode where id = true;
      v_result := jsonb_build_object('platform_mode', v_mode);
    when 'set_active_zones' then
      if jsonb_typeof(p_payload->'zones') is distinct from 'array'
         or jsonb_array_length(p_payload->'zones') > 100 then raise exception 'invalid_active_zones'; end if;
      update public.system_config set active_zones = p_payload->'zones' where id = true;
      v_result := jsonb_build_object('active_zones', p_payload->'zones');
    when 'set_surge_caps' then
      if jsonb_typeof(p_payload->'surge_caps') is distinct from 'object' then raise exception 'invalid_surge_caps'; end if;
      update public.system_config set surge_caps = p_payload->'surge_caps' where id = true;
      v_result := jsonb_build_object('surge_caps', p_payload->'surge_caps');
    when 'set_checkout_fee_rules' then
      if jsonb_typeof(p_payload->'rules') is distinct from 'object'
         or coalesce((p_payload->'rules'->>'min_item_subtotal_minor')::bigint, 0) < 0
         or coalesce((p_payload->'rules'->>'small_order_threshold_minor')::bigint, 0) < 0
         or coalesce((p_payload->'rules'->>'small_order_fee_minor')::bigint, 0) < 0
         or coalesce((p_payload->'rules'->>'card_min_basket_minor')::bigint, 0) < 0 then
        raise exception 'invalid_checkout_fee_rules';
      end if;
      update public.system_config set checkout_fee_rules = p_payload->'rules' where id = true;
      v_result := jsonb_build_object('checkout_fee_rules', p_payload->'rules');
    when 'set_payout_fee_schedule' then
      if jsonb_typeof(p_payload->'schedule') is distinct from 'object'
         or coalesce((p_payload->'schedule'->>'min_withdrawal_minor')::bigint, 0) < 5000
         or coalesce((p_payload->'schedule'->>'ob4b_sb_batch_fee_minor')::bigint,
                     (p_payload->'schedule'->>'scheduled_batch_fee_minor')::bigint, -1) < 0
         or coalesce((p_payload->'schedule'->>'ob4b_interbank_batch_fee_minor')::bigint, -1) < 0
         or coalesce((p_payload->'schedule'->>'instant_payshap_rtc_fee_minor')::bigint,
                     (p_payload->'schedule'->>'instant_rtc_fee_minor')::bigint, -1) < 0
         or coalesce((p_payload->'schedule'->>'instant_ozow_stitch_fee_minor')::bigint,
                     (p_payload->'schedule'->>'instant_stitch_fee_minor')::bigint, -1) < 0
         or coalesce((p_payload->'schedule'->>'restock_float_fee_minor')::bigint, 0) < 0 then
        raise exception 'invalid_payout_fee_schedule';
      end if;
      update public.system_config set payout_fee_schedule = p_payload->'schedule' where id = true;
      v_result := jsonb_build_object('payout_fee_schedule', p_payload->'schedule');
    when 'set_emergency_banner' then
      if jsonb_typeof(p_payload->'banner') is distinct from 'object'
         or jsonb_typeof(p_payload->'banner'->'enabled') is distinct from 'boolean'
         or length(coalesce(p_payload->'banner'->>'message', '')) > 300 then
        raise exception 'invalid_emergency_banner';
      end if;
      update public.system_config set emergency_banner = p_payload->'banner' where id = true;
      v_result := jsonb_build_object('emergency_banner', p_payload->'banner');
    when 'toggle_vendor_featured' then
      if p_target_id is null or jsonb_typeof(p_payload->'is_featured') is distinct from 'boolean' then
        raise exception 'invalid_vendor_featured_update';
      end if;
      update public.vendors set is_featured = (p_payload->>'is_featured')::boolean where id = p_target_id;
      if not found then raise exception 'vendor_not_found'; end if;
      v_result := jsonb_build_object('vendor_id', p_target_id, 'is_featured', (p_payload->>'is_featured')::boolean);
    when 'vendor_status' then
      v_value := p_payload->>'status';
      if p_target_id is null or v_value not in ('pending', 'active', 'suspended') then raise exception 'invalid_vendor_status'; end if;
      update public.vendors set status = v_value::public.vendor_status where id = p_target_id;
      if not found then raise exception 'vendor_not_found'; end if;
      v_result := jsonb_build_object('vendor_id', p_target_id, 'status', v_value);
    when 'vendor_type' then
      v_value := p_payload->>'vendor_type';
      if p_target_id is null or v_value not in ('retail', 'service', 'hybrid') then raise exception 'invalid_vendor_type'; end if;
      update public.vendors set vendor_type = v_value where id = p_target_id;
      if not found then raise exception 'vendor_not_found'; end if;
      v_result := jsonb_build_object('vendor_id', p_target_id, 'vendor_type', v_value);
    when 'vendor_operational_status' then
      v_value := p_payload->>'operational_status';
      if p_target_id is null or v_value not in ('open', 'paused', 'closed') then raise exception 'invalid_vendor_operational_status'; end if;
      update public.vendors set operational_status = v_value where id = p_target_id;
      if not found then raise exception 'vendor_not_found'; end if;
      v_result := jsonb_build_object('vendor_id', p_target_id, 'operational_status', v_value);
    when 'vendor_verified_pro' then
      if p_target_id is null or jsonb_typeof(p_payload->'verified') is distinct from 'boolean' then raise exception 'invalid_verified_badge'; end if;
      update public.vendors set verified_pro_badge = (p_payload->>'verified')::boolean where id = p_target_id;
      if not found then raise exception 'vendor_not_found'; end if;
      v_result := jsonb_build_object('vendor_id', p_target_id, 'verified_pro_badge', (p_payload->>'verified')::boolean);
    when 'vendor_commission' then
      v_rate := (p_payload->>'rate_bps')::integer;
      if p_target_id is null or v_rate not between 0 and 10000 then raise exception 'invalid_commission_rate'; end if;
      update public.vendors set custom_commission_rate_bps = v_rate where id = p_target_id;
      if not found then raise exception 'vendor_not_found'; end if;
      v_result := jsonb_build_object('vendor_id', p_target_id, 'custom_commission_rate_bps', v_rate);
    when 'vendor_payout_hold' then
      if p_target_id is null or jsonb_typeof(p_payload->'held') is distinct from 'boolean' then raise exception 'invalid_payout_hold'; end if;
      update public.vendors set payout_hold = (p_payload->>'held')::boolean where id = p_target_id;
      if not found then raise exception 'vendor_not_found'; end if;
      v_result := jsonb_build_object('vendor_id', p_target_id, 'payout_hold', (p_payload->>'held')::boolean);
    when 'catalog_moderation' then
      v_value := p_payload->>'moderation_status';
      if p_target_id is null or v_value not in ('visible', 'hidden') then raise exception 'invalid_catalog_moderation'; end if;
      update public.catalog_items set moderation_status = v_value where id = p_target_id;
      if not found then raise exception 'catalog_item_not_found'; end if;
      v_result := jsonb_build_object('catalog_item_id', p_target_id, 'moderation_status', v_value);
    when 'driver_verification' then
      if p_target_id is null
         or jsonb_typeof(p_payload->'is_verified') is distinct from 'boolean'
         or jsonb_typeof(p_payload->'license_verified') is distinct from 'boolean'
         or jsonb_typeof(p_payload->'disc_verified') is distinct from 'boolean'
         or jsonb_typeof(p_payload->'thermal_bag_verified') is distinct from 'boolean' then
        raise exception 'invalid_driver_verification';
      end if;
      update public.driver_profiles
      set is_verified = (p_payload->>'is_verified')::boolean,
          license_verified = (p_payload->>'license_verified')::boolean,
          disc_verified = (p_payload->>'disc_verified')::boolean,
          thermal_bag_verified = (p_payload->>'thermal_bag_verified')::boolean,
          verified_courier_badge = (p_payload->>'is_verified')::boolean
            and (p_payload->>'license_verified')::boolean
            and (p_payload->>'disc_verified')::boolean
            and (p_payload->>'thermal_bag_verified')::boolean
      where profile_id = p_target_id;
      if not found then raise exception 'driver_not_found'; end if;
      v_result := jsonb_build_object('driver_id', p_target_id, 'is_verified', (p_payload->>'is_verified')::boolean);
    when 'driver_suspension' then
      if p_target_id is null or jsonb_typeof(p_payload->'suspended') is distinct from 'boolean' then raise exception 'invalid_driver_suspension'; end if;
      update public.driver_profiles
      set is_suspended = (p_payload->>'suspended')::boolean,
          is_online = case when (p_payload->>'suspended')::boolean then false else is_online end,
          duty_status = case when (p_payload->>'suspended')::boolean then 'offline' else duty_status end
      where profile_id = p_target_id;
      if not found then raise exception 'driver_not_found'; end if;
      v_result := jsonb_build_object('driver_id', p_target_id, 'is_suspended', (p_payload->>'suspended')::boolean);
    when 'driver_payout_hold' then
      if p_target_id is null or jsonb_typeof(p_payload->'held') is distinct from 'boolean' then raise exception 'invalid_payout_hold'; end if;
      update public.driver_profiles set payout_hold = (p_payload->>'held')::boolean where profile_id = p_target_id;
      if not found then raise exception 'driver_not_found'; end if;
      v_result := jsonb_build_object('driver_id', p_target_id, 'payout_hold', (p_payload->>'held')::boolean);
    when 'driver_payout_decision' then
      v_value := p_payload->>'decision';
      if p_target_id is null or v_value not in ('approve', 'reject') then raise exception 'invalid_payout_decision'; end if;
      if v_value = 'approve' then
        update public.driver_payout_requests set admin_approved_at = coalesce(admin_approved_at, now())
        where id = p_target_id and status = 'requested';
      else
        update public.driver_payout_requests set status = 'rejected'
        where id = p_target_id and status = 'requested';
      end if;
      if not found then raise exception 'payout_request_not_found'; end if;
      v_result := jsonb_build_object('payout_request_id', p_target_id, 'decision', v_value);
    when 'driver_incident_resolve' then
      v_value := p_payload->>'resolution';
      if p_target_id is null or v_value not in ('resolved', 'dismissed') then raise exception 'invalid_incident_resolution'; end if;
      update public.driver_incident_reports set status = v_value where id = p_target_id and status = 'open';
      if not found then raise exception 'incident_not_open'; end if;
      v_result := jsonb_build_object('incident_id', p_target_id, 'status', v_value);
    when 'driver_reassign_order' then
      v_driver_id := (p_payload->>'driver_id')::uuid;
      if p_target_id is null or v_driver_id is null
         or not exists (select 1 from public.driver_profiles where profile_id = v_driver_id and is_verified and not is_suspended) then
        raise exception 'invalid_dispatch_reassignment';
      end if;
      update public.orders
      set assigned_driver_id = v_driver_id
      where id = p_target_id and status::text not in ('completed', 'cancelled');
      if not found then raise exception 'order_not_reassignable'; end if;
      v_result := jsonb_build_object('order_id', p_target_id, 'driver_id', v_driver_id);
    when 'escrow_release_order' then
      if p_target_id is null
         or not exists (
           select 1 from public.orders order_row
           where order_row.id = p_target_id and order_row.status::text = 'completed'
             and exists (select 1 from public.ledger_entries entry
               where entry.order_id = order_row.id
                 and entry.idempotency_key = 'order:' || order_row.id::text || ':completion:escrow_debit')
             and not exists (select 1 from public.disputes dispute
               where dispute.order_id = order_row.id and dispute.status in ('open', 'under_review'))
         ) then raise exception 'escrow_release_checks_failed'; end if;
      update public.payment_transactions
      set status = 'released', released_at = coalesce(released_at, now())
      where order_id = p_target_id and status = 'paid_escrow';
      if not found then raise exception 'escrow_not_releasable'; end if;
      v_result := jsonb_build_object('order_id', p_target_id, 'status', 'released');
    when 'escrow_release_booking' then
      if p_target_id is null
         or not exists (
           select 1 from public.service_bookings booking
           where booking.id = p_target_id and booking.status = 'completed'
             and booking.completion_pin_hash is null
             and not booking.payout_hold
             and not exists (select 1 from public.order_disputes_and_reviews dispute
               where dispute.booking_id = booking.id and dispute.issue_type is not null
                 and dispute.resolution_status = 'open')
         ) then raise exception 'booking_escrow_release_checks_failed'; end if;
      update public.payment_transactions
      set status = 'released', released_at = coalesce(released_at, now())
      where booking_id = p_target_id and status = 'paid_escrow';
      if not found then raise exception 'booking_escrow_not_releasable'; end if;
      v_result := jsonb_build_object('booking_id', p_target_id, 'status', 'released');
    when 'review_moderation' then
      v_value := p_payload->>'moderation_status';
      if p_target_id is null or v_value not in ('visible', 'hidden') then raise exception 'invalid_review_moderation'; end if;
      update public.order_disputes_and_reviews set moderation_status = v_value
      where id = p_target_id and issue_type is null;
      if not found then raise exception 'review_not_found'; end if;
      v_result := jsonb_build_object('review_id', p_target_id, 'moderation_status', v_value);
    when 'popia_deletion_decision' then
      v_value := p_payload->>'status';
      if p_target_id is null or v_value not in ('approved', 'rejected') then raise exception 'invalid_popia_decision'; end if;
      update public.account_deletion_requests set status = v_value
      where id = p_target_id and status = 'pending';
      if not found then raise exception 'popia_request_not_pending'; end if;
      v_result := jsonb_build_object('request_id', p_target_id, 'status', v_value);
    else
      raise exception 'unsupported_admin_action';
  end case;

  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
  values (
    v_actor,
    p_action,
    coalesce(p_payload->>'target_type', 'admin_control'),
    coalesce(p_target_id::text, 'system_config'),
    jsonb_build_object('result', v_result)
  );
  return jsonb_build_object('ok', true, 'result', v_result);
end;
$$;
revoke all on function public.admin_apply_control(text, uuid, jsonb) from public, anon;
grant execute on function public.admin_apply_control(text, uuid, jsonb) to authenticated;

create or replace function public.admin_resolve_dispute(
  p_dispute_id uuid,
  p_action text,
  p_amount_minor bigint default 0,
  p_reference text default null,
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_dispute public.order_disputes_and_reviews%rowtype;
  v_credit jsonb;
  v_max_refund bigint;
begin
  if v_actor is null or not private.is_unified_control_admin() then raise exception 'master_admin_required'; end if;
  if p_dispute_id is null or p_action not in ('refund_wallet', 'dismiss') then raise exception 'invalid_dispute_action'; end if;
  select * into v_dispute from public.order_disputes_and_reviews
  where id = p_dispute_id and issue_type is not null for update;
  if not found or v_dispute.resolution_status <> 'open' then raise exception 'dispute_not_open'; end if;
  if p_action = 'refund_wallet' then
    if p_amount_minor is null or p_amount_minor <= 0
       or p_reference is distinct from ('GIN-DISPUTE-REFUND:' || p_dispute_id::text) then
      raise exception 'invalid_refund_amount';
    end if;
    if v_dispute.order_id is not null then
      select total_paid_minor into v_max_refund from public.order_financials where order_id = v_dispute.order_id;
    else
      select total_minor into v_max_refund from public.service_bookings where id = v_dispute.booking_id;
    end if;
    if v_max_refund is null or p_amount_minor > v_max_refund then raise exception 'refund_exceeds_paid_total'; end if;
    v_credit := public.apply_wallet_credit(
      v_dispute.buyer_id,
      p_amount_minor,
      'credit_refund',
      p_reference,
      coalesce(nullif(trim(p_description), ''), 'Approved dispute refund')
    );
    update public.order_disputes_and_reviews set resolution_status = 'resolved_customer' where id = p_dispute_id;
  else
    update public.order_disputes_and_reviews set resolution_status = 'dismissed' where id = p_dispute_id;
  end if;
  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
  values (
    v_actor,
    'dispute_' || p_action,
    'order_dispute',
    p_dispute_id::text,
    jsonb_build_object('wallet_credit', case when p_action = 'refund_wallet' then v_credit else null end)
  );
  return jsonb_build_object('ok', true, 'action', p_action, 'wallet_credit', v_credit);
end;
$$;
revoke all on function public.admin_resolve_dispute(uuid, text, bigint, text, text) from public, anon;
grant execute on function public.admin_resolve_dispute(uuid, text, bigint, text, text) to authenticated;

create or replace function public.admin_control_queue(p_domain text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not private.is_unified_control_admin() then raise exception 'master_admin_required'; end if;
  case p_domain
    when 'vendors' then
      return jsonb_build_object(
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', v.id, 'display_name', v.display_name, 'status', v.status,
            'vendor_type', v.vendor_type, 'operational_status', v.operational_status,
            'verified_pro_badge', v.verified_pro_badge, 'is_featured', v.is_featured,
            'payout_hold', v.payout_hold, 'custom_commission_rate_bps', v.custom_commission_rate_bps
          ) order by v.created_at desc)
          from (select * from public.vendors order by created_at desc limit 200) v
        ), '[]'::jsonb),
        'catalog_items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', item.id, 'vendor_id', item.vendor_id, 'name', item.name,
            'is_available', item.is_available, 'moderation_status', item.moderation_status
          ) order by item.created_at desc)
          from (select * from public.catalog_items order by created_at desc limit 200) item
        ), '[]'::jsonb)
      );
    when 'drivers' then
      return jsonb_build_object(
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'driver_id', d.profile_id, 'display_name', p.display_name,
            'is_verified', d.is_verified, 'license_verified', d.license_verified,
            'disc_verified', d.disc_verified, 'thermal_bag_verified', d.thermal_bag_verified,
            'verified_courier_badge', d.verified_courier_badge, 'is_suspended', d.is_suspended,
            'payout_hold', d.payout_hold, 'is_online', d.is_online, 'duty_status', d.duty_status
          ) order by d.created_at desc)
          from (select * from public.driver_profiles order by created_at desc limit 200) d
          join public.profiles p on p.id = d.profile_id
        ), '[]'::jsonb),
        'incidents', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', incident.id, 'driver_id', incident.driver_id, 'order_id', incident.order_id,
            'incident_type', incident.incident_type, 'notes', incident.notes, 'status', incident.status,
            'created_at', incident.created_at
          ) order by incident.created_at desc)
          from (select * from public.driver_incident_reports where status = 'open' order by created_at desc limit 200) incident
        ), '[]'::jsonb),
        'active_orders', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', order_row.id, 'customer_id', order_row.customer_id,
            'assigned_driver_id', order_row.assigned_driver_id, 'status', order_row.status
          ) order by order_row.created_at desc)
          from (select * from public.orders where status::text not in ('completed', 'cancelled')
            order by created_at desc limit 200) order_row
        ), '[]'::jsonb)
      );
    when 'escrow' then
      return jsonb_build_object('items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', transaction.id, 'reference', transaction.reference,
          'order_id', transaction.order_id, 'booking_id', transaction.booking_id,
          'user_id', transaction.user_id, 'amount_minor', transaction.amount_minor,
          'wallet_applied_minor', transaction.wallet_applied_minor, 'status', transaction.status,
          'provider', transaction.provider, 'rail', transaction.rail, 'created_at', transaction.created_at
        ) order by transaction.created_at desc)
        from (select * from public.payment_transactions where status = 'paid_escrow' order by created_at desc limit 200) transaction
      ), '[]'::jsonb));
    when 'disputes' then
      return jsonb_build_object(
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', dispute.id, 'order_id', dispute.order_id, 'booking_id', dispute.booking_id,
            'buyer_id', dispute.buyer_id, 'issue_type', dispute.issue_type,
            'review_comment', dispute.review_comment, 'evidence_urls', dispute.evidence_urls,
            'resolution_status', dispute.resolution_status, 'created_at', dispute.created_at
          ) order by dispute.created_at desc)
          from (select * from public.order_disputes_and_reviews where issue_type is not null
            and resolution_status = 'open' order by created_at desc limit 200) dispute
        ), '[]'::jsonb),
        'deletion_requests', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', request.id, 'user_id', request.user_id, 'reason', request.reason,
            'status', request.status, 'requested_at', request.requested_at
          ) order by request.requested_at)
          from (select * from public.account_deletion_requests where status = 'pending'
            order by requested_at limit 200) request
        ), '[]'::jsonb),
        'reviews', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', review.id, 'buyer_id', review.buyer_id, 'vendor_id', review.vendor_id,
            'order_id', review.order_id, 'booking_id', review.booking_id,
            'review_comment', review.review_comment, 'moderation_status', review.moderation_status,
            'created_at', review.created_at
          ) order by review.created_at desc)
          from (select * from public.order_disputes_and_reviews where issue_type is null
            order by created_at desc limit 200) review
        ), '[]'::jsonb)
      );
    else
      raise exception 'invalid_admin_queue';
  end case;
end;
$$;
revoke all on function public.admin_control_queue(text) from public, anon;
grant execute on function public.admin_control_queue(text) to authenticated;

create or replace function public.admin_popia_export(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_export jsonb;
  v_email text;
  v_phone text;
begin
  if auth.uid() is null or not private.is_unified_control_admin() then raise exception 'master_admin_required'; end if;
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'profile_not_found';
  end if;
  select email, phone into v_email, v_phone from auth.users where id = p_user_id;
  select jsonb_build_object(
    'profile', (select to_jsonb(profile) from public.profiles profile where profile.id = p_user_id),
    'contact', jsonb_strip_nulls(jsonb_build_object('email', v_email, 'phone', v_phone)),
    'addresses', coalesce((select jsonb_agg(to_jsonb(address) order by address.created_at)
      from public.buyer_addresses address where address.user_id = p_user_id), '[]'::jsonb),
    'favorites_and_lists', coalesce((select jsonb_agg(to_jsonb(saved_list) order by saved_list.created_at)
      from public.buyer_favorites_and_lists saved_list where saved_list.user_id = p_user_id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
      'id', payment.id, 'reference', payment.reference, 'order_id', payment.order_id,
      'booking_id', payment.booking_id, 'amount_minor', payment.amount_minor,
      'currency', payment.currency, 'status', payment.status, 'created_at', payment.created_at
    ) order by payment.created_at)
      from public.payment_transactions payment where payment.user_id = p_user_id), '[]'::jsonb),
    'wallet_ledger', coalesce((select jsonb_agg(jsonb_build_object(
      'entry_type', entry.entry_type, 'amount_minor', entry.amount_minor,
      'balance_after_minor', entry.balance_after_minor, 'description', entry.description,
      'created_at', entry.created_at
    ) order by entry.created_at)
      from public.wallet_ledger entry where entry.user_id = p_user_id), '[]'::jsonb)
  ) into v_export;
  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, metadata)
  values (auth.uid(), 'popia_export', 'profile', p_user_id::text, '{"exported":true}'::jsonb);
  return v_export;
end;
$$;
revoke all on function public.admin_popia_export(uuid) from public, anon;
grant execute on function public.admin_popia_export(uuid) to authenticated;

create or replace function public.admin_rls_integrity()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null or not private.is_unified_control_admin() then raise exception 'master_admin_required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'table_name', expected.table_name,
    'exists', relation.oid is not null,
    'rls_enabled', coalesce(relation.relrowsecurity, false),
    'rls_forced', coalesce(relation.relforcerowsecurity, false),
    'has_policy', exists (
      select 1 from pg_policy policy_row where policy_row.polrelid = relation.oid
    )
  ) order by expected.table_name), '[]'::jsonb)
  into v_result
  from unnest(array[
    'payment_transactions', 'wallet_ledger', 'vendor_payout_requests',
    'driver_payout_requests', 'payout_disbursements', 'payout_disbursement_items',
    'admin_audit_logs', 'order_chat_threads', 'order_chat_messages',
    'service_bookings', 'buyer_addresses', 'buyer_favorites_and_lists'
  ]) as expected(table_name)
  left join pg_namespace namespace_row on namespace_row.nspname = 'public'
  left join pg_class relation on relation.relname = expected.table_name
    and relation.relnamespace = namespace_row.oid;
  return jsonb_build_object('tables', v_result);
end;
$$;
revoke all on function public.admin_rls_integrity() from public, anon;
grant execute on function public.admin_rls_integrity() to authenticated;
