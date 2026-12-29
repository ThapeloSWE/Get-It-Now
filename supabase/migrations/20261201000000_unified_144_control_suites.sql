create extension if not exists pgcrypto with schema extensions;

alter table public.vendors
  add column if not exists vendor_type text not null default 'retail'
    check (vendor_type in ('retail', 'service', 'hybrid')),
  add column if not exists operational_status text not null default 'open'
    check (operational_status in ('open', 'paused', 'closed')),
  add column if not exists busy_buffer_minutes integer not null default 0
    check (busy_buffer_minutes between 0 and 120),
  add column if not exists operating_hours jsonb not null default '{}'::jsonb,
  add column if not exists bio text,
  add column if not exists tagline text,
  add column if not exists landmark_directions text,
  add column if not exists min_order_minor bigint not null default 0
    check (min_order_minor >= 0),
  add column if not exists auto_accept_orders boolean not null default false,
  add column if not exists fulfillment_mode text not null default 'both'
    check (fulfillment_mode in ('delivery', 'collection', 'both')),
  add column if not exists packaging_fee_minor bigint not null default 0
    check (packaging_fee_minor >= 0),
  add column if not exists vat_registered boolean not null default false,
  add column if not exists vat_number text,
  add column if not exists payout_bank_details jsonb not null default '{}'::jsonb,
  add column if not exists notification_prefs jsonb not null
    default '{"email":true,"push":true,"whatsapp":true}'::jsonb,
  add column if not exists service_delivery_mode text not null default 'both'
    check (service_delivery_mode in ('on_site', 'house_call', 'both')),
  add column if not exists house_call_radius_km numeric(6,2) not null default 15
    check (house_call_radius_km between 0 and 9999.99),
  add column if not exists house_call_free_km numeric(6,2) not null default 5
    check (house_call_free_km between 0 and 9999.99),
  add column if not exists house_call_rate_per_km_minor bigint not null default 500
    check (house_call_rate_per_km_minor >= 0),
  add column if not exists emergency_callout_active boolean not null default false,
  add column if not exists emergency_surcharge_minor bigint not null default 0
    check (emergency_surcharge_minor >= 0),
  add column if not exists slot_interval_minutes integer not null default 30
    check (slot_interval_minutes between 1 and 1440),
  add column if not exists turnaround_buffer_minutes integer not null default 15
    check (turnaround_buffer_minutes between 0 and 1440),
  add column if not exists simultaneous_capacity integer not null default 1
    check (simultaneous_capacity between 1 and 1000),
  add column if not exists min_lead_time_hours integer not null default 2
    check (min_lead_time_hours between 0 and 8760),
  add column if not exists max_advance_days integer not null default 30
    check (max_advance_days between 1 and 3650),
  add column if not exists deposit_percent integer not null default 0
    check (deposit_percent between 0 and 100),
  add column if not exists cancellation_cutoff_hours integer not null default 24
    check (cancellation_cutoff_hours between 0 and 8760),
  add column if not exists noshow_grace_minutes integer not null default 15
    check (noshow_grace_minutes between 0 and 1440),
  add column if not exists redo_guarantee_hours integer not null default 0
    check (redo_guarantee_hours between 0 and 8760),
  add column if not exists verified_pro_badge boolean not null default false;

alter table public.catalog_items
  add column if not exists stock_qty integer
    check (stock_qty is null or stock_qty >= 0),
  add column if not exists low_stock_threshold integer not null default 5
    check (low_stock_threshold >= 0),
  add column if not exists is_featured boolean not null default false,
  add column if not exists modifiers jsonb not null default '[]'::jsonb,
  add column if not exists schedule_window jsonb,
  add column if not exists materials_included boolean not null default true,
  add column if not exists requires_custom_quote boolean not null default false,
  add column if not exists intake_questions jsonb not null default '[]'::jsonb,
  add column if not exists portfolio_images text[] not null default '{}',
  add column if not exists bundle_sessions integer not null default 1
    check (bundle_sessions between 1 and 1000);

alter table public.profiles
  add column if not exists wallet_balance_minor bigint not null default 0
    check (wallet_balance_minor >= 0),
  add column if not exists referral_code text,
  add column if not exists default_substitution_rule text not null default 'contact_first'
    check (default_substitution_rule in ('contact_first', 'closest_match', 'auto_refund')),
  add column if not exists low_data_mode boolean not null default false,
  add column if not exists cutlery_default boolean not null default false,
  add column if not exists notification_prefs jsonb not null
    default '{"order_updates":{"push":true,"email":true,"whatsapp":true},"promos":{"push":false,"email":true,"whatsapp":false}}'::jsonb;

create unique index if not exists profiles_referral_code_unique
  on public.profiles (referral_code) where referral_code is not null;

alter table public.driver_profiles
  add column if not exists duty_status text not null default 'offline'
    check (duty_status in ('online', 'break', 'offline')),
  add column if not exists preferred_zones text[] not null default '{}',
  add column if not exists heading_home_lat double precision,
  add column if not exists heading_home_lng double precision,
  add column if not exists active_vehicle_class text not null default 'motorbike'
    check (active_vehicle_class in ('bicycle', 'e_bike', 'motorbike', 'car', 'bakkie', 'truck')),
  add column if not exists max_batch_orders integer not null default 2
    check (max_batch_orders between 1 and 3),
  add column if not exists auto_accept_min_minor bigint
    check (auto_accept_min_minor is null or auto_accept_min_minor >= 0),
  add column if not exists payout_bank_details jsonb not null default '{}'::jsonb,
  add column if not exists low_data_mode boolean not null default false,
  add column if not exists battery_saver_gps boolean not null default false,
  add column if not exists thermal_bag_verified boolean not null default false,
  add column if not exists verified_courier_badge boolean not null default false,
  add column if not exists license_expires_at date,
  add column if not exists disc_expires_at date;

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select constraint_row.conname
    from pg_constraint constraint_row
    where constraint_row.conrelid = 'public.vendor_staff'::regclass
      and constraint_row.contype = 'c'
      and pg_get_constraintdef(constraint_row.oid) ilike '%staff_role%'
  loop
    execute format('alter table public.vendor_staff drop constraint %I', v_constraint.conname);
  end loop;
