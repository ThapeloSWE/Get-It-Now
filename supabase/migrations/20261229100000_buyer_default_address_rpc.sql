create or replace function public.set_buyer_default_address(p_address_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if not exists (
    select 1 from public.buyer_addresses
    where id = p_address_id and user_id = v_user_id
  ) then
    raise exception 'buyer_address_not_found';
  end if;
  update public.buyer_addresses
  set is_default = (id = p_address_id)
  where user_id = v_user_id;
end;
$$;

revoke all on function public.set_buyer_default_address(uuid) from public, anon;
grant execute on function public.set_buyer_default_address(uuid) to authenticated;
