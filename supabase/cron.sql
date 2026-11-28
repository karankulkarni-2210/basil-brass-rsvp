-- Run once after the Vault secrets `worker_secret` and `worker_url` exist.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('rsvp-worker') where exists (select 1 from cron.job where jobname = 'rsvp-worker');
select cron.schedule('rsvp-worker', '10 seconds', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'worker_url'),
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'worker_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000)
  where exists (select 1 from public.events_with_work())
     or exists (select 1 from public.jobs where event_id is null and status = 'pending');
$$);
