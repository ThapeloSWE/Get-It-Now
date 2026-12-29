create schema if not exists extensions;
create extension if not exists postgis with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create type public.vendor_payout_tier as enum (
  'daily_10',
  'biweekly_5'
);

create type public.vendor_status as enum (
  'pending',
  'active',
  'suspended'
);

create type public.vehicle_class as enum (
  'class_1',
  'class_2',
  'class_3',
  'class_4',
  'class_5'
);

create type public.catalog_item_type as enum (
  'product',
  'service'
);

create type public.order_status as enum (
  'pending_payment',
  'ready_for_dispatch',
  'dispatching',
  'assigned',
  'in_progress',
  'completed',
  'cancelled',
  'disputed'
);

create type public.payment_provider as enum (
  'ozow',
  'stitch'
);

create type public.payment_status as enum (
  'pending',
  'succeeded',
  'failed',
  'partially_refunded',
  'refunded',
  'reconciliation_required'
);

create type public.dispatch_offer_status as enum (
  'offered',
  'accepted',
  'declined',
  'expired',
  'cancelled'
);

create type public.ledger_owner_type as enum (
  'profile',
  'vendor',
  'platform'
);

create type public.ledger_account_type as enum (
  'escrow_clearing',
  'driver_payable',
  'vendor_payable',
  'platform_delivery_revenue',
  'platform_commission_revenue',
  'refund_reserve'
);

create type public.ledger_entry_direction as enum (
  'debit',
  'credit'
);

create type public.payout_status as enum (
  'queued',
  'submitted',
  'processing',
  'paid',
  'failed',
  'reversed',
  'reconciliation_required'
);

create type public.dispute_status as enum (
  'open',
  'under_review',
  'resolved_customer',
  'resolved_vendor',
  'closed'
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (length(display_name) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id),
  display_name text not null check (length(display_name) between 1 and 160),
  status public.vendor_status not null default 'pending',
  payout_tier public.vendor_payout_tier not null default 'biweekly_5',
  created_at timestamptz not null default now()
);

