-- Run only after the sync function is deployed and the Vault secret exists.
-- Replace PROJECT_REF with the project reference (the subdomain in the Supabase URL).
-- Existing active jobs named lc-sync are removed to avoid duplicate polling.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid)
from cron.job
where jobname = 'lc-sync';

select cron.schedule('lc-sync', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://spsujfscphiingratedz.supabase.co/functions/v1/sync',
    headers := jsonb_build_object(
      'x-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'lc_sync_cron_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  )
$$);