end;
$$;

alter table public.vendor_staff
  add constraint vendor_staff_staff_role_check
  check (staff_role in (
    'manager', 'cashier_orders', 'catalog_clerk', 'dispatch_handoff', 'technician'
  ));

create unique index if not exists vendor_staff_vendor_id_id_unique
  on public.vendor_staff (vendor_id, id);

create table if not exists public.vendor_specialists (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete cascade,
  staff_id uuid,
  display_name text not null check (length(trim(display_name)) between 1 and 160),
  specialty text not null check (length(trim(specialty)) between 1 and 160),
  avatar_url text,
  bio text,
  commission_percent numeric(5,2) not null default 0
    check (commission_percent between 0 and 100),
  shift_schedule jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (vendor_id, id),
  foreign key (vendor_id, staff_id)
    references public.vendor_staff (vendor_id, id) on delete restrict
);

create unique index if not exists catalog_items_vendor_id_id_unique
  on public.catalog_items (vendor_id, id);

create table if not exists public.vendor_blocked_slots (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete cascade,
  specialist_id uuid,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  foreign key (vendor_id, specialist_id)
    references public.vendor_specialists (vendor_id, id) on delete restrict
);

create table if not exists public.vendor_promotions (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete cascade,
  code text not null check (length(trim(code)) between 1 and 80),
  promo_type text not null check (promo_type in ('percentage', 'fixed', 'bundle')),
  discount_value integer not null check (discount_value >= 0),
  min_spend_minor bigint not null default 0 check (min_spend_minor >= 0),
  usage_cap integer check (usage_cap is null or usage_cap >= 0),
  used_count integer not null default 0 check (used_count >= 0),
  valid_from timestamptz,
  valid_until timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (vendor_id, code),
  check (valid_until is null or valid_from is null or valid_until > valid_from)
);

create table if not exists public.service_bookings (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete cascade,
  specialist_id uuid,
  buyer_id uuid not null references public.profiles (id) on delete cascade,
  catalog_item_id uuid,
  booking_mode text not null check (booking_mode in ('on_site', 'house_call')),
  scheduled_start timestamptz not null,
  scheduled_end timestamptz not null,
  status text not null default 'requested',
  start_pin_hash text,
  completion_pin_hash text,
  deposit_minor bigint not null default 0 check (deposit_minor >= 0),
  total_minor bigint not null default 0 check (total_minor >= 0),
  intake_answers jsonb not null default '{}'::jsonb,
  change_order jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (scheduled_end > scheduled_start),
  foreign key (vendor_id, specialist_id)
    references public.vendor_specialists (vendor_id, id) on delete restrict,
  foreign key (vendor_id, catalog_item_id)
    references public.catalog_items (vendor_id, id) on delete restrict
);

alter table public.service_bookings
  drop constraint if exists service_bookings_status_check;
alter table public.service_bookings
  add constraint service_bookings_status_check
  check (status in (
    'requested', 'quote_requested', 'quoted', 'confirmed',
    'in_progress', 'completed', 'cancelled', 'no_show'
  ));

create table if not exists public.vendor_audit_logs (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_role text not null,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.buyer_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 80),
  province text,
  district text,
  street_address text not null,
  landmark_notes text,
  latitude double precision check (latitude is null or latitude between -90 and 90),
  longitude double precision check (longitude is null or longitude between -180 and 180),
  handover_preference text not null default 'direct'
    check (handover_preference in ('direct', 'gate', 'security')),
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.buyer_favorites_and_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  list_type text not null check (list_type in ('favorite_store', 'shopping_list')),
  name text not null check (length(trim(name)) between 1 and 120),
  vendor_id uuid references public.vendors (id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.order_disputes_and_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete cascade,
  booking_id uuid references public.service_bookings (id) on delete cascade,
  buyer_id uuid not null references public.profiles (id) on delete cascade,
  vendor_id uuid references public.vendors (id) on delete set null,
  driver_id uuid references public.driver_profiles (profile_id) on delete set null,
  store_rating integer check (store_rating is null or store_rating between 1 and 5),
  driver_rating integer check (driver_rating is null or driver_rating between 1 and 5),
  punctuality_rating integer check (punctuality_rating is null or punctuality_rating between 1 and 5),
  quality_rating integer check (quality_rating is null or quality_rating between 1 and 5),
  review_comment text,
  vendor_reply text,
  issue_type text,
  evidence_urls text[] not null default '{}',
  resolution_status text not null default 'open',
  created_at timestamptz not null default now(),
  check (order_id is not null or booking_id is not null)
);

create or replace function public.derive_review_participants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer_id uuid;
  v_vendor_id uuid;
  v_driver_id uuid;
