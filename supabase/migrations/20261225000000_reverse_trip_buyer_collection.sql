alter table public.catalog_items
  add column if not exists requires_buyer_collection boolean not null default false,
  add column if not exists collection_type text not null default 'none',
  add column if not exists preparation_state text,
  add column if not exists livestock_class text,
  add column if not exists item_weight_kg numeric(10, 2),
  add column if not exists is_fuel_bundle boolean not null default false;

do $product_columns$
begin
  if to_regclass('public.products') is not null then
    execute 'alter table public.products
      add column if not exists requires_buyer_collection boolean not null default false,
      add column if not exists collection_type text not null default ''none''';
  end if;
end
$product_columns$;

alter table public.order_items
  add column if not exists category_snapshot text,
  add column if not exists requires_buyer_collection boolean not null default false,
  add column if not exists collection_type text not null default 'none',
  add column if not exists preparation_state text,
  add column if not exists livestock_class_snapshot text,
  add column if not exists item_weight_kg_snapshot numeric(10, 2),
  add column if not exists required_vehicle_tier_snapshot text;

alter table public.orders
  add column if not exists is_reverse_trip boolean not null default false,
  add column if not exists buyer_collection_status text not null default 'completed',
  add column if not exists buyer_collection_delivered_vendor_ids uuid[] not null default '{}'::uuid[],
  add column if not exists collection_notes text,
  add column if not exists collection_count integer not null default 0,
  add column if not exists reverse_trip_fee numeric(10, 2) not null default 0.00,
  add column if not exists age_verification_acknowledged_at timestamptz;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'catalog_items_collection_type_check') then
    alter table public.catalog_items add constraint catalog_items_collection_type_check
      check (collection_type in ('empties', 'crates', 'gas_cylinder', 'none'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'catalog_items_preparation_state_check') then
    alter table public.catalog_items add constraint catalog_items_preparation_state_check
      check (preparation_state is null or preparation_state in ('raw_butchery', 'hot_shisanyama'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'catalog_items_livestock_class_check') then
    alter table public.catalog_items add constraint catalog_items_livestock_class_check
      check (livestock_class is null or livestock_class in ('poultry', 'smallstock', 'cattle'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'catalog_items_item_weight_kg_check') then
    alter table public.catalog_items add constraint catalog_items_item_weight_kg_check
      check (item_weight_kg is null or item_weight_kg >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'order_items_collection_type_check') then
    alter table public.order_items add constraint order_items_collection_type_check
      check (collection_type in ('empties', 'crates', 'gas_cylinder', 'none'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_buyer_collection_status_check') then
    alter table public.orders add constraint orders_buyer_collection_status_check
      check (buyer_collection_status in ('pending_collection', 'collected', 'delivered_to_store', 'completed'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_reverse_trip_fee_check') then
    alter table public.orders add constraint orders_reverse_trip_fee_check
      check (reverse_trip_fee >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_collection_count_check') then
    alter table public.orders add constraint orders_collection_count_check
      check (collection_count between 0 and 999);
  end if;
end
$constraints$;

do $migrate_functions$
declare
  v_definition text;
  v_old text;
begin
  v_definition := pg_get_functiondef(
    'public.quote_cart(jsonb,integer,bigint,text,text,integer)'::regprocedure
  );
  v_definition := replace(v_definition, E'\r\n', E'\n');
  v_old := 'p_route_distance_m integer, p_tip_minor bigint DEFAULT 0';
  if position(v_old in v_definition) = 0 then
    raise exception 'quote_cart definition has changed; reverse-trip pricing migration needs review';
  end if;
  v_definition := replace(v_definition, v_old,
    'p_route_distance_m integer, p_reverse_trip boolean DEFAULT false, p_tip_minor bigint DEFAULT 0');
  v_definition := replace(v_definition, '  v_delivery bigint;',
    '  v_delivery bigint;' || E'\n  v_reverse_trip_fee bigint := 0;');

  v_old := $old$
    case when bool_or(ci.required_vehicle_tier = 'truck') then 'truck'
         when bool_or(ci.required_vehicle_tier = 'bakkie') then 'bakkie'
         when bool_or(ci.required_vehicle_tier = 'car') then 'car'
         else 'any' end
  $old$;
  v_old := replace(v_old, E'\r\n', E'\n');
  if position(v_old in v_definition) = 0 then
    raise exception 'quote_cart vehicle-tier calculation has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old, $new$
    case when bool_or(ci.required_vehicle_tier = 'truck'
                      or (lower(ci.category) = 'livestock' and ci.livestock_class = 'cattle')) then 'truck'
         when bool_or(ci.required_vehicle_tier = 'bakkie'
                      or (lower(ci.category) = 'livestock' and ci.livestock_class = 'smallstock')) then 'bakkie'
         when bool_or(ci.required_vehicle_tier = 'car'
                      or (lower(ci.category) = 'livestock' and ci.livestock_class = 'poultry')
                      or (lower(ci.category) = 'braai_meat'
                          and (coalesce(ci.item_weight_kg, 0) >= 5 or ci.is_fuel_bundle))) then 'car'
         else 'any' end
  $new$);

  v_old := 'v_delivery := (v_breakdown->>''delivery_fee_minor'')::bigint;';
  if position(v_old in v_definition) = 0 then
    raise exception 'quote_cart delivery calculation has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old, $new$
  if p_reverse_trip and not exists (
    select 1
    from jsonb_array_elements(p_items) entry
    join public.catalog_items ci on ci.id = (entry->>'catalog_item_id')::uuid
    where ci.is_available and ci.requires_buyer_collection
  ) then
    raise exception 'reverse_trip_requires_returnable_items';
  end if;
  v_reverse_trip_fee := case when p_reverse_trip then 1500 else 0 end;
  v_delivery := (v_breakdown->>'delivery_fee_minor')::bigint + v_reverse_trip_fee;
  $new$);
  v_old := 'v_courier := (v_breakdown->>''courier_payout_minor'')::bigint;';
  if position(v_old in v_definition) = 0 then
    raise exception 'quote_cart courier calculation has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old,
    'v_courier := (v_breakdown->>''courier_payout_minor'')::bigint + v_reverse_trip_fee;');

  v_old := $old$    'delivery_fee_minor', v_delivery,$old$;
  if position(v_old in v_definition) = 0 then
    raise exception 'quote_cart response shape has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old,
    $new$    'delivery_fee_minor', v_delivery,
    'reverse_trip_fee_minor', v_reverse_trip_fee,$new$);
  execute v_definition;

  v_definition := pg_get_functiondef(
    'public.create_order_from_cart(uuid,jsonb,double precision,double precision,integer,text,public.payment_provider,text,bigint,text,text,integer)'::regprocedure
  );
  v_definition := replace(v_definition, E'\r\n', E'\n');
  v_old := 'p_extra_stops integer' ;
  if position(v_old in v_definition) = 0 then
    raise exception 'create_order_from_cart definition has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old,
    'p_extra_stops integer, p_reverse_trip boolean, p_collection_count integer, p_collection_notes text, p_age_verified boolean');

  v_old := $old$  if p_route_source is null or length(p_route_source) not between 1 and 60 then
    raise exception 'route_source_required';
  end if;
  $old$;
  v_old := replace(v_old, E'\r\n', E'\n');
  if position(v_old in v_definition) = 0 then
    raise exception 'create_order_from_cart validation has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old, $new$  if p_route_source is null or length(p_route_source) not between 1 and 60 then
    raise exception 'route_source_required';
  end if;
  if p_reverse_trip and (
    p_collection_count is null or p_collection_count < 1 or p_collection_count > 999
    or p_collection_notes is null or length(trim(p_collection_notes)) = 0
    or length(p_collection_notes) > 1000
  ) then
    raise exception 'invalid_collection_details';
  end if;
  if p_reverse_trip and not exists (
    select 1 from jsonb_array_elements(p_items) entry
    join public.catalog_items ci on ci.id = (entry->>'catalog_item_id')::uuid
    where ci.is_available and ci.requires_buyer_collection
  ) then
    raise exception 'reverse_trip_requires_returnable_items';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) entry
    join public.catalog_items ci on ci.id = (entry->>'catalog_item_id')::uuid
    where lower(ci.category) = 'alcohol'
  ) and not p_age_verified then
    raise exception 'age_verification_required';
  end if;
  $new$);

  v_old := 'p_items, p_route_distance_m, p_tip_minor, p_vehicle_class, p_courier_option, p_extra_stops';
  if position(v_old in v_definition) = 0 then
    raise exception 'create_order_from_cart quote call has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old,
    'p_items, p_route_distance_m, p_reverse_trip, p_tip_minor, p_vehicle_class, p_courier_option, p_extra_stops');

  v_old := $old$      courier_payout_minor = (v_quote->>'courier_payout_minor')::bigint
  where id = v_order_id;$old$;
  v_old := replace(v_old, E'\r\n', E'\n');
  if position(v_old in v_definition) = 0 then
    raise exception 'create_order_from_cart order update has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old, $new$      courier_payout_minor = (v_quote->>'courier_payout_minor')::bigint,
      is_reverse_trip = p_reverse_trip,
      buyer_collection_status = case when p_reverse_trip then 'pending_collection' else 'completed' end,
      collection_notes = case when p_reverse_trip then trim(p_collection_notes) else null end,
      collection_count = case when p_reverse_trip then p_collection_count else 0 end,
      reverse_trip_fee = ((v_quote->>'reverse_trip_fee_minor')::numeric / 100),
      age_verification_acknowledged_at = case
        when p_age_verified and exists (
          select 1 from jsonb_array_elements(p_items) entry
          join public.catalog_items ci on ci.id = (entry->>'catalog_item_id')::uuid
          where lower(ci.category) = 'alcohol'
        ) then now()
        else null
      end
  where id = v_order_id;$new$);

  v_old := $old$    insert into public.order_items
      (order_vendor_id, catalog_item_id, item_name_snapshot, quantity,
       unit_price_minor, volume_l_snapshot)
    select v_ov_id, x.catalog_item_id, x.name, x.quantity, x.unit_price_minor, x.volume_l
    from jsonb_to_recordset(v_quote->'lines') as x(
      catalog_item_id uuid, vendor_id uuid, name text, quantity integer,
      unit_price_minor bigint, volume_l integer
    )
    where x.vendor_id = v_vendor.vendor_id;$old$;
  v_old := replace(v_old, E'\r\n', E'\n');
  if position(v_old in v_definition) = 0 then
    raise exception 'create_order_from_cart item snapshot has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old, $new$    insert into public.order_items
      (order_vendor_id, catalog_item_id, item_name_snapshot, quantity,
       unit_price_minor, volume_l_snapshot, category_snapshot,
       requires_buyer_collection, collection_type, preparation_state,
       livestock_class_snapshot, item_weight_kg_snapshot, required_vehicle_tier_snapshot)
    select v_ov_id, x.catalog_item_id, x.name, x.quantity, x.unit_price_minor, x.volume_l,
           ci.category, ci.requires_buyer_collection, ci.collection_type, ci.preparation_state,
           ci.livestock_class, ci.item_weight_kg, ci.required_vehicle_tier
    from jsonb_to_recordset(v_quote->'lines') as x(
      catalog_item_id uuid, vendor_id uuid, name text, quantity integer,
      unit_price_minor bigint, volume_l integer
    )
    join public.catalog_items ci on ci.id = x.catalog_item_id
    where x.vendor_id = v_vendor.vendor_id;$new$);
  execute v_definition;
end
$migrate_functions$;

create or replace function public.find_eligible_dispatch_drivers(
  p_order_id uuid,
  p_radius_m integer default 5000,
  p_limit integer default 20,
  p_max_location_age interval default interval '3 minutes'
)
returns table (
  driver_id uuid,
  daily_deliveries_assigned integer,
  distance_m double precision
)
language sql
stable
security definer
set search_path = ''
as $$
  with order_load as (
    select
      coalesce(sum(oi.volume_l_snapshot::bigint * oi.quantity), 0) as volume_l,
      coalesce(max(greatest(
        case
          when oi.category_snapshot = 'livestock' and oi.livestock_class_snapshot = 'cattle' then 5
          when oi.category_snapshot = 'livestock' and oi.livestock_class_snapshot = 'smallstock' then 4
          when oi.category_snapshot = 'livestock' and oi.livestock_class_snapshot = 'poultry' then 3
          when oi.category_snapshot = 'braai_meat' and (
            coalesce(oi.item_weight_kg_snapshot, 0) >= 5
            or coalesce(ci.is_fuel_bundle, false)
          ) then 3
          else 1
        end,
        case oi.required_vehicle_tier_snapshot
          when 'truck' then 5
          when 'bakkie' then 4
          when 'car' then 3
          else 1
        end
      )), 1) as minimum_vehicle_tier
    from public.order_vendors ov
    join public.order_items oi on oi.order_vendor_id = ov.id
    left join public.catalog_items ci on ci.id = oi.catalog_item_id
    where ov.order_id = p_order_id
  ),
  required as (
    select
      volume_l,
      greatest(
        case
          when volume_l <= 250 then 'class_1'::public.vehicle_class
          when volume_l <= 450 then 'class_2'::public.vehicle_class
          when volume_l <= 900 then 'class_3'::public.vehicle_class
          when volume_l <= 2500 then 'class_4'::public.vehicle_class
          else 'class_5'::public.vehicle_class
        end,
        case minimum_vehicle_tier
          when 5 then 'class_5'::public.vehicle_class
          when 4 then 'class_4'::public.vehicle_class
          when 3 then 'class_3'::public.vehicle_class
          when 2 then 'class_2'::public.vehicle_class
          else 'class_1'::public.vehicle_class
        end
      ) as required_class
    from order_load
  ),
  pickups as (
    select v.location
    from public.order_vendors ov
    join public.vendors v on v.id = ov.vendor_id
    where ov.order_id = p_order_id
      and v.location is not null
  )
  select
    dp.profile_id,
    dp.daily_deliveries_assigned,
    min(extensions.st_distance(dp.last_location, p.location)) as distance_m
  from public.driver_profiles dp
  cross join required r
  join pickups p on extensions.st_dwithin(dp.last_location, p.location, p_radius_m)
  where dp.is_verified
    and dp.is_online
    and dp.last_location is not null
    and dp.location_updated_at >= now() - p_max_location_age
    and dp.vehicle_class >= r.required_class
    and dp.max_volume_l >= r.volume_l
    and not exists (
      select 1
      from public.order_vendors ov
      join public.vendors v on v.id = ov.vendor_id
      where ov.order_id = p_order_id and v.location is null
    )
    and not exists (
      select 1 from public.dispatch_offers d
      where d.order_id = p_order_id and d.driver_id = dp.profile_id
    )
    and not exists (
      select 1 from public.dispatch_offers d
      where d.driver_id = dp.profile_id
        and d.status = 'offered'
        and d.expires_at > now()
    )
    and not exists (
      select 1 from public.orders o
      where o.assigned_driver_id = dp.profile_id
        and o.status in ('assigned', 'in_progress')
    )
  group by dp.profile_id, dp.daily_deliveries_assigned, dp.last_assigned_at
  order by
    dp.daily_deliveries_assigned asc,
    dp.last_assigned_at asc nulls first,
    min(extensions.st_distance(dp.last_location, p.location)) asc,
    dp.profile_id asc
  limit p_limit;
$$;

revoke all on function public.quote_cart(jsonb, integer, boolean, bigint, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.quote_cart(jsonb, integer, boolean, bigint, text, text, integer)
  to service_role;
revoke all on function public.create_order_from_cart(
  uuid, jsonb, double precision, double precision, integer, text, public.payment_provider,
  text, bigint, text, text, integer, boolean, integer, text, boolean
) from public, anon, authenticated;
grant execute on function public.create_order_from_cart(
  uuid, jsonb, double precision, double precision, integer, text, public.payment_provider,
  text, bigint, text, text, integer, boolean, integer, text, boolean
) to service_role;

create or replace function public.advance_reverse_trip_collection(
  p_order_id uuid,
  p_driver_id uuid,
  p_leg text,
  p_latitude double precision,
  p_longitude double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_store_vendor_ids uuid[];
  v_remaining_store_count integer;
begin
  if p_order_id is null or p_driver_id is null
     or p_leg not in ('collect_from_buyer', 'deliver_to_store')
     or p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    return jsonb_build_object('ok', false, 'code', 'invalid_collection_details');
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.assigned_driver_id is distinct from p_driver_id then
    return jsonb_build_object('ok', false, 'code', 'not_assigned');
  end if;
  if not v_order.is_reverse_trip or v_order.status not in ('assigned', 'in_progress') then
    return jsonb_build_object('ok', false, 'code', 'reverse_trip_not_active');
  end if;

  if p_leg = 'collect_from_buyer' then
    if v_order.buyer_collection_status <> 'pending_collection' then
      return jsonb_build_object('ok', false, 'code', 'invalid_collection_leg');
    end if;
    if not extensions.st_dwithin(
      v_order.dropoff_location,
      extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
      150
    ) then
      return jsonb_build_object('ok', false, 'code', 'outside_buyer_collection_radius');
    end if;
    update public.orders set buyer_collection_status = 'collected' where id = p_order_id;
    return jsonb_build_object('ok', true, 'buyer_collection_status', 'collected');
  end if;

  if v_order.buyer_collection_status <> 'collected' then
    return jsonb_build_object('ok', false, 'code', 'invalid_collection_leg');
  end if;
  select array_agg(distinct ov.vendor_id)
  into v_store_vendor_ids
  from public.order_vendors ov
  join public.vendors v on v.id = ov.vendor_id
  join public.order_items oi on oi.order_vendor_id = ov.id
  where ov.order_id = p_order_id
    and oi.requires_buyer_collection
    and v.location is not null
    and not (ov.vendor_id = any(v_order.buyer_collection_delivered_vendor_ids))
    and extensions.st_dwithin(
      v.location,
      extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
      150
    );
  if v_store_vendor_ids is null then
    return jsonb_build_object('ok', false, 'code', 'outside_store_collection_radius');
  end if;

  update public.orders
  set buyer_collection_delivered_vendor_ids = array(
    select distinct delivered.vendor_id
    from unnest(buyer_collection_delivered_vendor_ids || v_store_vendor_ids) as delivered(vendor_id)
  )
  where id = p_order_id
  returning * into v_order;

  select count(distinct ov.vendor_id)
  into v_remaining_store_count
  from public.order_vendors ov
  join public.order_items oi on oi.order_vendor_id = ov.id
  where ov.order_id = p_order_id
    and oi.requires_buyer_collection
    and not (ov.vendor_id = any(v_order.buyer_collection_delivered_vendor_ids));
  if v_remaining_store_count = 0 then
    update public.orders set buyer_collection_status = 'delivered_to_store' where id = p_order_id;
    return jsonb_build_object(
      'ok', true, 'buyer_collection_status', 'delivered_to_store', 'remaining_store_count', 0
    );
  end if;

  return jsonb_build_object(
    'ok', true, 'buyer_collection_status', 'collected',
    'remaining_store_count', v_remaining_store_count
  );
end;
$$;

revoke all on function public.advance_reverse_trip_collection(uuid, uuid, text, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.advance_reverse_trip_collection(uuid, uuid, text, double precision, double precision)
  to service_role;

create or replace function public.get_reverse_trip_route_target(
  p_order_id uuid,
  p_driver_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_latitude double precision;
  v_longitude double precision;
  v_store_name text;
begin
  select * into v_order
  from public.orders
  where id = p_order_id
    and assigned_driver_id = p_driver_id
    and is_reverse_trip
    and status in ('assigned', 'in_progress');
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_assigned');
  end if;

  if v_order.buyer_collection_status = 'pending_collection' then
    return jsonb_build_object(
      'ok', true, 'leg', 'collect_from_buyer',
      'latitude', extensions.st_y(v_order.dropoff_location::extensions.geometry),
      'longitude', extensions.st_x(v_order.dropoff_location::extensions.geometry)
    );
  elsif v_order.buyer_collection_status = 'collected' then
    select v.display_name,
      extensions.st_y(v.location::extensions.geometry),
      extensions.st_x(v.location::extensions.geometry)
    into v_store_name, v_latitude, v_longitude
    from public.order_vendors ov
    join public.vendors v on v.id = ov.vendor_id
    join public.order_items oi on oi.order_vendor_id = ov.id
    where ov.order_id = p_order_id
      and oi.requires_buyer_collection
      and v.location is not null
      and not (ov.vendor_id = any(v_order.buyer_collection_delivered_vendor_ids))
    order by ov.vendor_id
    limit 1;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'route_target_unavailable');
    end if;
    return jsonb_build_object(
      'ok', true, 'leg', 'deliver_to_store', 'store_name', v_store_name,
      'latitude', v_latitude, 'longitude', v_longitude
    );
  elsif v_order.buyer_collection_status = 'delivered_to_store' then
    return jsonb_build_object(
      'ok', true, 'leg', 'return_to_buyer',
      'latitude', extensions.st_y(v_order.dropoff_location::extensions.geometry),
      'longitude', extensions.st_x(v_order.dropoff_location::extensions.geometry)
    );
  end if;

  return jsonb_build_object('ok', false, 'code', 'route_target_unavailable');
end;
$$;

revoke all on function public.get_reverse_trip_route_target(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.get_reverse_trip_route_target(uuid, uuid)
  to service_role;

do $admin_queue$
declare
  v_definition text;
  v_old text;
begin
  v_definition := pg_get_functiondef('public.admin_control_queue(text)'::regprocedure);
  v_definition := replace(v_definition, E'\r\n', E'\n');
  v_old := $old$            'id', order_row.id, 'customer_id', order_row.customer_id,
            'assigned_driver_id', order_row.assigned_driver_id, 'status', order_row.status$old$;
  v_old := replace(v_old, E'\r\n', E'\n');
  if position(v_old in v_definition) = 0 then
    raise exception 'admin_control_queue active-order shape has changed; reverse-trip badge needs review';
  end if;
  v_definition := replace(v_definition, v_old, $new$            'id', order_row.id, 'customer_id', order_row.customer_id,
            'assigned_driver_id', order_row.assigned_driver_id, 'status', order_row.status,
            'is_reverse_trip', order_row.is_reverse_trip,
            'buyer_collection_status', order_row.buyer_collection_status,
            'collection_notes', order_row.collection_notes$new$);
  execute v_definition;
end
$admin_queue$;

do $complete_pin$
declare
  v_definition text;
  v_old text;
begin
  v_definition := pg_get_functiondef(
    'public.complete_delivery_with_pin(uuid,uuid,text,double precision,double precision,integer,integer)'::regprocedure
  );
  v_definition := replace(v_definition, E'\r\n', E'\n');
  v_old := $old$  if not found or v_order.assigned_driver_id is distinct from p_driver_id then
    return jsonb_build_object('ok', false, 'code', 'not_assigned');
  end if;
  if v_order.status = 'completed' then$old$;
  v_old := replace(v_old, E'\r\n', E'\n');
  if position(v_old in v_definition) = 0 then
    raise exception 'complete_delivery_with_pin guard has changed; reverse-trip PIN guard needs review';
  end if;
  v_definition := replace(v_definition, v_old, $new$  if not found or v_order.assigned_driver_id is distinct from p_driver_id then
    return jsonb_build_object('ok', false, 'code', 'not_assigned');
  end if;

  if v_order.is_reverse_trip and v_order.buyer_collection_status <> 'delivered_to_store' then
    return jsonb_build_object('ok', false, 'code', 'reverse_trip_leg_incomplete');
  end if;

  if v_order.status = 'completed' then$new$);
  v_old := 'set status = ''completed'', completed_at = now()';
  if position(v_old in v_definition) = 0 then
    raise exception 'complete_delivery_with_pin completion update has changed; migration needs review';
  end if;
  v_definition := replace(v_definition, v_old,
    'set status = ''completed'', completed_at = now(), buyer_collection_status = case when is_reverse_trip then ''completed'' else buyer_collection_status end');
  execute v_definition;
end
$complete_pin$;
