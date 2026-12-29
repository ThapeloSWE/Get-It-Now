alter table public.order_financials
  drop constraint if exists order_financials_total_matches_pricing;

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
    from pg_constraint
    where conrelid = 'public.order_financials'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%total_paid_minor = items_total_minor + delivery_fee_minor + tips_minor%'
  loop
    execute format('alter table public.order_financials drop constraint %I', v_constraint.conname);
  end loop;
end;
$$;

alter table public.order_financials
  add constraint order_financials_total_matches_pricing
  check (
    total_paid_minor = items_total_minor + delivery_fee_minor + tips_minor
      + coalesce((pricing_snapshot->>'shelf_markup_minor')::bigint, 0)
      + coalesce(
        (pricing_snapshot->>'customer_service_fee_minor')::bigint,
        (pricing_snapshot->>'small_order_fee_minor')::bigint,
        (pricing_snapshot->>'checkout_fee_minor')::bigint,
        0
      )
  );

create or replace function public.live_vehicle_base_fee_minor(p_vehicle_class text)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case p_vehicle_class
    when 'walker' then 1000
    when 'bicycle' then 1200
    when 'e_bike' then 1200
    when 'motorbike' then 1500
    when 'car' then 2200
    when 'bakkie' then 10000
    when 'truck' then 25000
    else null
  end::bigint;
$$;

