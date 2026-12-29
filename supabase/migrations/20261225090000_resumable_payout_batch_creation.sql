create index if not exists vendor_payout_requests_requested_created_idx
  on public.vendor_payout_requests (created_at, id)
  where status = 'requested';

create index if not exists driver_payout_requests_requested_created_idx
  on public.driver_payout_requests (created_at, id)
  where status = 'requested';

do $$
declare
  v_definition text;
  v_updated_definition text;
begin
  select pg_get_functiondef(
    'public.create_admin_disbursement_batch(jsonb,text)'::regprocedure
  ) into v_definition;
  v_updated_definition := replace(
    v_definition,
    'v_disbursement_id,v_reference,v_recipient_type,0,0,0,p_rail,v_actor,''queued''',
    'v_disbursement_id,v_reference,v_recipient_type,1,0,1,p_rail,v_actor,''queued'''
  );
  if v_updated_definition = v_definition then
    raise exception 'could_not_fix_disbursement_batch_initial_totals';
  end if;
  execute v_updated_definition;
end;
$$;

create or replace function public.create_admin_pending_payout_batches(
  p_recipient_type text,
  p_rail text,
  p_max_batches integer default 10
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batches jsonb := '[]'::jsonb;
  v_items jsonb;
  v_batch jsonb;
  v_batch_count integer := 0;
  v_more_pending boolean;
begin
  if auth.uid() is null or not private.is_unified_control_admin() then
    raise exception 'master_admin_required';
  end if;
  if p_recipient_type is null or p_recipient_type not in ('vendor', 'driver')
    or p_rail is null or p_rail not in ('nedbank_eft_batch', 'discovery_eft_batch')
    or p_max_batches is null or p_max_batches not between 1 and 10 then
    raise exception 'invalid_disbursement_batch';
  end if;

  while v_batch_count < p_max_batches loop
    if p_recipient_type = 'vendor' then
      select coalesce(jsonb_agg(jsonb_build_object(
        'recipient_type', 'vendor',
        'recipient_id', payout.vendor_id,
        'net_minor', payout.net_disbursed_minor,
        'vendor_payout_request_id', payout.id
      )), '[]'::jsonb)
      into v_items
      from (
        select id, vendor_id, net_disbursed_minor
        from public.vendor_payout_requests
        where status = 'requested'
        order by created_at, id
        limit 2000
        for update skip locked
      ) payout;
    else
      select coalesce(jsonb_agg(jsonb_build_object(
        'recipient_type', 'driver',
        'recipient_id', payout.driver_id,
        'net_minor', payout.net_disbursed_minor,
        'driver_payout_request_id', payout.id
      )), '[]'::jsonb)
      into v_items
      from (
        select id, driver_id, net_disbursed_minor
        from public.driver_payout_requests
        where status = 'requested'
        order by created_at, id
        limit 2000
        for update skip locked
      ) payout;
    end if;

    if jsonb_array_length(v_items) = 0 then
      exit;
    end if;

    v_batch := public.create_admin_disbursement_batch(v_items, p_rail);
    v_batches := v_batches || jsonb_build_array(v_batch);
    v_batch_count := v_batch_count + 1;
  end loop;

  if p_recipient_type = 'vendor' then
    select exists (
      select 1 from public.vendor_payout_requests where status = 'requested'
    ) into v_more_pending;
  else
    select exists (
      select 1 from public.driver_payout_requests where status = 'requested'
    ) into v_more_pending;
  end if;

  return jsonb_build_object('batches', v_batches, 'more_pending', v_more_pending);
end;
$$;

revoke all on function public.create_admin_pending_payout_batches(text, text, integer) from public, anon;
grant execute on function public.create_admin_pending_payout_batches(text, text, integer) to authenticated;
