-- Run after the production release is live and order_recovery_cron_secret is in Vault.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'order_recovery_cron_secret') then
    raise exception 'Create the order recovery cron secret in Vault before scheduling';
  end if;
end;
$$;

select cron.schedule('bluru-order-recovery', '* * * * *', $job$
  select net.http_get(
    url := 'https://www.blurufresh.com/api/cron/mobile-push',
    headers := jsonb_build_object('Authorization', 'Bearer ' || decrypted_secret),
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets
  where name = 'order_recovery_cron_secret';
$job$);