create or replace function public.live_delivery_fee_breakdown(
  p_distance_m integer,
  p_vehicle_class text,
  p_courier_option text default 'standard_batch',
  p_extra_stops integer default 0
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_base bigint;
  v_distance bigint;
  v_surcharge bigint;
  v_extra bigint;
  v_delivery bigint;
begin
  v_base := public.live_vehicle_base_fee_minor(p_vehicle_class);
  if v_base is null then raise exception 'invalid_vehicle_class'; end if;
  if p_distance_m is null or p_distance_m < 0 or p_distance_m > 200000 then
    raise exception 'invalid_distance';
  end if;
  if p_extra_stops is null or p_extra_stops < 0 or p_extra_stops > 50 then
    raise exception 'invalid_extra_stops';
  end if;
  v_distance := ceil(p_distance_m::numeric / 1000.0)::bigint * 200;
  v_surcharge := case p_courier_option
    when 'priority_express' then 1000
    when 'heavy_bulk' then 2500
    else 0
  end;
  v_extra := public.live_extra_store_fee_minor(p_vehicle_class) * p_extra_stops;
  v_delivery := v_base + v_distance + v_surcharge + v_extra;
  return jsonb_build_object(
    'vehicle_base_minor', v_base,
    'tiered_distance_minor', v_distance,
    'courier_surcharge_minor', v_surcharge,
    'extra_stop_minor', v_extra,
    'delivery_fee_minor', v_delivery,
    'platform_delivery_fee_minor', 0,
    'courier_payout_minor', v_delivery
  );
end;
$$;

create or replace function public.quote_cart(
  p_items jsonb,
  p_route_distance_m integer,
  p_tip_minor bigint default 0,
  p_vehicle_class text default 'bicycle',
  p_courier_option text default 'standard_batch',
  p_extra_stops integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items_total bigint := 0;
  v_volume bigint := 0;
  v_vendor_count integer := 0;
  v_district_count integer := 0;
  v_lines jsonb;
  v_vendors jsonb;
  v_breakdown jsonb;
  v_required text;
  v_delivery bigint;
  v_platform bigint;
  v_courier bigint;
  v_buyer_fee bigint;
  v_shelf_markup bigint := 0;
  v_vendor_payout bigint := 0;
  v_total bigint;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'cart_empty';
  end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'cart_too_large'; end if;
  if p_tip_minor is null or p_tip_minor < 0 or p_tip_minor > 100000 then raise exception 'invalid_tip'; end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'catalog_item_id', ci.id,
      'vendor_id', ci.vendor_id,
      'name', ci.name,
      'quantity', r.qty,
      'unit_price_minor', ci.price_minor,
      'volume_l', ci.volume_l,
      'line_total_minor', ci.price_minor * r.qty
    ) order by ci.vendor_id, ci.id), '[]'::jsonb),
    coalesce(sum(ci.price_minor * r.qty), 0)::bigint,
    coalesce(sum(ci.volume_l * r.qty), 0)::bigint,
    count(distinct ci.vendor_id)::integer,
    count(distinct v.district)::integer,
    case when bool_or(ci.required_vehicle_tier = 'truck') then 'truck'
         when bool_or(ci.required_vehicle_tier = 'bakkie') then 'bakkie'
         when bool_or(ci.required_vehicle_tier = 'car') then 'car'
         else 'any' end
  into v_lines, v_items_total, v_volume, v_vendor_count, v_district_count, v_required
  from (
    select (entry->>'catalog_item_id')::uuid id, sum((entry->>'quantity')::integer)::integer qty
    from jsonb_array_elements(p_items) entry
    group by 1
  ) r
  join public.catalog_items ci on ci.id = r.id
  join public.vendors v on v.id = ci.vendor_id
  where ci.is_available and v.status = 'active';

  if v_items_total < 100 then raise exception 'minimum_item_subtotal_not_met'; end if;
  if v_district_count <> 1 then raise exception 'cart_multiple_corridors_not_allowed'; end if;
  if v_required = 'truck' and p_vehicle_class <> 'truck' then raise exception 'required_vehicle_tier truck';
  elsif v_required = 'bakkie' and p_vehicle_class not in ('bakkie', 'truck') then raise exception 'required_vehicle_tier bakkie';
  elsif v_required = 'car' and p_vehicle_class not in ('car', 'bakkie', 'truck') then raise exception 'required_vehicle_tier car';
  end if;

  v_breakdown := public.live_delivery_fee_breakdown(
    p_route_distance_m, p_vehicle_class, p_courier_option, p_extra_stops
  );
  v_delivery := (v_breakdown->>'delivery_fee_minor')::bigint;
  v_platform := (v_breakdown->>'platform_delivery_fee_minor')::bigint;
  v_courier := (v_breakdown->>'courier_payout_minor')::bigint;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'vendor_id', s.vendor_id,
      'payout_schedule', s.payout_schedule,
      'payout_tier', s.payout_tier,
      'commission_rate_bps', s.markup_bps,
      'item_subtotal_minor', s.subtotal,
      'shelf_markup_minor', s.markup_minor,
      'commission_minor', s.markup_minor,
      'vendor_share_minor', s.subtotal,
      'vendor_payout_minor', s.subtotal
    ) order by s.vendor_id), '[]'::jsonb),
    coalesce(sum(s.markup_minor), 0)::bigint,
    coalesce(sum(s.subtotal), 0)::bigint
  into v_vendors, v_shelf_markup, v_vendor_payout
  from (
    select
      ci.vendor_id,
      coalesce(v.payout_schedule, 'weekly') payout_schedule,
      v.payout_tier::text payout_tier,
      case when coalesce(v.payout_schedule, 'weekly') = '48h' then 1500 else 1200 end markup_bps,
      sum(ci.price_minor * r.qty)::bigint subtotal,
      round(sum(ci.price_minor * r.qty)::numeric
        * case when coalesce(v.payout_schedule, 'weekly') = '48h' then 1500 else 1200 end
        / 10000.0)::bigint markup_minor
    from (
      select (entry->>'catalog_item_id')::uuid id, sum((entry->>'quantity')::integer)::integer qty
      from jsonb_array_elements(p_items) entry
      group by 1
    ) r
    join public.catalog_items ci on ci.id = r.id
    join public.vendors v on v.id = ci.vendor_id
    group by ci.vendor_id, v.payout_schedule, v.payout_tier
  ) s;

  v_buyer_fee := case when v_items_total + v_shelf_markup >= 5000 then 0 else 100 end;
  v_total := v_items_total + v_shelf_markup + v_delivery + coalesce(p_tip_minor, 0) + v_buyer_fee;

  return jsonb_build_object(
    'rule_version', '20261224-shelf-markup-v1',
    'lines', v_lines,
    'vendors', v_vendors,
    'vendor_count', v_vendor_count,
    'volume_l', v_volume,
    'vehicle_class', p_vehicle_class,
    'required_vehicle_tier', v_required,
    'distance_m', p_route_distance_m,
    'items_total_minor', v_items_total,
    'shelf_markup_minor', v_shelf_markup,
    'vendor_payout_minor', v_vendor_payout,
    'vehicle_base_fee_minor', (v_breakdown->>'vehicle_base_minor')::bigint,
    'base_fee_minor', (v_breakdown->>'vehicle_base_minor')::bigint,
    'distance_fee_minor', (v_breakdown->>'tiered_distance_minor')::bigint,
    'batching_fee_minor', 0,
    'checkout_fee_minor', v_buyer_fee,
    'customer_service_fee_minor', v_buyer_fee,
    'gateway_fee_minor', 0,
    'delivery_fee_minor', v_delivery,
    'platform_delivery_fee_minor', v_platform,
    'courier_payout_minor', v_courier,
    'tips_minor', coalesce(p_tip_minor, 0),
    'total_minor', v_total,
    'bnpl_available', v_total >= 10000
  );
