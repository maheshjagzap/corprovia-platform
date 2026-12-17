# Dev Supabase project

- Project ref: `spwzgehizgzueitbkbni`
- API URL: `https://spwzgehizgzueitbkbni.supabase.co`
- Publishable (anon) key is stored only in the gitignored `.env` files of `apps/admin-web` and `apps/driver-app`. Never commit real env files.

## Applying migrations

The publishable key cannot run DDL. Use one of:

1. Supabase Dashboard for this project → SQL Editor → run the files from `supabase/migrations/` in filename order (0001, then 0002, then later numbers).
2. Supabase CLI:
   - `supabase login` (needs a personal access token)
   - `supabase link --project-ref spwzgehizgzueitbkbni`
   - `supabase db push` (needs the database password for the project)

Still not configured for this project: service-role key (Edge Functions only), database password for CLI pushes, Google Maps keys, CI secrets. Staging and production get their own separate projects and keys.

## Deploying and running admin-invitations (no secrets in chat, ever)

- `SUPABASE_URL` and the secret keys are injected into Edge Functions by the platform; secret names starting with `SUPABASE_` are reserved and rejected, so there is nothing to set for this function. `SUPABASE_SECRET_KEYS` (new regime) is read first, with `SUPABASE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY` legacy fallbacks.
- Deploy after linking: `supabase functions deploy admin-invitations`.
- `verify_jwt = true` stays on: it validates the Authorization user JWT before the handler runs, publishable keys ride the apikey header it does not inspect, and the handler still performs its own `auth.getUser` verification.
- Local function secrets (if any custom ones are added later) belong in `supabase/functions/.env`, which is gitignored.
- Clients call the function with the publishable key plus the user's access token.
- Run the function's unit tests with Deno: `deno test --allow-net supabase/tests/functions/admin-invitations.test.ts`.
- Run database tests locally: `supabase start`, `supabase db reset`, `supabase test db`. Push migrations (`supabase db push`) only when the pgTAP suites pass.
