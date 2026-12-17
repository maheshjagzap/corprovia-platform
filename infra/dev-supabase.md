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
