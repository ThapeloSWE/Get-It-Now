-- Production-only platform mode and additive payment/wallet primitives.

alter table public.orders
  add column if not exists checkout_preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(checkout_preferences) = 'object');
alter table public.order_items
  add column if not exists kitchen_note text
    check (kitchen_note is null or length(kitchen_note) <= 500);
alter table public.order_items
  add column if not exists substitution_rule text not null default 'contact_first'
    check (substitution_rule in ('contact_first', 'closest_match', 'auto_refund'));

alter table public.system_config
  alter column platform_mode set default 'PRODUCTION_LIVE';

insert into public.system_config (id, platform_mode)
values (true, 'PRODUCTION_LIVE')
on conflict (id) do update
set platform_mode = excluded.platform_mode;

alter table public.system_config
  drop constraint if exists system_config_platform_mode_check;
alter table public.system_config
  add constraint system_config_platform_mode_check
  check (platform_mode = 'PRODUCTION_LIVE');

drop policy if exists "Master admins with MFA can update platform mode" on public.system_config;
revoke update on public.system_config from public, anon, authenticated;

create table if not exists public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  order_id uuid references public.orders (id) on delete set null,
  booking_id uuid references public.service_bookings (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete restrict,
  provider text not null check (provider in ('ozow', 'stitch', 'wallet')),
  rail text not null check (rail in ('instant_eft', 'payshap', 'capitec_pay', 'card', 'wallet')),
  amount_minor bigint not null check (amount_minor >= 0),
  wallet_applied_minor bigint not null default 0 check (wallet_applied_minor >= 0),
  currency text not null default 'ZAR' check (currency = 'ZAR'),
  status text not null default 'initiated'
    check (status in ('initiated', 'pending_redirect', 'paid_escrow', 'released', 'refunded', 'failed', 'cancelled')),
  provider_transaction_id text,
  redirect_url text,
  raw_webhook jsonb not null default '{}'::jsonb,
  paid_at timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  check (not (order_id is not null and booking_id is not null))
);

create index if not exists payment_transactions_user_created_idx
  on public.payment_transactions (user_id, created_at desc);
create index if not exists payment_transactions_order_idx
  on public.payment_transactions (order_id)
  where order_id is not null;
create index if not exists payment_transactions_booking_idx
  on public.payment_transactions (booking_id)
  where booking_id is not null;
create index if not exists payment_transactions_status_created_idx
  on public.payment_transactions (status, created_at);

create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete restrict,
  transaction_id uuid not null references public.payment_transactions (id) on delete restrict,
  entry_type text not null
    check (entry_type in ('credit_topup', 'credit_refund', 'credit_referral', 'debit_checkout')),
  amount_minor bigint not null check (amount_minor > 0),
  balance_after_minor bigint not null check (balance_after_minor >= 0),
  description text not null check (length(description) between 1 and 300),
  created_at timestamptz not null default now(),
  unique (transaction_id, entry_type)
);

create index if not exists wallet_ledger_user_created_idx
  on public.wallet_ledger (user_id, created_at desc);

alter type public.ledger_account_type
  add value if not exists 'wallet_liability';

alter table public.ledger_entries
  add column if not exists booking_id uuid references public.service_bookings (id) on delete set null;
alter table public.ledger_entries
  drop constraint if exists ledger_entries_order_or_booking_check;
alter table public.ledger_entries
  add constraint ledger_entries_order_or_booking_check
  check (order_id is null or booking_id is null);

alter table public.order_handoff_pins
  add column if not exists pin_hash text;
update public.order_handoff_pins
set pin_hash = encode(
  extensions.digest(convert_to(order_id::text || ':' || pin, 'UTF8'), 'sha256'),
  'hex'
)
where pin_hash is null;
alter table public.order_handoff_pins
  alter column pin_hash set not null;
alter table public.order_handoff_pins
  drop constraint if exists order_handoff_pins_pin_hash_check;
alter table public.order_handoff_pins
  add constraint order_handoff_pins_pin_hash_check
  check (pin_hash ~ '^[0-9a-f]{64}$');

