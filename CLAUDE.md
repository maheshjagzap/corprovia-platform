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

## Commands (once scaffolding code lands)

- pnpm install (uses .npmrc node-linker=hoisted for Expo compatibility)
- pnpm lint / pnpm typecheck
- pnpm test:rls (cross-tenant RLS attempts)
- scripts/seed-dev-company creates the dev test company and first Company Admin