begin
  if new.order_id is not null then
    select customer_id, assigned_driver_id into v_buyer_id, v_driver_id
    from public.orders where id = new.order_id;
    if not found or v_buyer_id is distinct from auth.uid() then
      raise exception 'review_order_not_owned';
    end if;
    select vendor_id into v_vendor_id from public.order_vendors
    where order_id = new.order_id order by id limit 1;
  else
    select buyer_id, vendor_id into v_buyer_id, v_vendor_id
    from public.service_bookings where id = new.booking_id;
    if not found or v_buyer_id is distinct from auth.uid() then
      raise exception 'review_booking_not_owned';
    end if;
  end if;
  if new.buyer_id is distinct from v_buyer_id then raise exception 'review_buyer_mismatch'; end if;
  new.vendor_id := v_vendor_id;
  new.driver_id := v_driver_id;
  return new;
end;
$$;

drop trigger if exists order_disputes_derive_participants on public.order_disputes_and_reviews;
create trigger order_disputes_derive_participants
  before insert on public.order_disputes_and_reviews
  for each row execute function public.derive_review_participants();

create table if not exists public.driver_vehicles (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.driver_profiles (profile_id) on delete cascade,
  vehicle_class text not null check (vehicle_class in ('bicycle', 'e_bike', 'motorbike', 'car', 'bakkie', 'truck')),
  make_model text,
  registration_plate text,
  disc_expires_at date,
  insurance_verified boolean not null default false,
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.driver_payout_requests (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.driver_profiles (profile_id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0),
  status text not null default 'requested'
    check (status in ('requested', 'processing', 'paid', 'rejected')),
  bank_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.driver_incident_reports (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.driver_profiles (profile_id) on delete cascade,
  order_id uuid references public.orders (id) on delete set null,
  incident_type text not null
    check (incident_type in ('no_show', 'store_closed', 'sos_emergency', 'rating_appeal')),
  notes text,
  latitude double precision check (latitude is null or latitude between -90 and 90),
  longitude double precision check (longitude is null or longitude between -180 and 180),
  evidence_urls text[] not null default '{}',
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create table if not exists public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'completed')),
  requested_at timestamptz not null default now()
);

create or replace function private.is_unified_control_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (auth.jwt() -> 'app_metadata' ->> 'role') = 'master_admin'
    and (auth.jwt() ->> 'aal') = 'aal2';
$$;

revoke all on function private.is_unified_control_admin() from public, anon;
grant execute on function private.is_unified_control_admin() to authenticated;

