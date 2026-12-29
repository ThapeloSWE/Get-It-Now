alter table public.system_config
  alter column payout_fee_schedule set default '{
    "min_withdrawal_minor":5000,
    "nedbank_eft_batch_fee_minor":200,
    "interbank_eft_batch_fee_minor":450,
    "instant_payshap_rtc_fee_minor":750,
    "instant_ozow_stitch_fee_minor":1350,
    "restock_float_fee_minor":0
  }'::jsonb;

update public.system_config
set payout_fee_schedule =
  (payout_fee_schedule - 'ob4b_sb_batch_fee_minor' - 'ob4b_interbank_batch_fee_minor')
  || jsonb_build_object(
    'nedbank_eft_batch_fee_minor',
    coalesce(payout_fee_schedule->'nedbank_eft_batch_fee_minor',
      payout_fee_schedule->'ob4b_sb_batch_fee_minor', '200'::jsonb),
    'interbank_eft_batch_fee_minor',
    coalesce(payout_fee_schedule->'interbank_eft_batch_fee_minor',
      payout_fee_schedule->'ob4b_interbank_batch_fee_minor', '450'::jsonb)
  )
where id = true;

alter table public.vendor_payout_requests
  drop constraint if exists vendor_payout_requests_payout_speed_check;
alter table public.driver_payout_requests
  drop constraint if exists driver_payout_requests_payout_speed_check;

update public.vendor_payout_requests
set payout_speed = case payout_speed
  when 'ob4b_sb_batch' then 'nedbank_eft_batch'
  when 'ob4b_interbank_batch' then 'interbank_eft_batch'
  else payout_speed
end;
update public.driver_payout_requests
set payout_speed = case payout_speed
  when 'ob4b_sb_batch' then 'nedbank_eft_batch'
  when 'ob4b_interbank_batch' then 'interbank_eft_batch'
  else payout_speed
end;

alter table public.vendor_payout_requests
  alter column payout_speed set default 'nedbank_eft_batch';
alter table public.vendor_payout_requests
  add constraint vendor_payout_requests_payout_speed_check
  check (payout_speed in (
    'nedbank_eft_batch', 'interbank_eft_batch', 'instant_payshap_rtc',
    'instant_ozow_stitch', 'restock_float_credit'
  ));
alter table public.driver_payout_requests
  alter column payout_speed set default 'nedbank_eft_batch';
alter table public.driver_payout_requests
  add constraint driver_payout_requests_payout_speed_check
  check (payout_speed in (
    'nedbank_eft_batch', 'interbank_eft_batch', 'instant_payshap_rtc',
    'instant_ozow_stitch', 'restock_float_credit'
  ));

alter table public.payout_disbursements
  drop constraint if exists payout_disbursements_rail_check;
update public.payout_disbursements
set rail = 'nedbank_eft_batch'
where rail = 'standard_bank_ob4b';
alter table public.payout_disbursements
  add constraint payout_disbursements_rail_check
  check (rail in (
    'nedbank_eft_batch', 'discovery_eft_batch', 'ozow_payout',
    'stitch_payout', 'restock_float'
  ));

do $$
declare
  v_definition text;
begin
  select pg_get_functiondef(
    'public.request_recipient_payout(text,bigint,text)'::regprocedure
  ) into v_definition;
  v_definition := replace(v_definition, '''ob4b_sb_batch''', '''nedbank_eft_batch''');
  v_definition := replace(v_definition, '''ob4b_interbank_batch''', '''interbank_eft_batch''');
  v_definition := replace(v_definition, 'ob4b_sb_batch_fee_minor', 'nedbank_eft_batch_fee_minor');
  v_definition := replace(v_definition, 'ob4b_interbank_batch_fee_minor', 'interbank_eft_batch_fee_minor');
  execute v_definition;

  select pg_get_functiondef(
    'public.create_admin_disbursement_batch(jsonb,text)'::regprocedure
  ) into v_definition;
  v_definition := replace(v_definition, '''standard_bank_ob4b''', '''nedbank_eft_batch''');
  execute v_definition;

  select pg_get_functiondef(
    'public.admin_apply_control(text,uuid,jsonb)'::regprocedure
  ) into v_definition;
  v_definition := replace(v_definition, 'ob4b_sb_batch_fee_minor', 'nedbank_eft_batch_fee_minor');
  v_definition := replace(v_definition, 'ob4b_interbank_batch_fee_minor', 'interbank_eft_batch_fee_minor');
  execute v_definition;
end;
$$;
