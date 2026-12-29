-- Run manually after the migrations (not a migration: it needs project secrets).
--
-- 1. Enable pg_cron and pg_net (Dashboard > Database > Extensions).
-- 2. Store the function URL and shared secret in Vault. The secret must equal
--    the DISPATCH_INTERNAL_SECRET Edge Function secret (>= 32 chars):
--      select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/dispatch-order', 'dispatch_function_url');
--      select vault.create_secret('<random 32+ char secret>', 'dispatch_internal_secret');
-- 3. Run this file.

create function private.invoke_dispatch(p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_function_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_internal_secret')
    ),
    body := p_payload,
    timeout_milliseconds := 5000
  );
exception when others then
  -- Never block an order update because dispatch could not be notified;
  -- the sweeper picks the order up on its next run.
  raise warning 'dispatch notification failed: %', sqlerrm;
end;
$$;

revoke all on function private.invoke_dispatch(jsonb) from public, anon, authenticated;

create function private.on_order_ready_for_dispatch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.invoke_dispatch(jsonb_build_object('order_id', new.id));
  return new;
end;
$$;

revoke all on function private.on_order_ready_for_dispatch() from public, anon, authenticated;

create trigger orders_ready_for_dispatch_insert
after insert on public.orders
for each row
when (new.status = 'ready_for_dispatch')
execute function private.on_order_ready_for_dispatch();

create trigger orders_ready_for_dispatch_update
after update of status on public.orders
for each row
when (new.status = 'ready_for_dispatch' and old.status is distinct from new.status)
execute function private.on_order_ready_for_dispatch();

-- Expires offers after 120 seconds and moves stalled orders to the next driver.
select cron.schedule(
  'dispatch-sweeper',
  '10 seconds',
  $$ select private.invoke_dispatch('{"sweep": true}'::jsonb) $$
);

-- Reset the fairness counter at midnight South African time (22:00 UTC).
select cron.schedule(
  'reset-daily-deliveries-assigned',
  '0 22 * * *',
  $$ update public.driver_profiles set daily_deliveries_assigned = 0 $$
);