create or replace function public.get_owned_vendor_payout_bank_details(p_vendor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_details jsonb;
begin
  select vendor.payout_bank_details into v_details
  from public.vendors vendor
  where vendor.id = p_vendor_id
    and vendor.owner_id = auth.uid();
  if not found then
    raise exception 'vendor_owner_required';
  end if;
  return v_details;
end;
$$;

create or replace function public.set_owned_vendor_payout_bank_details(
  p_vendor_id uuid,
  p_details jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_details is null or jsonb_typeof(p_details) <> 'object' then
    raise exception 'invalid_bank_details';
  end if;
  update public.vendors
  set payout_bank_details = p_details
  where id = p_vendor_id and owner_id = auth.uid();
  if not found then
    raise exception 'vendor_owner_required';
  end if;
end;
$$;

create or replace function public.log_vendor_control_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_role text := 'system';
  v_changed_fields text[];
begin
  select array_agg(new_row.key order by new_row.key)
    into v_changed_fields
  from jsonb_each(to_jsonb(new)) new_row
  join jsonb_each(to_jsonb(old)) old_row using (key)
  where new_row.value is distinct from old_row.value
    and new_row.key not in ('created_at');

  if coalesce(array_length(v_changed_fields, 1), 0) = 0 then
    return new;
  end if;

  if v_actor is not null then
    if exists (
      select 1 from public.vendors vendor
      where vendor.id = new.id and vendor.owner_id = v_actor
    ) then
      v_actor_role := 'owner';
    else
      select staff.staff_role into v_actor_role
      from public.vendor_staff staff
      where staff.vendor_id = new.id and staff.user_id = v_actor and staff.is_active
      limit 1;
      v_actor_role := coalesce(v_actor_role, 'unknown');
    end if;
  end if;

  insert into public.vendor_audit_logs (vendor_id, actor_user_id, actor_role, action, metadata)
  values (
    new.id,
    v_actor,
    v_actor_role,
    'vendor_settings_updated',
    jsonb_build_object('changed_fields', to_jsonb(v_changed_fields))
  );
  return new;
end;
$$;

create or replace function public.set_driver_availability(
  p_is_online boolean,
  p_latitude double precision,
  p_longitude double precision
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver uuid := auth.uid();
begin
  if v_driver is null or p_is_online is null
     or p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180 then
    return false;
  end if;
  update public.driver_profiles
  set is_online = p_is_online,
      duty_status = case when p_is_online then 'online' else 'offline' end,
      last_location = extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
      location_updated_at = now()
  where profile_id = v_driver and is_verified;
  return found;
end;
$$;

create or replace function public.create_service_booking(
  p_vendor_id uuid,
  p_catalog_item_id uuid,
  p_specialist_id uuid,
  p_booking_mode text,
  p_scheduled_start timestamptz,
  p_intake_answers jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer_id uuid := auth.uid();
  v_vendor public.vendors%rowtype;
  v_item public.catalog_items%rowtype;
  v_booking_id uuid;
  v_end timestamptz;
  v_start_pin text;
  v_completion_pin text;
  v_start_salt text;
  v_completion_salt text;
  v_deposit bigint;
  v_status text;
begin
  if v_buyer_id is null then
    raise exception 'authentication_required';
  end if;
  if p_booking_mode not in ('on_site', 'house_call')
     or p_scheduled_start is null
     or jsonb_typeof(coalesce(p_intake_answers, '{}'::jsonb)) <> 'object' then
    raise exception 'invalid_booking';
  end if;
  select * into v_vendor
  from public.vendors
  where id = p_vendor_id and status = 'active';
  if not found or v_vendor.operational_status <> 'open'
     or v_vendor.vendor_type not in ('service', 'hybrid') then
    raise exception 'vendor_unavailable';
  end if;
  if (p_booking_mode = 'house_call' and v_vendor.service_delivery_mode = 'on_site')
     or (p_booking_mode = 'on_site' and v_vendor.service_delivery_mode = 'house_call') then
    raise exception 'booking_mode_unavailable';
  end if;
  select * into v_item
  from public.catalog_items
  where id = p_catalog_item_id and vendor_id = p_vendor_id
    and item_type = 'service' and is_available;
  if not found then
    raise exception 'service_unavailable';
  end if;
  if p_specialist_id is not null and not exists (
    select 1 from public.vendor_specialists specialist
    where specialist.id = p_specialist_id
      and specialist.vendor_id = p_vendor_id and specialist.is_active
  ) then
    raise exception 'specialist_unavailable';
  end if;

  if p_scheduled_start < now() + make_interval(hours => v_vendor.min_lead_time_hours)
     or p_scheduled_start > now() + make_interval(days => v_vendor.max_advance_days) then
    raise exception 'booking_outside_window';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_vendor_id::text, 0));
  v_end := p_scheduled_start + make_interval(
    mins => greatest(v_item.prep_time_minutes, v_vendor.slot_interval_minutes)
  );
  if exists (
    select 1 from public.vendor_blocked_slots blocked
    where blocked.vendor_id = p_vendor_id
      and (blocked.specialist_id is null or blocked.specialist_id = p_specialist_id)
      and blocked.starts_at < v_end + make_interval(mins => v_vendor.turnaround_buffer_minutes)
      and blocked.ends_at > p_scheduled_start
  ) then
    raise exception 'booking_slot_blocked';
  end if;
  if (
    select count(*) from public.service_bookings booking
    where booking.vendor_id = p_vendor_id
      and booking.status in ('requested', 'quote_requested', 'quoted', 'confirmed', 'in_progress')
      and booking.scheduled_start < v_end + make_interval(mins => v_vendor.turnaround_buffer_minutes)
      and booking.scheduled_end > p_scheduled_start
  ) >= v_vendor.simultaneous_capacity then
    raise exception 'booking_capacity_reached';
  end if;

  v_start_pin := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 10000)::text, 4, '0');
  v_completion_pin := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 10000)::text, 4, '0');
  v_start_salt := encode(extensions.gen_random_bytes(16), 'hex');
  v_completion_salt := encode(extensions.gen_random_bytes(16), 'hex');
  v_deposit := ceil(v_item.price_minor::numeric * v_vendor.deposit_percent / 100)::bigint;
  v_status := case when coalesce((v_item.requires_custom_quote), false) then 'quote_requested' else 'requested' end;

  insert into public.service_bookings (
    vendor_id, specialist_id, buyer_id, catalog_item_id, booking_mode,
    scheduled_start, scheduled_end, status, start_pin_hash, completion_pin_hash,
    deposit_minor, total_minor, intake_answers
  ) values (
    p_vendor_id, p_specialist_id, v_buyer_id, p_catalog_item_id, p_booking_mode,
    p_scheduled_start, v_end, v_status,
    v_start_salt || ':' || encode(extensions.digest(convert_to(v_start_salt || v_start_pin, 'UTF8'), 'sha256'), 'hex'),
    v_completion_salt || ':' || encode(extensions.digest(convert_to(v_completion_salt || v_completion_pin, 'UTF8'), 'sha256'), 'hex'),
    v_deposit, v_item.price_minor, coalesce(p_intake_answers, '{}'::jsonb)
  ) returning id into v_booking_id;

  return jsonb_build_object(
    'booking_id', v_booking_id,
    'status', v_status,
    'start_pin', v_start_pin,
    'completion_pin', v_completion_pin,
    'deposit_minor', v_deposit,
    'total_minor', v_item.price_minor
  );
end;
$$;

