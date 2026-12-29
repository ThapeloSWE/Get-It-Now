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
  v_recipient_phone text;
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
      'fulfillment_mode', 'scheduled_window', 'handover_preference', 'cutlery_opt_in',
      'dropoff_address', 'dropoff_landmark', 'is_gift_order', 'recipient_name', 'recipient_phone'
    )
  ) then
    raise exception 'invalid_checkout_preferences';
  end if;
  if coalesce(p_preferences->>'fulfillment_mode', 'delivery') not in ('delivery', 'collection')
     or coalesce(p_preferences->>'handover_preference', 'direct') not in ('direct', 'gate', 'security')
     or (p_preferences ? 'cutlery_opt_in' and jsonb_typeof(p_preferences->'cutlery_opt_in') <> 'boolean')
     or (p_preferences ? 'scheduled_window' and
       (jsonb_typeof(p_preferences->'scheduled_window') <> 'string'
        or length(p_preferences->>'scheduled_window') > 80))
     or (p_preferences ? 'dropoff_address' and
       (jsonb_typeof(p_preferences->'dropoff_address') <> 'string'
        or length(p_preferences->>'dropoff_address') > 500))
     or (p_preferences ? 'dropoff_landmark' and
       (jsonb_typeof(p_preferences->'dropoff_landmark') <> 'string'
        or length(p_preferences->>'dropoff_landmark') > 1000))
     or (p_preferences ? 'is_gift_order' and jsonb_typeof(p_preferences->'is_gift_order') <> 'boolean')
     or (p_preferences ? 'recipient_name' and
       (jsonb_typeof(p_preferences->'recipient_name') <> 'string'
        or length(trim(p_preferences->>'recipient_name')) not between 1 and 120))
     or (p_preferences ? 'recipient_phone' and
       (jsonb_typeof(p_preferences->'recipient_phone') <> 'string'
        or length(p_preferences->>'recipient_phone') > 25)) then
    raise exception 'invalid_checkout_preferences';
  end if;

  if coalesce(p_preferences->>'is_gift_order', 'false') = 'true' then
    v_recipient_phone := p_preferences->>'recipient_phone';
    if nullif(trim(p_preferences->>'recipient_name'), '') is null
       or v_recipient_phone is null
       or v_recipient_phone !~ '^[+()0-9 -]+$'
       or length(regexp_replace(v_recipient_phone, '[^0-9]', '', 'g')) not between 9 and 15 then
      raise exception 'invalid_checkout_preferences';
    end if;
  elsif p_preferences ? 'recipient_name' or p_preferences ? 'recipient_phone' then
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
