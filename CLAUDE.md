# CorpRovia working rules

Monorepo for a multi-tenant corporate transport platform. Apps: admin-web (React+TS/Vite), driver-app (Expo). Backend: Supabase. Packages: shared, ui (tokens only), api-client, tracking-core, config.

## Hard invariants

- Tenant isolation is enforced by RLS. Never filter by a client-supplied company id; derive tenant from the authenticated membership.
- Clients hold only anon keys. Service-role credentials exist only inside Edge Functions and CI/test runners.
- Latest GPS position and GPS history are separate tables; history is append-only.
- Scheduled times and actual events are separate columns; actual events record source (driver / geofence / admin correction), actor and audit metadata. Never overwrite a scheduled time.
- Vehicle and driver assignment overlaps are blocked by PostgreSQL exclusion constraints, not only by application checks.
- GPS freshness (Live / Delayed update / Stale / Unavailable) is computed server-side from thresholds stored in company settings. Never render a stale or buffered coordinate as live; buffered points keep their original capture timestamps.
- Sensitive actions (invitations, role/permission changes, trip corrections, manual events, exports) write to the audit log.

## Conventions

- Schema changes go through ordered files in supabase/migrations; never edit a released migration.
- Domain types live in packages/shared; generated Supabase types land in packages/shared/src/types/database and are regenerated after migrations.
- Web builds components from packages/ui tokens; do not share component code between web and React Native.
- Empty/loading/offline/permission-denied/stale-GPS states are part of every screen, not extras.
- PROJECT_LOG.md at the repo root is the living project record. Every change of any kind — code, schema, structure, docs, configuration — must be recorded there in the same session as the change: a dated entry under "Change log" stating what changed, where, and why, plus updates to any affected sections (repository layout, module status, acceptance status, open decisions, next steps). Skipping this step counts as an incomplete change.

- Always apply SOLID principles when developing code in this project: single responsibility, open/closed, Liskov substitution, interface segregation, dependency inversion (depend on abstractions; inject dependencies rather than hard-coding them).

## Commands (once scaffolding code lands)

- pnpm install (uses .npmrc node-linker=hoisted for Expo compatibility)
- pnpm lint / pnpm typecheck
- supabase test db (pgTAP suites in supabase/tests; run against the local stack)
- deno test --allow-net supabase/tests/functions/admin-invitations.test.ts
- scripts/seed-dev-company creates the dev test company and first Company Admin

## Standing decision — Company Admin only for now

- We build ONLY the Company Admin module at this stage. There is no Platform Owner console yet: build no Platform Owner UI, screens or Edge Functions.
- Companies and the FIRST Company Owner are created manually by the operator via scripts/bootstrap-first-company (Step 4), run from the operator's terminal with git-ignored env values. This invitation bypass exists only for the first owner; every additional admin joins through the invitation flow.
- Keep the schema ready for a later platform-level role: tenant roots stay in companies, membership/permission tables are role-template driven, and nothing hard-codes an assumption that exactly one role tier exists. No hacks that block adding a platform role later.

## Supabase free-plan constraints

- 500 MB database, 500k Edge Function invocations/month, no automated backups, no branching, project pauses after 1 week idle.
- GPS ingest must therefore be a validated Postgres RPC or batched uploads — never one Edge Function invocation per GPS point.
- GPS history retention in dev is short: 7 days with an automatic purge.
- Test locally first (`supabase start`, `supabase db reset`, `supabase test db`); push to the hosted project only when tests pass.
- Dev maps use Leaflet/OpenStreetMap instead of paid map tiles; OTP testing uses Supabase dev phone numbers.
- Edge Function environment: SUPABASE_* variables (SUPABASE_URL, SUPABASE_SECRET_KEYS and the legacy SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY) are injected by the platform and their prefix is reserved — never instruct anyone to set SUPABASE_-prefixed function secrets. The raw invitation token is never stored, logged, echoed in errors or written to audit details.

## Supabase hosted project access

- Hosted project ref: `fgcjlfouwbcixaavfvzo` (the only Supabase project to use).
- Hooks, wrapper script and the credentials file live OUTSIDE the repo in `/Users/harshshah92/Documents/Project Contents/CorpRovia/Claude` (see its README.md). The repo's `.claude/settings.json` only wires them in.
- Run every hosted command through the wrapper: `"/Users/harshshah92/Documents/Project Contents/CorpRovia/Claude/scripts/with-supabase-env.sh" <command>` (`--check` shows which variables are set). Never read, print, commit or paste `.env*` values.
- Hosted writes (`db push`, `functions deploy`, `secrets set`, `config push`, Supabase MCP writes) need user confirmation; the free plan has no backups. Schema changes only via `supabase/migrations`; run local tests before any push.
- Project description documents (PRDs, integration contract) live in `/Users/harshshah92/Documents/Project Contents/CorpRovia/Project Description Documents`: Company Admin PRD v1.1, Driver App Full PRD v1.0, Admin–Driver Shared Integration Contract v1.0. The v1.0 copy under `docs/prd/` is superseded by v1.1.