create or replace function public.vendor_verify_service_booking_pin(
  p_booking_id uuid,
  p_pin text,
  p_stage text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.service_bookings%rowtype;
  v_vendor_owner uuid;
  v_hash text;
  v_salt text;
  v_next_status text;
begin
  if p_pin !~ '^[0-9]{4}$' or p_stage not in ('start', 'completion') then
    raise exception 'invalid_pin';
  end if;
  select * into v_booking from public.service_bookings
  where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  select owner_id into v_vendor_owner from public.vendors where id = v_booking.vendor_id;
  if v_vendor_owner is distinct from auth.uid()
     and not private.is_active_vendor_staff(v_booking.vendor_id, 'manager')
     and not private.is_active_vendor_staff(v_booking.vendor_id, 'technician') then
    raise exception 'vendor_access_denied';
  end if;

  if p_stage = 'start' then
    if v_booking.status <> 'confirmed' then raise exception 'invalid_booking_transition'; end if;
    v_hash := v_booking.start_pin_hash;
    v_next_status := 'in_progress';
  else
    if v_booking.status <> 'in_progress' then raise exception 'invalid_booking_transition'; end if;
    v_hash := v_booking.completion_pin_hash;
    v_next_status := 'completed';
  end if;
  if v_hash is null then raise exception 'pin_already_used'; end if;
  v_salt := split_part(v_hash, ':', 1);
  if v_salt = '' or split_part(v_hash, ':', 2)
    <> encode(extensions.digest(convert_to(v_salt || p_pin, 'UTF8'), 'sha256'), 'hex') then
    raise exception 'invalid_pin';
  end if;

  update public.service_bookings
  set status = v_next_status,
      start_pin_hash = case when p_stage = 'start' then null else start_pin_hash end,
      completion_pin_hash = case when p_stage = 'completion' then null else completion_pin_hash end
  where id = p_booking_id;
  return v_next_status;
end;
$$;

create or replace function public.vendor_update_service_booking(
  p_booking_id uuid,
  p_status text default null,
  p_total_minor bigint default null,
  p_change_order jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.service_bookings%rowtype;
  v_vendor_owner uuid;
begin
  select * into v_booking from public.service_bookings
  where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  select owner_id into v_vendor_owner from public.vendors where id = v_booking.vendor_id;
  if v_vendor_owner is distinct from auth.uid()
     and not private.is_active_vendor_staff(v_booking.vendor_id, 'manager')
     and not private.is_active_vendor_staff(v_booking.vendor_id, 'cashier_orders')
     and not private.is_active_vendor_staff(v_booking.vendor_id, 'technician') then
    raise exception 'vendor_access_denied';
  end if;
  if p_status is not null then
    if not (
      (v_booking.status = 'requested' and p_status in ('confirmed', 'cancelled', 'no_show'))
      or (v_booking.status = 'quote_requested' and p_status in ('quoted', 'cancelled'))
      or (v_booking.status = 'quoted' and p_status in ('confirmed', 'cancelled'))
      or (v_booking.status = 'confirmed' and p_status in ('cancelled', 'no_show'))
      or (v_booking.status = 'in_progress' and p_status = 'no_show')
    ) then
      raise exception 'invalid_booking_transition';
    end if;
  end if;
  if p_status = 'quoted' and p_total_minor is null then
    raise exception 'quote_price_required';
  end if;
  if p_total_minor is not null and p_total_minor < 0 then
    raise exception 'invalid_quote_price';
  end if;

  update public.service_bookings
  set status = coalesce(p_status, status),
      total_minor = coalesce(p_total_minor, total_minor),
      change_order = coalesce(p_change_order, change_order)
  where id = p_booking_id;
  return jsonb_build_object(
    'id', p_booking_id,
    'status', coalesce(p_status, v_booking.status),
    'total_minor', coalesce(p_total_minor, v_booking.total_minor),
    'change_order', coalesce(p_change_order, v_booking.change_order)
  );
end;
$$;

create or replace function public.set_driver_active_vehicle(p_vehicle_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver_id uuid := auth.uid();
  v_vehicle public.driver_vehicles%rowtype;
begin
  if v_driver_id is null then raise exception 'authentication_required'; end if;
  select * into v_vehicle from public.driver_vehicles
  where id = p_vehicle_id and driver_id = v_driver_id for update;
  if not found then raise exception 'vehicle_not_found'; end if;
  if not v_vehicle.insurance_verified then raise exception 'vehicle_not_verified'; end if;
  update public.driver_vehicles set is_active = false where driver_id = v_driver_id and is_active;
  update public.driver_vehicles set is_active = true where id = p_vehicle_id and driver_id = v_driver_id;
  update public.driver_profiles
  set active_vehicle_class = v_vehicle.vehicle_class
  where profile_id = v_driver_id;
  return v_vehicle.vehicle_class;
end;
$$;

create or replace function public.request_driver_cashout(p_amount_minor bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver_id uuid := auth.uid();
  v_profile public.driver_profiles%rowtype;
  v_account_id uuid;
  v_earned_minor bigint;
  v_reserved_minor bigint;
  v_request public.driver_payout_requests%rowtype;
begin
  if v_driver_id is null then raise exception 'authentication_required'; end if;
  if p_amount_minor is null or p_amount_minor <= 0 then raise exception 'invalid_payout_amount'; end if;
  select * into v_profile from public.driver_profiles
  where profile_id = v_driver_id for update;
  if not found or not v_profile.is_verified then raise exception 'verified_driver_required'; end if;
  if v_profile.payout_bank_details = '{}'::jsonb then raise exception 'bank_details_required'; end if;

  select id into v_account_id from public.ledger_accounts
  where owner_type = 'profile' and profile_id = v_driver_id and account_type = 'driver_payable'
  for update;
  if not found then raise exception 'insufficient_available_balance'; end if;
  select coalesce(sum(case when direction = 'credit' then amount_minor else -amount_minor end), 0)
    into v_earned_minor
  from public.ledger_entries where account_id = v_account_id;
  select coalesce(sum(amount_minor), 0) into v_reserved_minor
  from public.driver_payout_requests
  where driver_id = v_driver_id and status <> 'rejected';
  if p_amount_minor > greatest(v_earned_minor - v_reserved_minor, 0) then
    raise exception 'insufficient_available_balance';
  end if;

  insert into public.driver_payout_requests (driver_id, amount_minor, bank_snapshot)
  values (v_driver_id, p_amount_minor, v_profile.payout_bank_details)
  returning * into v_request;
  return jsonb_build_object(
    'id', v_request.id,
    'amount_minor', v_request.amount_minor,
    'status', v_request.status,
    'created_at', v_request.created_at
  );
end;
$$;

revoke all on function public.create_service_booking(uuid, uuid, uuid, text, timestamptz, jsonb) from public, anon;
revoke all on function public.vendor_verify_service_booking_pin(uuid, text, text) from public, anon;
revoke all on function public.vendor_update_service_booking(uuid, text, bigint, jsonb) from public, anon;
revoke all on function public.set_driver_active_vehicle(uuid) from public, anon;
revoke all on function public.request_driver_cashout(bigint) from public, anon;
grant execute on function public.create_service_booking(uuid, uuid, uuid, text, timestamptz, jsonb) to authenticated;
grant execute on function public.vendor_verify_service_booking_pin(uuid, text, text) to authenticated;
grant execute on function public.vendor_update_service_booking(uuid, text, bigint, jsonb) to authenticated;
grant execute on function public.set_driver_active_vehicle(uuid) to authenticated;
grant execute on function public.request_driver_cashout(bigint) to authenticated;

revoke all on function public.get_owned_vendor_payout_bank_details(uuid) from public, anon;
revoke all on function public.set_owned_vendor_payout_bank_details(uuid, jsonb) from public, anon;
grant execute on function public.get_owned_vendor_payout_bank_details(uuid) to authenticated;
grant execute on function public.set_owned_vendor_payout_bank_details(uuid, jsonb) to authenticated;
revoke all on function public.log_vendor_control_change() from public, anon, authenticated;

drop trigger if exists vendors_log_unified_control_change on public.vendors;
create trigger vendors_log_unified_control_change
  after update on public.vendors
  for each row execute function public.log_vendor_control_change();

revoke select on public.vendors from anon, authenticated;
grant select (
  id, owner_id, display_name, status, payout_tier, created_at, district,
  allow_customer_messaging, banner_url, logo_url, vendor_type, operational_status,
  busy_buffer_minutes, operating_hours, bio, tagline, landmark_directions,
  min_order_minor, auto_accept_orders, fulfillment_mode, packaging_fee_minor,
  vat_registered, vat_number, notification_prefs, service_delivery_mode,
  house_call_radius_km, house_call_free_km, house_call_rate_per_km_minor,
  emergency_callout_active, emergency_surcharge_minor, slot_interval_minutes,
  turnaround_buffer_minutes, simultaneous_capacity, min_lead_time_hours,
  max_advance_days, deposit_percent, cancellation_cutoff_hours,
  noshow_grace_minutes, redo_guarantee_hours, verified_pro_badge
) on public.vendors to anon, authenticated;
grant update (
  vendor_type, operational_status, busy_buffer_minutes, operating_hours,
  bio, tagline, landmark_directions, min_order_minor, auto_accept_orders,
  fulfillment_mode, packaging_fee_minor, vat_registered, vat_number,
  notification_prefs, service_delivery_mode, house_call_radius_km,
  house_call_free_km, house_call_rate_per_km_minor, emergency_callout_active,
  emergency_surcharge_minor, slot_interval_minutes, turnaround_buffer_minutes,
  simultaneous_capacity, min_lead_time_hours, max_advance_days, deposit_percent,
  cancellation_cutoff_hours, noshow_grace_minutes, redo_guarantee_hours
) on public.vendors to authenticated;

drop policy if exists vendors_update_owner_or_manager_controls on public.vendors;
create policy vendors_update_owner_or_manager_controls
  on public.vendors for update to authenticated
  using (
    owner_id = (select auth.uid())
    or private.is_active_vendor_staff(id, 'manager')
  )
  with check (
    owner_id = (select auth.uid())
    or private.is_active_vendor_staff(id, 'manager')
  );

grant update (
  default_substitution_rule, low_data_mode, cutlery_default, notification_prefs
) on public.profiles to authenticated;
grant update (
  duty_status, preferred_zones, heading_home_lat, heading_home_lng,
  active_vehicle_class, max_batch_orders, auto_accept_min_minor,
  payout_bank_details, low_data_mode, battery_saver_gps,
  license_expires_at, disc_expires_at
) on public.driver_profiles to authenticated;

grant insert (stock_qty, low_stock_threshold, is_featured, modifiers, schedule_window,
  materials_included, requires_custom_quote, intake_questions, portfolio_images, bundle_sessions)
  on public.catalog_items to authenticated;
grant update (stock_qty, low_stock_threshold, is_featured, modifiers, schedule_window,
  materials_included, requires_custom_quote, intake_questions, portfolio_images, bundle_sessions)
  on public.catalog_items to authenticated;

revoke all on public.vendor_specialists, public.vendor_blocked_slots,
  public.vendor_promotions, public.service_bookings, public.vendor_audit_logs,
  public.buyer_addresses, public.buyer_favorites_and_lists,
  public.order_disputes_and_reviews, public.driver_vehicles,
  public.driver_payout_requests, public.driver_incident_reports,
  public.account_deletion_requests
  from public, anon, authenticated;

grant select, insert, update, delete on public.vendor_specialists,
  public.vendor_blocked_slots, public.vendor_promotions to authenticated;
grant select (
  id, vendor_id, specialist_id, buyer_id, catalog_item_id, booking_mode,
  scheduled_start, scheduled_end, status, deposit_minor, total_minor,
  intake_answers, change_order, created_at
) on public.service_bookings to authenticated;
grant select on public.vendor_audit_logs to authenticated;
grant select, insert, update, delete on public.buyer_addresses,
  public.buyer_favorites_and_lists to authenticated;
grant select on public.order_disputes_and_reviews to authenticated;
grant insert (
  order_id, booking_id, buyer_id, store_rating, driver_rating,
  punctuality_rating, quality_rating, review_comment, issue_type, evidence_urls
) on public.order_disputes_and_reviews to authenticated;
grant update (vendor_reply, resolution_status) on public.order_disputes_and_reviews to authenticated;
grant select on public.driver_vehicles to authenticated;
grant insert (driver_id, vehicle_class, make_model, registration_plate, disc_expires_at, is_active)
  on public.driver_vehicles to authenticated;
grant update (vehicle_class, make_model, registration_plate, disc_expires_at, is_active)
  on public.driver_vehicles to authenticated;
grant select on public.driver_payout_requests, public.driver_incident_reports to authenticated;
grant insert (driver_id, order_id, incident_type, notes, latitude, longitude, evidence_urls)
  on public.driver_incident_reports to authenticated;

alter table public.vendor_specialists enable row level security;
alter table public.vendor_specialists force row level security;
alter table public.vendor_blocked_slots enable row level security;
alter table public.vendor_blocked_slots force row level security;
alter table public.vendor_promotions enable row level security;
alter table public.vendor_promotions force row level security;
alter table public.service_bookings enable row level security;
alter table public.service_bookings force row level security;
alter table public.vendor_audit_logs enable row level security;
alter table public.vendor_audit_logs force row level security;
alter table public.buyer_addresses enable row level security;
alter table public.buyer_addresses force row level security;
alter table public.buyer_favorites_and_lists enable row level security;
alter table public.buyer_favorites_and_lists force row level security;
alter table public.order_disputes_and_reviews enable row level security;
alter table public.order_disputes_and_reviews force row level security;
alter table public.driver_vehicles enable row level security;
alter table public.driver_vehicles force row level security;
alter table public.driver_payout_requests enable row level security;
alter table public.driver_payout_requests force row level security;
alter table public.driver_incident_reports enable row level security;
alter table public.driver_incident_reports force row level security;
alter table public.account_deletion_requests enable row level security;
alter table public.account_deletion_requests force row level security;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'vendor_specialists', 'vendor_blocked_slots', 'vendor_promotions',
    'service_bookings', 'vendor_audit_logs', 'buyer_addresses',
    'buyer_favorites_and_lists', 'order_disputes_and_reviews',
    'driver_vehicles', 'driver_payout_requests', 'driver_incident_reports',
    'account_deletion_requests'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', v_table || '_owner_or_admin_all', v_table);
    execute format('drop policy if exists %I on public.%I', v_table || '_owner_or_admin_select', v_table);
    execute format('drop policy if exists %I on public.%I', v_table || '_buyer_own_all', v_table);
    execute format('drop policy if exists %I on public.%I', v_table || '_driver_own_all', v_table);
  end loop;
  foreach v_table in array array[
    'vendor_specialists_owner_or_admin_all',
    'vendor_blocked_slots_owner_or_admin_all',
    'vendor_promotions_owner_or_admin_all',
    'service_bookings_select_participants',
    'service_bookings_insert_buyer',
    'service_bookings_update_vendor_or_admin',
    'vendor_audit_logs_select_owner_or_admin',
    'vendor_audit_logs_insert_authorized',
    'buyer_addresses_own_all',
    'buyer_favorites_and_lists_own_all',
    'order_disputes_select_participants',
    'order_disputes_insert_buyer',
    'order_disputes_update_vendor_reply',
    'driver_vehicles_own_all',
    'driver_payout_requests_own_select_insert',
    'driver_incident_reports_own_all',
    'vendor_audit_logs_admin_visibility',
    'account_deletion_requests_own_select_insert',
    'account_deletion_requests_admin_select'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', v_table,
      case
        when v_table like 'vendor_specialists%' then 'vendor_specialists'
        when v_table like 'vendor_blocked_slots%' then 'vendor_blocked_slots'
        when v_table like 'vendor_promotions%' then 'vendor_promotions'
        when v_table like 'service_bookings%' then 'service_bookings'
        when v_table like 'vendor_audit_logs%' then 'vendor_audit_logs'
        when v_table like 'buyer_addresses%' then 'buyer_addresses'
        when v_table like 'buyer_favorites_and_lists%' then 'buyer_favorites_and_lists'
        when v_table like 'order_disputes%' then 'order_disputes_and_reviews'
        when v_table like 'driver_vehicles%' then 'driver_vehicles'
        when v_table like 'driver_payout_requests%' then 'driver_payout_requests'
        when v_table like 'account_deletion_requests%' then 'account_deletion_requests'
        else 'driver_incident_reports'
      end
    );
  end loop;
end;
$$;

create policy vendor_specialists_owner_or_admin_all
  on public.vendor_specialists for all to authenticated
  using (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'technician')
    )
  ))
  with check (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'technician')
    )
  ));