end;
$$;

create or replace function public.create_order_from_cart(
  p_customer_id uuid,
  p_items jsonb,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_route_distance_m integer,
  p_route_source text,
  p_provider public.payment_provider,
  p_client_request_id text,
  p_tip_minor bigint,
  p_vehicle_class text,
  p_courier_option text,
  p_extra_stops integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.orders%rowtype;
  v_attempt public.payment_attempts%rowtype;
  v_quote jsonb;
  v_order_id uuid;
  v_ov_id uuid;
  v_vendor record;
  v_attempt_id uuid := gen_random_uuid();
  v_reference text;
begin
  if p_customer_id is null or not exists (select 1 from public.profiles where id = p_customer_id) then
    raise exception 'customer_not_found';
  end if;
  if p_dropoff_lat is null or p_dropoff_lng is null
     or p_dropoff_lat not between -90 and 90
     or p_dropoff_lng not between -180 and 180 then
    raise exception 'invalid_dropoff';
  end if;
  if p_route_source is null or length(p_route_source) not between 1 and 60 then
    raise exception 'route_source_required';
  end if;
  if p_client_request_id is null or length(p_client_request_id) not between 8 and 100 then
    raise exception 'client_request_id_required';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_customer_id::text || ':' || p_client_request_id, 0)
  );

  select * into v_existing
  from public.orders
  where customer_id = p_customer_id and client_request_id = p_client_request_id;
  if found then
    select * into v_attempt
    from public.payment_attempts
    where order_id = v_existing.id
    order by created_at, id
    limit 1;
    return jsonb_build_object(
      'replayed', true,
      'order_id', v_existing.id,
      'order_status', v_existing.status,
      'payment_attempt_id', v_attempt.id,
      'payment_reference', v_attempt.provider_reference,
      'payment_status', v_attempt.status,
      'amount_minor', v_attempt.amount_minor,
      'currency', 'ZAR'
    );
  end if;

  v_quote := public.quote_cart(
    p_items, p_route_distance_m, p_tip_minor, p_vehicle_class, p_courier_option, p_extra_stops
  );

  insert into public.orders (customer_id, dropoff_location, client_request_id)
  values (
    p_customer_id,
    extensions.st_setsrid(extensions.st_makepoint(p_dropoff_lng, p_dropoff_lat), 4326)::extensions.geography,
    p_client_request_id
  )
  returning id into v_order_id;

  update public.orders
  set vehicle_class = p_vehicle_class,
      courier_option = p_courier_option,
      corridor_extra_stops = p_extra_stops,
      vendor_payout_minor = (v_quote->>'vendor_payout_minor')::bigint,
      vendor_shelf_markup_minor = (v_quote->>'shelf_markup_minor')::bigint,
      delivery_fee_minor = (v_quote->>'delivery_fee_minor')::bigint,
      platform_delivery_fee_minor = (v_quote->>'platform_delivery_fee_minor')::bigint,
      courier_payout_minor = (v_quote->>'courier_payout_minor')::bigint
  where id = v_order_id;

  for v_vendor in
    select x.vendor_id, x.payout_tier, x.commission_rate_bps,
           x.item_subtotal_minor, x.commission_minor, x.vendor_share_minor
    from jsonb_to_recordset(v_quote->'vendors') as x(
      vendor_id uuid, payout_tier text, commission_rate_bps integer,
      item_subtotal_minor bigint, commission_minor bigint, vendor_share_minor bigint
    )
    order by x.vendor_id
  loop
    insert into public.order_vendors (order_id, vendor_id)
    values (v_order_id, v_vendor.vendor_id)
    returning id into v_ov_id;

    insert into public.order_vendor_financials
      (order_vendor_id, item_subtotal_minor, commission_rate_bps, commission_minor,
       vendor_share_minor, payout_tier_snapshot)
    values
      (v_ov_id, v_vendor.item_subtotal_minor, v_vendor.commission_rate_bps,
       v_vendor.commission_minor, v_vendor.vendor_share_minor,
       v_vendor.payout_tier::public.vendor_payout_tier);

    insert into public.order_items
      (order_vendor_id, catalog_item_id, item_name_snapshot, quantity,
       unit_price_minor, volume_l_snapshot)
    select v_ov_id, x.catalog_item_id, x.name, x.quantity, x.unit_price_minor, x.volume_l
    from jsonb_to_recordset(v_quote->'lines') as x(
      catalog_item_id uuid, vendor_id uuid, name text, quantity integer,
      unit_price_minor bigint, volume_l integer
    )
    where x.vendor_id = v_vendor.vendor_id;
  end loop;

  insert into public.order_financials
    (order_id, items_total_minor, base_fee_minor, batching_fee_minor, distance_fee_minor,
     delivery_fee_minor, tips_minor, total_paid_minor, distance_m, pricing_snapshot)
  values (
    v_order_id,
    (v_quote->>'items_total_minor')::bigint,
    (v_quote->>'base_fee_minor')::bigint,
    (v_quote->>'batching_fee_minor')::bigint,
    (v_quote->>'distance_fee_minor')::bigint,
    (v_quote->>'delivery_fee_minor')::bigint,
    (v_quote->>'tips_minor')::bigint,
    (v_quote->>'total_minor')::bigint,
    p_route_distance_m,
    (v_quote - 'lines' - 'vendors')
      || jsonb_build_object('route_source', p_route_source, 'priced_at', now())
  );

  v_reference := 'GI' || replace(v_attempt_id::text, '-', '');
  insert into public.payment_attempts
    (id, order_id, provider, status, amount_minor, provider_reference, idempotency_key)
  values (
    v_attempt_id, v_order_id, p_provider, 'pending',
    (v_quote->>'total_minor')::bigint, v_reference,
    'payment:' || v_order_id::text || ':initial'
  );

  insert into public.order_status_events (order_id, actor_profile_id, from_status, to_status, reason)
  values (v_order_id, p_customer_id, null, 'pending_payment', 'order created');

  return jsonb_build_object(
    'replayed', false,
    'order_id', v_order_id,
    'order_status', 'pending_payment',
    'payment_attempt_id', v_attempt_id,
    'payment_reference', v_reference,
    'payment_status', 'pending',
    'amount_minor', (v_quote->>'total_minor')::bigint,
    'currency', 'ZAR',
    'quote', v_quote - 'lines' - 'vendors'
  );