create table public.driver_profiles (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  vehicle_class public.vehicle_class not null,
  max_volume_l integer not null check (max_volume_l > 0),
  is_verified boolean not null default false,
  is_online boolean not null default false,
  daily_deliveries_assigned integer not null default 0
    check (daily_deliveries_assigned >= 0),
  last_location extensions.geography(point, 4326),
  location_updated_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.catalog_items (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id),
  name text not null check (length(name) between 1 and 200),
  description text,
  item_type public.catalog_item_type not null,
  volume_l integer not null default 0 check (volume_l >= 0),
  price_minor bigint not null check (price_minor >= 0),
  is_available boolean not null default true,
  warranty_days integer check (warranty_days is null or warranty_days >= 0),
  service_guarantee_hours integer
    check (service_guarantee_hours is null or service_guarantee_hours >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (item_type = 'product' and volume_l > 0 and service_guarantee_hours is null)
    or (item_type = 'service' and volume_l = 0 and warranty_days is null)
  )
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles (id),
  assigned_driver_id uuid references public.driver_profiles (profile_id),
  status public.order_status not null default 'pending_payment',
  dropoff_location extensions.geography(point, 4326) not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.order_vendors (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  vendor_id uuid not null references public.vendors (id),
  status public.order_status not null default 'pending_payment',
  created_at timestamptz not null default now(),
  unique (order_id, vendor_id),
  unique (id, order_id)
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_vendor_id uuid not null references public.order_vendors (id),
  catalog_item_id uuid references public.catalog_items (id),
  item_name_snapshot text not null,
  quantity integer not null check (quantity > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  volume_l_snapshot integer not null check (volume_l_snapshot >= 0),
  line_total_minor bigint generated always as
    (unit_price_minor * quantity) stored,
  created_at timestamptz not null default now()
);

create table public.order_financials (
  order_id uuid primary key references public.orders (id) on delete cascade,
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  items_total_minor bigint not null check (items_total_minor >= 0),
  base_fee_minor bigint not null check (base_fee_minor >= 0),
  batching_fee_minor bigint not null check (batching_fee_minor >= 0),
  distance_fee_minor bigint not null check (distance_fee_minor >= 0),
  delivery_fee_minor bigint not null check (delivery_fee_minor >= 0),
  tips_minor bigint not null default 0 check (tips_minor >= 0),
  total_paid_minor bigint not null check (total_paid_minor >= 0),
  distance_m integer not null check (distance_m >= 0),
  pricing_snapshot jsonb not null
    check (jsonb_typeof(pricing_snapshot) = 'object'),
  created_at timestamptz not null default now(),
  check (
    delivery_fee_minor = base_fee_minor + batching_fee_minor + distance_fee_minor
  ),
  check (
    total_paid_minor = items_total_minor + delivery_fee_minor + tips_minor
  )
);

create table public.order_vendor_financials (
  order_vendor_id uuid primary key references public.order_vendors (id)
    on delete cascade,
  item_subtotal_minor bigint not null check (item_subtotal_minor >= 0),
  commission_rate_bps integer not null
    check (commission_rate_bps in (500, 1000)),
  commission_minor bigint not null check (commission_minor >= 0),
  vendor_share_minor bigint not null check (vendor_share_minor >= 0),
  payout_tier_snapshot public.vendor_payout_tier not null,
  created_at timestamptz not null default now(),
  check (commission_minor + vendor_share_minor = item_subtotal_minor)
);

create table public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  provider public.payment_provider not null,
  status public.payment_status not null default 'pending',
  amount_minor bigint not null check (amount_minor >= 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  provider_reference text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_reference)
);

create table public.dispatch_offers (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  driver_id uuid not null references public.driver_profiles (profile_id),
  status public.dispatch_offer_status not null default 'offered',
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  unique (order_id, driver_id),
  check (expires_at > offered_at)
);

create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_type public.ledger_owner_type not null,
  account_type public.ledger_account_type not null,
  profile_id uuid references public.profiles (id),
  vendor_id uuid references public.vendors (id),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  created_at timestamptz not null default now(),
  check (
    (owner_type = 'profile' and profile_id is not null and vendor_id is null)
    or (owner_type = 'vendor' and vendor_id is not null and profile_id is null)
    or (owner_type = 'platform' and profile_id is null and vendor_id is null)
  )
);

create unique index ledger_accounts_profile_unique
  on public.ledger_accounts (profile_id, account_type)
  where owner_type = 'profile';

create unique index ledger_accounts_vendor_unique
  on public.ledger_accounts (vendor_id, account_type)
  where owner_type = 'vendor';

create unique index ledger_accounts_platform_unique
  on public.ledger_accounts (account_type)
  where owner_type = 'platform';

create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  financial_transaction_id uuid not null,
  account_id uuid not null references public.ledger_accounts (id),
  order_id uuid references public.orders (id),
  direction public.ledger_entry_direction not null,
  amount_minor bigint not null check (amount_minor > 0),
  entry_type text not null check (length(entry_type) between 1 and 80),
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id),
  vendor_id uuid references public.vendors (id),
  status public.payout_status not null default 'queued',
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  provider public.payment_provider not null,
  provider_reference text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (profile_id is not null and vendor_id is null)
    or (profile_id is null and vendor_id is not null)
  ),
  unique (provider, provider_reference)
);

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  order_vendor_id uuid references public.order_vendors (id),
  customer_id uuid not null references public.profiles (id),
  status public.dispute_status not null default 'open',
  reason text not null check (length(reason) between 1 and 4000),
  opened_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table public.order_status_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  actor_profile_id uuid references public.profiles (id),
  from_status public.order_status,
  to_status public.order_status not null,
  reason text,
  created_at timestamptz not null default now()
);

create index catalog_items_vendor_idx
  on public.catalog_items (vendor_id);

create index orders_customer_created_idx
  on public.orders (customer_id, created_at desc);

create index orders_assigned_driver_status_idx
  on public.orders (assigned_driver_id, status);

create index order_vendors_order_idx
  on public.order_vendors (order_id);

