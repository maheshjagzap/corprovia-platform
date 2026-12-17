-- pg_cron schedule for the alert-engine Edge Function.
-- Run this SQL once in the Supabase SQL Editor (or via db push) after enabling
-- the pg_cron extension in the Supabase Dashboard → Extensions.
--
-- Step 1: Enable pg_cron in the Supabase Dashboard → Database → Extensions → pg_cron
-- Step 2: Enable pg_net in the same place (required for HTTP calls from pg_cron)
-- Step 3: Run this SQL in the SQL Editor

-- Schedule: every 2 minutes
-- The Edge Function URL uses the project-specific Supabase URL.
-- Replace the Authorization header value with the service-role key from
-- Dashboard → Project Settings → API → service_role.
-- Keep the key only in the SQL Editor run — do NOT commit it.

select cron.schedule(
  'alert-engine-every-2-min',
  '*/2 * * * *',
  $$
  select
    net.http_post(
      url     := 'https://spwzgehizgzueitbkbni.supabase.co/functions/v1/alert-engine',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer <PASTE_SERVICE_ROLE_KEY_HERE_DO_NOT_COMMIT>'
      ),
      body    := '{}'::jsonb
    )
  $$
);

-- To verify the schedule was created:
-- select * from cron.job;

-- To remove the schedule:
-- select cron.unschedule('alert-engine-every-2-min');
