create or replace function private.snapshot_payout_recipient_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  if new.recipient_type = 'vendor' then
    select auth_user.email into v_email
    from public.vendors vendor
    join auth.users auth_user on auth_user.id = vendor.owner_id
    where vendor.id = new.recipient_id;
  elsif new.recipient_type = 'driver' then
    select auth_user.email into v_email
    from auth.users auth_user
    where auth_user.id = new.recipient_id;
  else
    raise exception 'invalid_payout_recipient';
  end if;

  if v_email is null or v_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' then
    raise exception 'recipient_email_required';
  end if;

  new.bank_snapshot := coalesce(new.bank_snapshot, '{}'::jsonb)
    || jsonb_build_object('email', v_email);
  return new;
end;
$$;

revoke all on function private.snapshot_payout_recipient_email() from public, anon, authenticated;

drop trigger if exists snapshot_payout_recipient_email
  on public.payout_disbursement_items;
create trigger snapshot_payout_recipient_email
before insert on public.payout_disbursement_items
for each row execute function private.snapshot_payout_recipient_email();

do $$
declare
  v_definition text;
  v_updated_definition text;
begin
  select pg_get_functiondef(
    'public.create_admin_disbursement_batch(jsonb,text)'::regprocedure
  ) into v_definition;
  v_updated_definition := regexp_replace(
    v_definition,
    'jsonb_array_length\(p_items\)[[:space:]]+not[[:space:]]+between[[:space:]]+1[[:space:]]+and[[:space:]]+500',
    'jsonb_array_length(p_items) not between 1 and 2000'
  );
  if v_updated_definition = v_definition then
    raise exception 'could_not_update_disbursement_batch_limit';
  end if;
  execute v_updated_definition;
end;
$$;
