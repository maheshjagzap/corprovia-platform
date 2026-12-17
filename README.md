# CorpRovia

Multi-tenant SaaS platform for corporate employee transportation: live bus/cab GPS tracking, daily departure/arrival monitoring, trips, routes, alerts and operational reports.

## Modules (one PRD per module under docs/prd)

- Company Admin web (apps/admin-web) - first delivery. Map-first operations console.
- Driver App (apps/driver-app) - GPS collection, buffering, trip events. Needed for the first vertical slice.
- Employee App - docs/prd placeholder only until its PRD arrives (no app folder yet).
- Platform Owner Console - docs/prd placeholder only. In development, scripts/seed-dev-company replaces it: the seed script creates the test company and its first Company Admin.

admin-mobile is intentionally absent until the web slice works; add it later as apps/admin-mobile reusing packages/shared and packages/ui tokens.

## Stack

- Web: React + TypeScript (Vite).
- Mobile: Expo / React Native + TypeScript. pnpm requires .npmrc with node-linker=hoisted and a Metro config that watches the workspace packages (see apps/driver-app/metro.config.js).
- Backend: Supabase (PostgreSQL, Auth, RLS, Realtime, Edge Functions, pg_cron schedules).
- Maps: Google Maps Platform, keys restricted per platform and per environment.

## Repository layout

- apps/admin-web - Company Admin web.
- apps/driver-app - Driver app (GPS source for the vertical slice).
- packages/shared - domain types (including generated Supabase database types), constants, permission matrix, validation.
- packages/ui - design tokens and GPS status definitions only (no shared components).
- packages/api-client - typed Supabase/Edge Function client.
- packages/tracking-core - GPS buffering, uploader semantics (client side).
- packages/config - shared tsconfig/eslint/prettier presets.
- supabase - migrations, RLS policies, Edge Functions, schedules, seed, tests.
- docs - master requirements, per-module PRDs, ADRs, architecture notes, QA traceability.
- infra - dev/staging/production environment and key layout.
- scripts - dev helpers including seed-dev-company.

## Invariants (enforced in the backend, not the UI)

- Tenant isolation via RLS on every tenant-owned table; cross-tenant tests in supabase/tests/rls (ADM-003).
- Latest vehicle position stored separately from append-only GPS history (ADM-007).
- Scheduled and actual departure/arrival stored as distinct columns with event source and audit metadata (ADM-009).
- Assignment conflicts enforced by PostgreSQL exclusion constraints on (vehicle, time range) and (driver, time range), in addition to the assignment-checks function (ADM-010).
- GPS freshness states (Live / Delayed update / Stale / Unavailable) computed by a database function or view with thresholds held in company settings, so web and mobile always agree (ADM-005, ADM-008).
- No screen depends on hard-coded demo data (ADM-004).

## Order of work

1. Foundation: repo, CLAUDE.md, docs, Supabase project.
2. Migrations: companies, memberships, invitations, RLS, cross-tenant tests.
3. GPS tables and the gps-ingest function.
4. Minimal driver-app sending a location + admin-web live map with truthful freshness.
5. Then vehicles, drivers, routes, trips, then alerts and reports.