create or replace function private.create_order_handoff_pin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pin text := lpad(
    (abs(('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 10000)::text,
    4,
    '0'
  );
begin
  insert into public.order_handoff_pins (order_id, pin, pin_hash)
  values (
    new.id,
    v_pin,
    encode(extensions.digest(convert_to(new.id::text || ':' || v_pin, 'UTF8'), 'sha256'), 'hex')
  );
  return new;
end;
$$;

drop policy if exists order_handoff_pins_select_customer on public.order_handoff_pins;
create policy order_handoff_pins_select_customer
  on public.order_handoff_pins for select to authenticated
  using (
    exists (
      select 1
      from public.orders order_row
      where order_row.id = order_id
        and order_row.customer_id = (select auth.uid())
        and order_row.status in ('ready_for_dispatch', 'dispatching', 'assigned', 'in_progress', 'completed')
    )
  );

alter table public.payment_transactions enable row level security;
alter table public.payment_transactions force row level security;
alter table public.wallet_ledger enable row level security;
alter table public.wallet_ledger force row level security;

revoke all on public.payment_transactions from public, anon, authenticated;
revoke all on public.wallet_ledger from public, anon, authenticated;
grant all on public.payment_transactions to service_role;
grant all on public.wallet_ledger to service_role;
grant select on public.payment_transactions to authenticated;
grant select on public.wallet_ledger to authenticated;

drop policy if exists payment_transactions_select_own on public.payment_transactions;
create policy payment_transactions_select_own
  on public.payment_transactions for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists wallet_ledger_select_own on public.wallet_ledger;
create policy wallet_ledger_select_own
  on public.wallet_ledger for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function private.prevent_wallet_ledger_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'wallet_ledger is append-only';
end;
$$;

drop trigger if exists wallet_ledger_append_only on public.wallet_ledger;
create trigger wallet_ledger_append_only
before update or delete on public.wallet_ledger
for each row execute function private.prevent_wallet_ledger_mutation();

create or replace function private.sync_payment_transaction_from_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
begin
  if new.provider_reference is null then
    return new;
  end if;

  select customer_id into v_customer_id
  from public.orders
  where id = new.order_id;
  if v_customer_id is null then
    raise exception 'payment_order_missing';
  end if;

  insert into public.payment_transactions (
    reference, order_id, user_id, provider, rail, amount_minor, currency, status
  )
  values (
    new.provider_reference,
    new.order_id,
    v_customer_id,
    new.provider::text,
    case new.provider::text when 'stitch' then 'card' else 'instant_eft' end,
    new.amount_minor,
    new.currency::text,
    case new.status::text
      when 'succeeded' then 'paid_escrow'
      when 'failed' then 'failed'
      when 'refunded' then 'refunded'
      when 'partially_refunded' then 'refunded'
      else 'initiated'
    end
  )
  on conflict (reference) do nothing;
  return new;
end;
$$;

drop trigger if exists payment_attempts_sync_transaction on public.payment_attempts;
create trigger payment_attempts_sync_transaction
after insert on public.payment_attempts
for each row execute function private.sync_payment_transaction_from_attempt();

insert into public.payment_transactions (
  reference, order_id, user_id, provider, rail, amount_minor, currency, status, created_at
)
select
  attempt.provider_reference,
  attempt.order_id,
  order_row.customer_id,
  attempt.provider::text,
  case attempt.provider::text when 'stitch' then 'card' else 'instant_eft' end,
  attempt.amount_minor,
  attempt.currency::text,
  case attempt.status::text
    when 'succeeded' then 'paid_escrow'
    when 'failed' then 'failed'
    when 'refunded' then 'refunded'
    when 'partially_refunded' then 'refunded'
    else 'initiated'
  end,
  attempt.created_at
from public.payment_attempts attempt
join public.orders order_row on order_row.id = attempt.order_id
where attempt.provider_reference is not null
on conflict (reference) do nothing;

create or replace function public.apply_wallet_debit(
  p_user_id uuid,
  p_amount_minor bigint,
  p_reference text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transaction public.payment_transactions%rowtype;
  v_balance bigint;
  v_existing public.wallet_ledger%rowtype;
  v_gross_minor bigint;
  v_wallet_total_minor bigint;
  v_amount_due_minor bigint;
begin
  if p_user_id is null or p_amount_minor is null or p_amount_minor <= 0
     or p_reference is null or length(p_reference) not between 1 and 120
     or p_description is null or length(trim(p_description)) not between 1 and 300 then
    raise exception 'invalid_wallet_debit';
  end if;

  select * into v_transaction
  from public.payment_transactions
  where reference = p_reference
    and user_id = p_user_id
  for update;
  if not found then
    raise exception 'payment_transaction_not_found';
  end if;

  select * into v_existing
  from public.wallet_ledger
  where transaction_id = v_transaction.id
    and entry_type = 'debit_checkout';
  if found then
    if v_existing.amount_minor <> p_amount_minor then
      raise exception 'wallet_debit_idempotency_conflict';
    end if;
    return jsonb_build_object(
      'ok', true,
      'code', 'already_applied',
      'balance_after_minor', v_existing.balance_after_minor,
      'amount_due_minor', v_transaction.amount_minor
    );
  end if;

  if v_transaction.status not in ('initiated', 'pending_redirect') then
    raise exception 'payment_transaction_not_payable';
  end if;

  if v_transaction.order_id is not null then
    select total_paid_minor into v_gross_minor
    from public.order_financials
    where order_id = v_transaction.order_id;
  else
    select case when deposit_minor > 0 then deposit_minor else total_minor end
    into v_gross_minor
    from public.service_bookings
    where id = v_transaction.booking_id
      and buyer_id = p_user_id;
  end if;
  if v_gross_minor is null then
    raise exception 'payment_amount_not_found';
  end if;
  v_wallet_total_minor := v_transaction.wallet_applied_minor + p_amount_minor;
  if v_wallet_total_minor > v_gross_minor then
    raise exception 'wallet_amount_exceeds_total';
  end if;
  v_amount_due_minor := v_gross_minor - v_wallet_total_minor;

  select wallet_balance_minor into v_balance
  from public.profiles
  where id = p_user_id
  for update;
  if not found then
    raise exception 'wallet_profile_not_found';
  end if;
  if v_balance < p_amount_minor then
    raise exception 'wallet_insufficient_funds';
  end if;

  update public.profiles
  set wallet_balance_minor = wallet_balance_minor - p_amount_minor
  where id = p_user_id
  returning wallet_balance_minor into v_balance;

  update public.payment_transactions
  set wallet_applied_minor = v_wallet_total_minor,
      amount_minor = v_amount_due_minor,
      provider = case when v_amount_due_minor = 0 then 'wallet' else provider end,
      rail = case when v_amount_due_minor = 0 then 'wallet' else rail end
  where id = v_transaction.id;

  if v_transaction.order_id is not null then
    update public.payment_attempts
    set amount_minor = v_amount_due_minor
    where order_id = v_transaction.order_id
      and provider_reference = p_reference
      and provider::text in ('ozow', 'stitch');
    if not found then
      raise exception 'payment_attempt_not_found';
    end if;
  end if;

  insert into public.wallet_ledger (
    user_id, transaction_id, entry_type, amount_minor, balance_after_minor, description
  )
  values (p_user_id, v_transaction.id, 'debit_checkout', p_amount_minor, v_balance, trim(p_description));

  return jsonb_build_object(
    'ok', true,
    'code', 'applied',
    'balance_after_minor', v_balance,
    'amount_due_minor', v_amount_due_minor
  );
end;
$$;

revoke all on function public.apply_wallet_debit(uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function public.apply_wallet_debit(uuid, bigint, text, text) to service_role;

create or replace function public.record_checkout_preferences(
  p_order_id uuid,
  p_user_id uuid,
  p_items jsonb,
  p_preferences jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_item record;
  v_updated integer;
begin
  if p_order_id is null or p_user_id is null
     or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) > 50
     or jsonb_typeof(p_preferences) is distinct from 'object'
     or octet_length(p_preferences::text) > 4096 then
    raise exception 'invalid_checkout_preferences';
  end if;

  if exists (
    select 1
    from jsonb_object_keys(p_preferences) as keys(preference_key)
    where keys.preference_key not in (
      'fulfillment_mode', 'scheduled_window', 'handover_preference', 'cutlery_opt_in'
    )
  ) then
    raise exception 'invalid_checkout_preferences';
  end if;
  if coalesce(p_preferences->>'fulfillment_mode', 'delivery') not in ('delivery', 'collection')
     or coalesce(p_preferences->>'handover_preference', 'direct') not in ('direct', 'gate', 'security')
     or (p_preferences ? 'cutlery_opt_in' and jsonb_typeof(p_preferences->'cutlery_opt_in') <> 'boolean')
     or (p_preferences ? 'scheduled_window' and
       (jsonb_typeof(p_preferences->'scheduled_window') <> 'string'
        or length(p_preferences->>'scheduled_window') > 80)) then
    raise exception 'invalid_checkout_preferences';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
    and customer_id = p_user_id
  for update;
  if not found or v_order.status <> 'pending_payment' then
    raise exception 'order_not_payable';
  end if;

  update public.orders
  set checkout_preferences = p_preferences
  where id = p_order_id;

  for v_item in
    select *
    from jsonb_to_recordset(p_items) as input_item(
      catalog_item_id uuid,
      note text,
      substitution_rule text
    )
  loop
    if v_item.note is not null and length(v_item.note) > 500 then
      raise exception 'invalid_checkout_preferences';
    end if;
    if v_item.substitution_rule is not null
       and v_item.substitution_rule not in ('contact_first', 'closest_match', 'auto_refund') then
      raise exception 'invalid_checkout_preferences';
    end if;

    update public.order_items order_item
    set kitchen_note = nullif(trim(v_item.note), ''),
        substitution_rule = coalesce(v_item.substitution_rule, 'contact_first')
    from public.order_vendors order_vendor
    where order_item.order_vendor_id = order_vendor.id
      and order_vendor.order_id = p_order_id
      and order_item.catalog_item_id = v_item.catalog_item_id;
    get diagnostics v_updated = row_count;
    if v_updated <> 1 then
      raise exception 'checkout_item_not_found';
    end if;
  end loop;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.record_checkout_preferences(uuid, uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_checkout_preferences(uuid, uuid, jsonb, jsonb)
  to service_role;

alter table public.service_bookings
  add column if not exists payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'paid_escrow', 'refunded'));
alter table public.service_bookings
  add column if not exists paid_at timestamptz;

create or replace function public.confirm_payment_and_credit_escrow(
  p_provider public.payment_provider,
  p_provider_reference text,
  p_amount_minor bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.payment_attempts%rowtype;
  v_order public.orders%rowtype;
  v_fin public.order_financials%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_tx uuid := gen_random_uuid();
  v_prefix text;
  v_settlement uuid;
  v_escrow uuid;
  v_wallet_account uuid;
  v_wallet_applied_minor bigint := 0;
begin
  select * into v_attempt
  from public.payment_attempts
  where provider = p_provider and provider_reference = p_provider_reference
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'unknown_reference');
  end if;

  if v_attempt.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'code', 'already_processed', 'order_id', v_attempt.order_id);
  end if;
  if v_attempt.status not in ('pending', 'failed') then
    return jsonb_build_object('ok', false, 'code', 'invalid_state', 'status', v_attempt.status);
  end if;

  select * into v_order from public.orders where id = v_attempt.order_id for update;
  select * into v_fin from public.order_financials where order_id = v_attempt.order_id;
  select * into v_payment
  from public.payment_transactions
  where reference = p_provider_reference
  for update;
  if found then
    v_wallet_applied_minor := v_payment.wallet_applied_minor;
  end if;

  if p_currency is distinct from 'ZAR'
     or p_amount_minor is distinct from v_attempt.amount_minor
     or v_attempt.amount_minor + v_wallet_applied_minor <> v_fin.total_paid_minor then
    update public.payment_attempts
    set status = 'reconciliation_required', updated_at = now()
    where id = v_attempt.id;
    return jsonb_build_object(
      'ok', false, 'code', 'amount_mismatch', 'order_id', v_attempt.order_id,
      'expected_minor', v_attempt.amount_minor + v_wallet_applied_minor,
      'received_minor', p_amount_minor
    );
  end if;

  v_prefix := 'payment:' || v_attempt.id::text || ':capture:';
  v_settlement := private.ledger_account('platform', null, null, 'provider_settlement');
  v_escrow := private.ledger_account('platform', null, null, 'escrow_clearing');
  if p_amount_minor > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_settlement, v_attempt.order_id, 'debit', p_amount_minor,
       'payment_capture', v_prefix || 'settlement_debit'),
      (v_tx, v_escrow, v_attempt.order_id, 'credit', p_amount_minor,
       'payment_capture', v_prefix || 'escrow_credit');
  end if;

  if v_wallet_applied_minor > 0 then
    execute
      'select private.ledger_account(''profile'', $1, null, ''wallet_liability''::public.ledger_account_type)'
      into v_wallet_account
      using v_order.customer_id;
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_wallet_account, v_attempt.order_id, 'debit', v_wallet_applied_minor,
       'wallet_checkout', v_prefix || 'wallet_liability_debit'),
      (v_tx, v_escrow, v_attempt.order_id, 'credit', v_wallet_applied_minor,
       'wallet_checkout', v_prefix || 'wallet_escrow_credit');
  end if;

  if v_order.status <> 'pending_payment' then
    update public.payment_attempts
    set status = 'reconciliation_required', updated_at = now()
    where id = v_attempt.id;
    return jsonb_build_object(
      'ok', false, 'code', 'order_not_payable',
      'order_id', v_attempt.order_id, 'status', v_order.status
    );
  end if;

  update public.payment_attempts
  set status = 'succeeded', updated_at = now()
  where id = v_attempt.id;
  update public.orders set status = 'ready_for_dispatch' where id = v_attempt.order_id;
  update public.order_vendors set status = 'ready_for_dispatch' where order_id = v_attempt.order_id;
  insert into public.order_status_events (order_id, from_status, to_status, reason)
  values (v_attempt.order_id, 'pending_payment', 'ready_for_dispatch', 'payment confirmed');

  return jsonb_build_object(
    'ok', true, 'code', 'confirmed',
    'order_id', v_attempt.order_id, 'dispatch_required', true
  );
end;
$$;

create or replace function public.confirm_payment_escrow(
  p_reference text,
  p_provider_tx_id text,
  p_raw_webhook jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transaction public.payment_transactions%rowtype;
  v_amount_minor bigint;
  v_currency text;
  v_confirmation jsonb;
  v_booking public.service_bookings%rowtype;
  v_attempt public.payment_attempts%rowtype;
  v_financial_transaction_id uuid;
  v_wallet_account uuid;
begin
  if p_reference is null or length(p_reference) not between 1 and 120
     or jsonb_typeof(p_raw_webhook) is distinct from 'object' then
    return jsonb_build_object('ok', false, 'code', 'invalid_confirmation');
  end if;

  select * into v_transaction
  from public.payment_transactions
  where reference = p_reference
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'unknown_reference');
  end if;

  if v_transaction.status in ('paid_escrow', 'released') then
    return jsonb_build_object(
      'ok', true,
      'code', 'already_processed',
      'order_id', v_transaction.order_id,
      'dispatch_required', false
    );
  end if;

  if v_transaction.status not in ('initiated', 'pending_redirect') then
    return jsonb_build_object('ok', false, 'code', 'invalid_state');
  end if;

  if jsonb_typeof(p_raw_webhook->'amount_minor') is distinct from 'number'
     or (p_raw_webhook->>'amount_minor') !~ '^[0-9]+$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_amount');
  end if;
  v_amount_minor := (p_raw_webhook->>'amount_minor')::bigint;
  v_currency := p_raw_webhook->>'currency';
  if v_amount_minor <> v_transaction.amount_minor or v_currency <> v_transaction.currency then
    update public.payment_transactions
    set raw_webhook = p_raw_webhook,
        provider_transaction_id = coalesce(p_provider_tx_id, provider_transaction_id)
    where id = v_transaction.id;
    return jsonb_build_object('ok', false, 'code', 'amount_mismatch');
  end if;

  if v_transaction.order_id is not null then
    select * into v_attempt
    from public.payment_attempts
    where provider_reference = v_transaction.reference
      and order_id = v_transaction.order_id
    for update;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'payment_attempt_not_found');
    end if;
    v_confirmation := public.confirm_payment_and_credit_escrow(
      v_attempt.provider,
      v_transaction.reference,
      v_amount_minor,
      v_currency
    );
    if coalesce((v_confirmation->>'ok')::boolean, false) then
      update public.order_handoff_pins
      set pin = lpad(
        (abs(('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 10000)::text,
            4,
            '0'
          ),
          failed_attempts = 0,
          locked_at = null,
          expires_at = now() + interval '12 hours'
      where order_id = v_transaction.order_id;
      update public.order_handoff_pins pin_row
      set pin_hash = encode(
        extensions.digest(convert_to(pin_row.order_id::text || ':' || pin_row.pin, 'UTF8'), 'sha256'),
        'hex'
      )
      where pin_row.order_id = v_transaction.order_id;
      update public.payment_transactions
      set status = 'paid_escrow',
          provider_transaction_id = coalesce(p_provider_tx_id, provider_transaction_id),
          raw_webhook = p_raw_webhook,
          paid_at = coalesce(paid_at, now())
      where id = v_transaction.id;
    end if;
    return v_confirmation;
  end if;

  select * into v_booking
  from public.service_bookings
  where id = v_transaction.booking_id
    and buyer_id = v_transaction.user_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'booking_not_found');
  end if;
  if v_amount_minor + v_transaction.wallet_applied_minor <> v_booking.deposit_minor
     and v_amount_minor + v_transaction.wallet_applied_minor <> v_booking.total_minor then
    return jsonb_build_object('ok', false, 'code', 'amount_mismatch');
  end if;

  v_financial_transaction_id := gen_random_uuid();
  if v_amount_minor > 0 then
    insert into public.ledger_entries (
      financial_transaction_id, account_id, booking_id, direction, amount_minor, entry_type, idempotency_key
    )
    values
      (
        v_financial_transaction_id,
        private.ledger_account('platform', null, null, 'provider_settlement'),
        v_booking.id,
        'debit',
        v_amount_minor,
        'booking_payment_capture',
        'booking-payment:' || v_transaction.id::text || ':settlement_debit'
      ),
      (
        v_financial_transaction_id,
        private.ledger_account('platform', null, null, 'escrow_clearing'),
        v_booking.id,
        'credit',
        v_amount_minor,
        'booking_payment_capture',
        'booking-payment:' || v_transaction.id::text || ':escrow_credit'
      )
    on conflict (idempotency_key) do nothing;
  end if;

  if v_transaction.wallet_applied_minor > 0 then
    execute
      'select private.ledger_account(''profile'', $1, null, ''wallet_liability''::public.ledger_account_type)'
      into v_wallet_account
      using v_booking.buyer_id;
    insert into public.ledger_entries (
      financial_transaction_id, account_id, booking_id, direction, amount_minor, entry_type, idempotency_key
    )
    values
      (
        v_financial_transaction_id,
        v_wallet_account,
        v_booking.id,
        'debit',
        v_transaction.wallet_applied_minor,
        'wallet_booking',
        'booking-payment:' || v_transaction.id::text || ':wallet_liability_debit'
      ),
      (
        v_financial_transaction_id,
        private.ledger_account('platform', null, null, 'escrow_clearing'),
        v_booking.id,
        'credit',
        v_transaction.wallet_applied_minor,
        'wallet_booking',
        'booking-payment:' || v_transaction.id::text || ':wallet_escrow_credit'
      )
    on conflict (idempotency_key) do nothing;
  end if;

  update public.service_bookings
  set payment_status = 'paid_escrow',
      paid_at = coalesce(paid_at, now()),
      status = case when status in ('requested', 'quoted') then 'confirmed' else status end
  where id = v_booking.id;
  update public.payment_transactions
  set status = 'paid_escrow',
      provider_transaction_id = coalesce(p_provider_tx_id, provider_transaction_id),
      raw_webhook = p_raw_webhook,
      paid_at = coalesce(paid_at, now())
  where id = v_transaction.id;

  return jsonb_build_object(
    'ok', true,
    'code', 'confirmed',
    'booking_id', v_booking.id,
    'dispatch_required', false
  );
end;
$$;

revoke all on function public.confirm_payment_escrow(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_payment_escrow(text, text, jsonb) to service_role;

create or replace function public.complete_delivery_with_pin(
  p_order_id uuid,
  p_driver_id uuid,
  p_pin text,
  p_latitude double precision,
  p_longitude double precision,
  p_max_distance_m integer default 150,
  p_max_attempts integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_pin public.order_handoff_pins%rowtype;
  v_attempts integer;
  v_supplied_hash text;
begin
  p_max_attempts := least(greatest(coalesce(p_max_attempts, 3), 1), 3);

  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_pin_format');
  end if;
  if p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90
     or p_longitude not between -180 and 180 then
    return jsonb_build_object('ok', false, 'code', 'invalid_coordinates');
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.assigned_driver_id is distinct from p_driver_id then
    return jsonb_build_object('ok', false, 'code', 'not_assigned');
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('ok', false, 'code', 'already_completed');
  end if;
  if v_order.status not in ('assigned', 'in_progress') then
    return jsonb_build_object('ok', false, 'code', 'order_not_completable', 'status', v_order.status);
  end if;
  if not exists (
    select 1 from public.payment_attempts
    where order_id = p_order_id and status = 'succeeded'
  ) then
    return jsonb_build_object('ok', false, 'code', 'payment_not_confirmed');
  end if;

  select * into v_pin from public.order_handoff_pins where order_id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'pin_unavailable');
  end if;
  if v_pin.locked_at is not null then
    return jsonb_build_object('ok', false, 'code', 'pin_locked');
  end if;
  if v_pin.expires_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'pin_expired');
  end if;
  if not extensions.st_dwithin(
    v_order.dropoff_location,
    extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
    p_max_distance_m
  ) then
    return jsonb_build_object('ok', false, 'code', 'outside_dropoff_radius');
  end if;

  v_supplied_hash := encode(
    extensions.digest(convert_to(p_order_id::text || ':' || p_pin, 'UTF8'), 'sha256'),
    'hex'
  );
  if v_pin.pin_hash <> v_supplied_hash then
    v_attempts := v_pin.failed_attempts + 1;
    update public.order_handoff_pins
    set failed_attempts = v_attempts,
        locked_at = case when v_attempts >= p_max_attempts then now() end
    where order_id = p_order_id;

    if v_attempts >= p_max_attempts then
      update public.orders
      set status = 'requires_op_review'
      where id = p_order_id;
      insert into public.order_status_events
        (order_id, actor_profile_id, from_status, to_status, reason)
      values (p_order_id, p_driver_id, v_order.status, 'requires_op_review', 'handoff PIN attempt limit reached');
    end if;

    return jsonb_build_object(
      'ok', false, 'code', 'invalid_pin',
      'attempts_remaining', greatest(p_max_attempts - v_attempts, 0)
    );
  end if;

  update public.orders set status = 'completed', completed_at = now() where id = p_order_id;
  update public.order_vendors set status = 'completed' where order_id = p_order_id;
  insert into public.order_status_events
    (order_id, actor_profile_id, from_status, to_status, reason)
  values (p_order_id, p_driver_id, v_order.status, 'completed', 'handoff PIN verified');
  perform private.post_order_completion_ledger(p_order_id);
  return jsonb_build_object('ok', true, 'code', 'completed', 'order_id', p_order_id);
end;
$$;

revoke all on function public.complete_delivery_with_pin(uuid, uuid, text, double precision, double precision, integer, integer)
  from public, anon, authenticated;
grant execute on function public.complete_delivery_with_pin(uuid, uuid, text, double precision, double precision, integer, integer)
  to service_role;