create index order_vendors_vendor_idx
  on public.order_vendors (vendor_id);

create index order_items_order_vendor_idx
  on public.order_items (order_vendor_id);

create index payment_attempts_order_idx
  on public.payment_attempts (order_id);

create index dispatch_offers_driver_status_idx
  on public.dispatch_offers (driver_id, status);

create index ledger_entries_account_created_idx
  on public.ledger_entries (account_id, created_at desc);

create index ledger_entries_order_idx
  on public.ledger_entries (order_id);

create index payouts_profile_status_idx
  on public.payouts (profile_id, status);

create index payouts_vendor_status_idx
  on public.payouts (vendor_id, status);

create index disputes_order_status_idx
  on public.disputes (order_id, status);

create index order_status_events_order_created_idx
  on public.order_status_events (order_id, created_at);

create function private.can_read_order(target_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.orders o
    where o.id = target_order_id
      and (
        o.customer_id = (select auth.uid())
        or o.assigned_driver_id = (select auth.uid())
        or exists (
          select 1
          from public.order_vendors ov
          join public.vendors v on v.id = ov.vendor_id
          where ov.order_id = o.id
            and v.owner_id = (select auth.uid())
        )
      )
  );
$$;

create function private.can_read_order_financials(target_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.orders o
    where o.id = target_order_id
      and (
        o.customer_id = (select auth.uid())
        or exists (
          select 1
          from public.order_vendors ov
          join public.vendors v on v.id = ov.vendor_id
          where ov.order_id = o.id
            and v.owner_id = (select auth.uid())
        )
      )
  );
$$;

create function private.can_read_order_vendor_financials(
  target_order_vendor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.order_vendors ov
    where ov.id = target_order_vendor_id
      and private.can_read_order_financials(ov.order_id)
  );
$$;

create function private.can_read_ledger_account(target_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ledger_accounts la
    where la.id = target_account_id
      and (
        (la.owner_type = 'profile' and la.profile_id = (select auth.uid()))
        or (
          la.owner_type = 'vendor'
          and exists (
            select 1
            from public.vendors v
            where v.id = la.vendor_id
              and v.owner_id = (select auth.uid())
          )
        )
      )
  );
$$;

create function private.can_read_dispute(target_dispute_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.disputes d
    where d.id = target_dispute_id
      and (
        d.customer_id = (select auth.uid())
        or exists (
          select 1
          from public.order_vendors ov
          join public.vendors v on v.id = ov.vendor_id
          where ov.order_id = d.order_id
            and v.owner_id = (select auth.uid())
        )
      )
  );
$$;