create policy vendor_blocked_slots_owner_or_admin_all
  on public.vendor_blocked_slots for all to authenticated
  using (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'technician')
    )
  ))
  with check (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'technician')
    )
  ));

create policy vendor_promotions_owner_or_admin_all
  on public.vendor_promotions for all to authenticated
  using (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'catalog_clerk')
    )
  ))
  with check (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'catalog_clerk')
    )
  ));

create policy service_bookings_select_participants
  on public.service_bookings for select to authenticated
  using (private.is_unified_control_admin()
    or buyer_id = (select auth.uid())
    or exists (
      select 1 from public.vendors vendor
      where vendor.id = vendor_id and (
        vendor.owner_id = (select auth.uid())
        or private.is_active_vendor_staff(vendor.id, 'manager')
        or private.is_active_vendor_staff(vendor.id, 'cashier_orders')
        or private.is_active_vendor_staff(vendor.id, 'technician')
      )
    ));
create policy service_bookings_insert_buyer
  on public.service_bookings for insert to authenticated
  with check (buyer_id = (select auth.uid()));
create policy service_bookings_update_vendor_or_admin
  on public.service_bookings for update to authenticated
  using (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'cashier_orders')
      or private.is_active_vendor_staff(vendor.id, 'technician')
    )
  ))
  with check (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
      or private.is_active_vendor_staff(vendor.id, 'cashier_orders')
      or private.is_active_vendor_staff(vendor.id, 'technician')
    )
  ));