end;
$$;

create or replace function public.create_order_from_cart(
  p_customer_id uuid,
  p_items jsonb,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_route_distance_m integer,
  p_route_source text,
  p_provider public.payment_provider,
  p_client_request_id text,
  p_tip_minor bigint default 0
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.create_order_from_cart(
    p_customer_id, p_items, p_dropoff_lat, p_dropoff_lng, p_route_distance_m,
    p_route_source, p_provider, p_client_request_id, p_tip_minor, 'bicycle', 'standard_batch', 0
  );
$$;

create or replace function private.post_order_completion_ledger(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_fin public.order_financials%rowtype;
  v_tx uuid := gen_random_uuid();
  v_prefix text := 'order:' || p_order_id::text || ':completion:';
  v_driver_share bigint;
  v_platform_delivery bigint;
  v_service_fee bigint;
  v_is_new_pricing boolean;
  v_vendor record;
  v_credits bigint := 0;
  v_vendor_items bigint := 0;
  v_escrow uuid;
  v_driver_account uuid;
  v_platform_delivery_account uuid;
  v_platform_commission_account uuid;
begin
  if exists (
    select 1 from public.ledger_entries where idempotency_key = v_prefix || 'escrow_debit'
  ) then
    return;
  end if;

  select * into v_order from public.orders where id = p_order_id;
  select * into v_fin from public.order_financials where order_id = p_order_id;
  if v_order.id is null or v_fin.order_id is null or v_order.assigned_driver_id is null then
    raise exception 'order % is not ready for ledger posting', p_order_id;
  end if;

  v_is_new_pricing := v_fin.pricing_snapshot->>'rule_version' = '20261224-shelf-markup-v1';
  v_driver_share := case when v_is_new_pricing then v_fin.delivery_fee_minor
    else (v_fin.delivery_fee_minor * 80) / 100 end;
  v_platform_delivery := v_fin.delivery_fee_minor - v_driver_share;
  v_service_fee := coalesce((v_fin.pricing_snapshot->>'customer_service_fee_minor')::bigint, 0);

  v_escrow := private.ledger_account('platform', null, null, 'escrow_clearing');
  v_driver_account := private.ledger_account(
    'profile', v_order.assigned_driver_id, null, 'driver_payable'
  );
  v_platform_delivery_account := private.ledger_account(
    'platform', null, null, 'platform_delivery_revenue'
  );
  v_platform_commission_account := private.ledger_account(
    'platform', null, null, 'platform_commission_revenue'
  );

  insert into public.ledger_entries
    (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
  values
    (v_tx, v_escrow, p_order_id, 'debit', v_fin.total_paid_minor, 'escrow_release', v_prefix || 'escrow_debit');

  if v_driver_share > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_driver_account, p_order_id, 'credit', v_driver_share, 'driver_delivery_share', v_prefix || 'driver_delivery_share');
    v_credits := v_credits + v_driver_share;
  end if;

  if v_fin.tips_minor > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_driver_account, p_order_id, 'credit', v_fin.tips_minor, 'driver_tip', v_prefix || 'driver_tip');
    v_credits := v_credits + v_fin.tips_minor;
  end if;

  if v_platform_delivery > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values
      (v_tx, v_platform_delivery_account, p_order_id, 'credit', v_platform_delivery, 'platform_delivery_share', v_prefix || 'platform_delivery_share');
    v_credits := v_credits + v_platform_delivery;
  end if;

  for v_vendor in
    select ov.id as order_vendor_id, ov.vendor_id, f.item_subtotal_minor,
           f.commission_minor, f.vendor_share_minor
    from public.order_vendors ov
    join public.order_vendor_financials f on f.order_vendor_id = ov.id
    where ov.order_id = p_order_id
    order by ov.id
  loop
    if v_vendor.vendor_share_minor > 0 then
      insert into public.ledger_entries
        (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
      values (
        v_tx,
        private.ledger_account('vendor', null, v_vendor.vendor_id, 'vendor_payable'),
        p_order_id, 'credit', v_vendor.vendor_share_minor, 'vendor_share',
        v_prefix || 'vendor_share:' || v_vendor.order_vendor_id::text
      );
      v_credits := v_credits + v_vendor.vendor_share_minor;
    end if;

    if v_vendor.commission_minor > 0 then
      insert into public.ledger_entries
        (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
      values (
        v_tx, v_platform_commission_account, p_order_id, 'credit',
        v_vendor.commission_minor, case when v_is_new_pricing then 'platform_shelf_markup' else 'platform_commission' end,
        v_prefix || 'commission:' || v_vendor.order_vendor_id::text
      );
      v_credits := v_credits + v_vendor.commission_minor;
    end if;

    v_vendor_items := v_vendor_items + v_vendor.item_subtotal_minor;
  end loop;

  if v_service_fee > 0 then
    insert into public.ledger_entries
      (financial_transaction_id, account_id, order_id, direction, amount_minor, entry_type, idempotency_key)
    values (
      v_tx, v_platform_commission_account, p_order_id, 'credit',
      v_service_fee, 'buyer_service_fee', v_prefix || 'buyer_service_fee'
    );
    v_credits := v_credits + v_service_fee;
  end if;

  if v_vendor_items <> v_fin.items_total_minor then
    raise exception 'vendor subtotals (%) do not match order items total (%)',
      v_vendor_items, v_fin.items_total_minor;
  end if;

  if v_credits <> v_fin.total_paid_minor then
    raise exception 'ledger posting unbalanced for order %: credits % vs debit %',
      p_order_id, v_credits, v_fin.total_paid_minor;
  end if;
end;
$$;

create or replace function public.vendor_staff_order_queue(p_vendor_id uuid)
returns table (
  vendor_order_id uuid,
  order_id uuid,
  order_status text,
  workflow_status text,
  created_at timestamptz,
  items jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_is_owner boolean;
  v_role text;
begin
  select vendor.owner_id = auth.uid() into v_is_owner
  from public.vendors vendor where vendor.id = p_vendor_id;
  select staff.staff_role into v_role
  from public.vendor_staff staff
  where staff.vendor_id = p_vendor_id and staff.user_id = auth.uid() and staff.is_active
  limit 1;
  if not coalesce(v_is_owner, false)
     and coalesce(v_role, '') not in ('manager', 'cashier_orders', 'dispatch_handoff')
  then raise exception 'vendor_access_denied'; end if;
  return query
  select ov.id, ov.order_id, order_row.status::text,
         coalesce(workflow.status, 'received'), ov.created_at,
         jsonb_agg(jsonb_build_object(
           'name', line.item_name_snapshot,
           'quantity', line.quantity,
           'grossMinor', line.unit_price_minor * line.quantity,
           'commissionMinor', round((line.unit_price_minor * line.quantity)
             * financials.commission_rate_bps
             / 10000.0)::bigint,
           'netMinor', case when order_financials.pricing_snapshot->>'rule_version' = '20261224-shelf-markup-v1'
             then line.unit_price_minor * line.quantity
             else (line.unit_price_minor * line.quantity) - round((line.unit_price_minor * line.quantity)
               * financials.commission_rate_bps
               / 10000.0)::bigint end,
           'vehicleClass', coalesce(order_row.vehicle_class, 'bicycle')
         ) order by line.id)
  from public.order_vendors ov
  join public.orders order_row on order_row.id = ov.order_id
  join public.order_financials order_financials on order_financials.order_id = order_row.id
  join public.order_vendor_financials financials on financials.order_vendor_id = ov.id
  join public.order_items line on line.order_vendor_id = ov.id
  left join public.vendor_order_workflow workflow on workflow.order_vendor_id = ov.id
  where ov.vendor_id = p_vendor_id
  group by ov.id, ov.order_id, order_row.status, workflow.status, ov.created_at,
           order_row.vehicle_class, order_financials.pricing_snapshot, financials.commission_rate_bps
  order by ov.created_at desc;
end;
$$;

revoke all on function public.quote_cart(jsonb, integer, bigint, text, text, integer) from public, anon;
grant execute on function public.quote_cart(jsonb, integer, bigint, text, text, integer) to service_role;
revoke all on function public.create_order_from_cart(
  uuid, jsonb, double precision, double precision, integer, text, public.payment_provider, text,
  bigint, text, text, integer
) from public, anon, authenticated;
grant execute on function public.create_order_from_cart(
  uuid, jsonb, double precision, double precision, integer, text, public.payment_provider, text,
  bigint, text, text, integer
) to service_role;
revoke all on function private.post_order_completion_ledger(uuid) from public, anon, authenticated;
revoke all on function public.vendor_staff_order_queue(uuid) from public, anon;
grant execute on function public.vendor_staff_order_queue(uuid) to authenticated;