create function private.can_read_payout(
  target_profile_id uuid,
  target_vendor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    target_profile_id = (select auth.uid())
    or exists (
      select 1
      from public.vendors v
      where v.id = target_vendor_id
        and v.owner_id = (select auth.uid())
    );
$$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

alter table public.profiles enable row level security;
alter table public.vendors enable row level security;
alter table public.driver_profiles enable row level security;
alter table public.catalog_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_vendors enable row level security;
alter table public.order_items enable row level security;
alter table public.order_financials enable row level security;
alter table public.order_vendor_financials enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.dispatch_offers enable row level security;
alter table public.ledger_accounts enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.payouts enable row level security;
alter table public.disputes enable row level security;
alter table public.order_status_events enable row level security;

alter table public.profiles force row level security;
alter table public.vendors force row level security;
alter table public.driver_profiles force row level security;
alter table public.catalog_items force row level security;
alter table public.orders force row level security;
alter table public.order_vendors force row level security;
alter table public.order_items force row level security;
alter table public.order_financials force row level security;
alter table public.order_vendor_financials force row level security;
alter table public.payment_attempts force row level security;
alter table public.dispatch_offers force row level security;
alter table public.ledger_accounts force row level security;
alter table public.ledger_entries force row level security;
alter table public.payouts force row level security;
alter table public.disputes force row level security;
alter table public.order_status_events force row level security;

revoke all on all tables in schema public from anon, authenticated;

grant select on public.vendors, public.catalog_items to anon, authenticated;

grant select, insert on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

grant select on
  public.driver_profiles,
  public.orders,
  public.order_vendors,
  public.order_items,
  public.order_financials,
  public.order_vendor_financials,
  public.payment_attempts,
  public.dispatch_offers,
  public.ledger_accounts,
  public.ledger_entries,
  public.payouts,
  public.disputes,
  public.order_status_events
to authenticated;

grant insert (
  vendor_id,
  name,
  description,
  item_type,
  volume_l,
  price_minor,
  is_available,
  warranty_days,
  service_guarantee_hours
) on public.catalog_items to authenticated;

grant update (
  name,
  description,
  item_type,
  volume_l,
  price_minor,
  is_available,
  warranty_days,
  service_guarantee_hours
) on public.catalog_items to authenticated;

grant delete on public.catalog_items to authenticated;

create policy profiles_select_own
on public.profiles for select
to authenticated
using (id = (select auth.uid()));

create policy profiles_insert_own
on public.profiles for insert
to authenticated
with check (id = (select auth.uid()));

create policy profiles_update_own
on public.profiles for update
to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

create policy vendors_select_active_or_owned
on public.vendors for select
to anon, authenticated
using (
  status = 'active'
  or owner_id = (select auth.uid())
);

create policy driver_profiles_select_own
on public.driver_profiles for select
to authenticated
using (profile_id = (select auth.uid()));

create policy catalog_items_select_available_or_owned
on public.catalog_items for select
to anon, authenticated
using (
  (
    is_available
    and exists (
      select 1
      from public.vendors v
      where v.id = vendor_id
        and v.status = 'active'
    )
  )
  or exists (
    select 1
    from public.vendors v
    where v.id = vendor_id
      and v.owner_id = (select auth.uid())
  )
);

create policy catalog_items_insert_owned
on public.catalog_items for insert
to authenticated
with check (
  exists (
    select 1
    from public.vendors v
    where v.id = vendor_id
      and v.owner_id = (select auth.uid())
  )
);

create policy catalog_items_update_owned
on public.catalog_items for update
to authenticated
using (
  exists (
    select 1
    from public.vendors v
    where v.id = vendor_id
      and v.owner_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1
    from public.vendors v
    where v.id = vendor_id
      and v.owner_id = (select auth.uid())
  )
);

create policy catalog_items_delete_owned
on public.catalog_items for delete
to authenticated
using (
  exists (
    select 1
    from public.vendors v
    where v.id = vendor_id
      and v.owner_id = (select auth.uid())
  )
);

create policy orders_select_participant
on public.orders for select
to authenticated
using (private.can_read_order(id));

create policy order_vendors_select_participant
on public.order_vendors for select
to authenticated
using (private.can_read_order(order_id));

create policy order_items_select_customer_or_vendor
on public.order_items for select
to authenticated
using (
  private.can_read_order_vendor_financials(order_vendor_id)
);

create policy order_financials_select_customer_or_vendor
on public.order_financials for select
to authenticated
using (private.can_read_order_financials(order_id));

create policy order_vendor_financials_select_customer_or_vendor
on public.order_vendor_financials for select
to authenticated
using (
  private.can_read_order_vendor_financials(order_vendor_id)
);

create policy payment_attempts_select_customer_or_vendor
on public.payment_attempts for select
to authenticated
using (private.can_read_order_financials(order_id));

create policy dispatch_offers_select_own
on public.dispatch_offers for select
to authenticated
using (driver_id = (select auth.uid()));

create policy ledger_accounts_select_owner
on public.ledger_accounts for select
to authenticated
using (private.can_read_ledger_account(id));

create policy ledger_entries_select_owner
on public.ledger_entries for select
to authenticated
using (private.can_read_ledger_account(account_id));

create policy payouts_select_recipient
on public.payouts for select
to authenticated
using (private.can_read_payout(profile_id, vendor_id));

create policy disputes_select_customer_or_vendor
on public.disputes for select
to authenticated
using (private.can_read_dispute(id));

create policy order_status_events_select_participant
on public.order_status_events for select
to authenticated
using (private.can_read_order(order_id));