grant select (
  id, vendor_id, specialist_id, buyer_id, catalog_item_id, booking_mode,
  scheduled_start, scheduled_end, status, deposit_minor, total_minor,
  intake_answers, change_order, created_at
) on public.service_bookings to authenticated;

create policy vendor_audit_logs_select_owner_or_admin
  on public.vendor_audit_logs for select to authenticated
  using (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and vendor.owner_id = (select auth.uid())
  ));
create policy vendor_audit_logs_insert_authorized
  on public.vendor_audit_logs for insert to authenticated
  with check (
    actor_user_id = (select auth.uid())
    and exists (
      select 1 from public.vendors vendor
      where vendor.id = vendor_id and (
        vendor.owner_id = (select auth.uid())
        or private.is_active_vendor_staff(vendor.id, null)
      )
    )
  );

create policy buyer_addresses_own_all
  on public.buyer_addresses for all to authenticated
  using (user_id = (select auth.uid()) or private.is_unified_control_admin())
  with check (user_id = (select auth.uid()) or private.is_unified_control_admin());
create policy buyer_favorites_and_lists_own_all
  on public.buyer_favorites_and_lists for all to authenticated
  using (user_id = (select auth.uid()) or private.is_unified_control_admin())
  with check (user_id = (select auth.uid()) or private.is_unified_control_admin());

create policy order_disputes_select_participants
  on public.order_disputes_and_reviews for select to authenticated
  using (
    private.is_unified_control_admin()
    or buyer_id = (select auth.uid())
    or driver_id = (select auth.uid())
    or exists (
      select 1 from public.vendors vendor
      where vendor.id = vendor_id and (
        vendor.owner_id = (select auth.uid())
        or private.is_active_vendor_staff(vendor.id, 'manager')
      )
    )
  );
create policy order_disputes_insert_buyer
  on public.order_disputes_and_reviews for insert to authenticated
  with check (
    buyer_id = (select auth.uid())
    and (
      (order_id is not null and exists (
        select 1 from public.orders order_row
        where order_row.id = order_id
          and order_row.customer_id = (select auth.uid())
      ))
      or (booking_id is not null and exists (
        select 1 from public.service_bookings booking
        where booking.id = booking_id
          and booking.buyer_id = (select auth.uid())
      ))
    )
  );
create policy order_disputes_update_vendor_reply
  on public.order_disputes_and_reviews for update to authenticated
  using (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
    )
  ))
  with check (private.is_unified_control_admin() or exists (
    select 1 from public.vendors vendor
    where vendor.id = vendor_id and (
      vendor.owner_id = (select auth.uid())
      or private.is_active_vendor_staff(vendor.id, 'manager')
    )
  ));

create policy driver_vehicles_own_all
  on public.driver_vehicles for all to authenticated
  using (driver_id = (select auth.uid()) or private.is_unified_control_admin())
  with check (driver_id = (select auth.uid()) or private.is_unified_control_admin());
create policy driver_payout_requests_own_select_insert
  on public.driver_payout_requests for all to authenticated
  using (driver_id = (select auth.uid()) or private.is_unified_control_admin())
  with check (driver_id = (select auth.uid()) or private.is_unified_control_admin());
create policy driver_incident_reports_own_all
  on public.driver_incident_reports for all to authenticated
  using (driver_id = (select auth.uid()) or private.is_unified_control_admin())
  with check (
    private.is_unified_control_admin()
    or (
      driver_id = (select auth.uid())
      and (
        order_id is null
        or exists (
          select 1 from public.orders order_row
          where order_row.id = order_id
            and order_row.assigned_driver_id = (select auth.uid())
        )
      )
    )
  );

grant select on public.account_deletion_requests to authenticated;
grant insert (user_id, reason) on public.account_deletion_requests to authenticated;
create policy account_deletion_requests_own_select_insert
  on public.account_deletion_requests for all to authenticated
  using (user_id = (select auth.uid()) or private.is_unified_control_admin())
  with check (user_id = (select auth.uid()) or private.is_unified_control_admin());
create policy account_deletion_requests_admin_select
  on public.account_deletion_requests for select to authenticated
  using (private.is_unified_control_admin());

create index if not exists vendor_specialists_vendor_active_idx
  on public.vendor_specialists (vendor_id, is_active);
create index if not exists vendor_blocked_slots_vendor_time_idx
  on public.vendor_blocked_slots (vendor_id, starts_at, ends_at);
create index if not exists service_bookings_vendor_time_idx
  on public.service_bookings (vendor_id, scheduled_start);
create index if not exists service_bookings_buyer_time_idx
  on public.service_bookings (buyer_id, scheduled_start desc);
create index if not exists vendor_audit_logs_vendor_created_idx
  on public.vendor_audit_logs (vendor_id, created_at desc);
create index if not exists buyer_addresses_user_default_idx
  on public.buyer_addresses (user_id, is_default);
create index if not exists buyer_favorites_user_type_idx
  on public.buyer_favorites_and_lists (user_id, list_type);
create unique index if not exists buyer_favorite_store_user_vendor_unique
  on public.buyer_favorites_and_lists (user_id, vendor_id)
  where list_type = 'favorite_store' and vendor_id is not null;
create index if not exists driver_vehicles_driver_active_idx
  on public.driver_vehicles (driver_id, is_active);
create index if not exists driver_incidents_driver_created_idx
  on public.driver_incident_reports (driver_id, created_at desc);
