# CorpRovia Platform — Project Log

This is the single, always-current record of what we are building, what has been done, when it was done, why it was done, and what comes next. **Every change made anywhere in this repository must be recorded here in the same session as the change** — no exceptions. Each entry gets a date, what changed, where, and why.

- GitHub repository: https://github.com/maheshjagzap/corprovia-platform.git
- Local repository root: `d:\New folder\Mahesh Jagzap\App` (folder name is still `App`; see the rename note in the change log — the git remote name is what matters, not the folder name)
- Related pre-existing folders near the repo (kept untouched): `..\corprovia`, `..\CorpRovia`, `..\_CorpRovia` (contains `CorpRoviaApp`, and `CorpRovia_Demo_Mobile_App_Specification_v1.0.docx`, a candidate PRD for another module)

## 1. What we are building

CorpRovia is a multi-tenant SaaS platform for corporate employee transportation. Companies use it to monitor their buses and cabs on a live map, know where each vehicle is during an active trip, and see whether daily services departed and arrived on time.

The centre of the product is the live map with truthful GPS visibility — not a dashboard widget. Every design decision below exists to protect that promise.

### Modules

| Module | Status | Notes |
| --- | --- | --- |
| Company Admin (web) | planned, scaffolded | First delivery. Map-first operations console. |
| Driver App (Android/iOS) | planned, scaffolded | Supplies GPS updates, tracking sessions, driver trip events. Required for the first vertical slice. |
| Company Admin mobile | deferred | Added only after the web slice works. |
| Employee App | docs placeholder only | No app folder until its PRD arrives. |
| Platform Owner Console | docs placeholder only | Creates tenants and provisions first Company Admin. In development, `scripts/seed-dev-company` replaces it. |
| Shared backend/database | foundation | Supabase schema shared by all modules. |

### V1 scope (included)

Live bus/cab GPS tracking; live fleet map and vehicle detail panel; vehicle, driver and route records needed for tracking; daily trip schedules and assignments; scheduled vs actual departure/arrival monitoring; trip history, GPS history and operational reports; delay, stale-GPS and route-deviation alerts; Company Admin invitations and permissions.

### Explicitly excluded from V1

Fuel management and fuel-card reconciliation; vehicle expenses and accounting; driver salary/payroll; vendor accounting and payments; full workshop/maintenance management; procurement and asset depreciation; freight/delivery logistics; a full Platform Owner console inside Admin.

## 2. Source documents

- Company Admin PRD v1.0 (16 December 2026): `docs/prd/company-admin/CorpRovia_Company_Admin_Module_PRD_v1.0.docx`, with `prd-extract.txt` (plain-text extraction for search/copy).
- Additional module PRDs land in `docs/prd/<module>/` as they arrive. Known candidates already on disk: `..\_CorpRovia\CorpRovia_Demo_Mobile_App_Specification_v1.0.docx`.
- Master product requirements (overall platform, above the module PRDs): `docs/requirements/`.
- Architecture decision records: `docs/decisions/` (ADR-001..ADR-008 currently hold the open decisions from PRD section 20.2).
- Acceptance traceability ADM-001..ADM-016: `docs/qa/acceptance-company-admin.md`.

## 3. Stack and architecture decisions (with reasons)

| Decision | Reason |
| --- | --- |
| Monorepo (apps + packages + supabase in one repo) | Driver, Employee and Platform Owner modules share one database, one domain model and one permission matrix. Splitting them into separate repos guarantees drift; a monorepo with `packages/shared` keeps every app on the same domain shapes. |
| React + TypeScript (Vite) for admin web | PRD-preferred direction; web is the primary administration workspace. |
| Expo / React Native + TypeScript for mobile apps | PRD-preferred direction; one mobile codebase for Android and iOS. |
| Supabase (PostgreSQL, Auth, RLS, Realtime, Edge Functions, pg_cron) | Tenant isolation enforced where the data lives, realtime map updates, migrations in version control. |
| Google Maps Platform | Map display, geocoding, optional routing/ETA; keys restricted per platform and per environment. |
| Apps trimmed to admin-web + driver-app first | The first technical proof in the PRD is one real phone sending GPS to an Admin map. employee-app, platform-console and admin-mobile stay as docs placeholders so nothing half-built competes for attention. Seed script replaces the Platform Owner console in dev. |
| `packages/ui` holds tokens and status definitions only | Sharing component code between React web and React Native is fragile in practice. Colours, spacing, and the Live/Delayed/Stale/Unavailable look are shared; each platform builds its own components. |
| Assignment overlaps blocked by PostgreSQL exclusion constraints (vehicle+time range, driver+time range) | Application-level checks can have bugs; a database constraint makes overlapping trips impossible regardless of client behaviour. Covers ADM-010. |
| GPS freshness computed by a database function/view | Web and mobile must never disagree about whether a position is Live, Delayed update, Stale or Unavailable. Thresholds live in company settings so field testing can tune them without code changes. Covers ADM-005/ADM-008. |
| Latest vehicle position separated from append-only GPS history | Fast map rendering needs one small latest-point lookup; audit-grade history must never be overwritten. Covers ADM-007. |
| Scheduled times and actual departure/arrival stored as distinct columns with event source and actor | Planning values and operational events are different facts; corrections must not erase the original. Covers ADM-009. |
| Clients hold only anon keys; service-role credentials live only inside Edge Functions and CI | Prevents tenant escape and secret leakage; all privileged operations go through validated, audited functions. |
| `.npmrc` with `node-linker=hoisted` + Metro workspace config | pnpm's default isolated layout breaks Expo dependency resolution; these two settings make the monorepo work with Expo. |

## 4. Repository layout (current)

```
apps/admin-web      — Company Admin web (route shells in src/app over feature modules in src/features)
apps/driver-app     — Driver app: src/tracking (collector, buffer, uploader, sync), src/background
packages/shared     — domain types incl. generated Supabase types (src/types/database), constants,
                     permission matrix, GPS freshness rules, validation
packages/ui         — design tokens + GPS status definitions only
packages/api-client — typed Supabase/Edge Function client for all apps
packages/tracking-core — platform-neutral GPS buffering/freshness/uploader logic
packages/config     — shared tsconfig/eslint/prettier presets
supabase            — config.toml, migrations (0001–0002 executable SQL; 0003–0009 skeletons), db/policies,
                     db/schedules (pg_cron alert engine), functions (gps-ingest, admin-invitations,
                     trip-events, alert-engine, report-export, assignment-checks), tests/rls, tests/functions
docs                — requirements/, prd/<module>/, architecture/, decisions/ (ADRs), qa/, runbooks/
infra               — dev/staging/production environment and key layout
scripts             — seed-dev-company and helpers
.github/workflows   — ci.yml (lint, typecheck, RLS tests)
CLAUDE.md, PROJECT_LOG.md, README.md, .npmrc, .nvmrc, .gitignore, pnpm-workspace.yaml
```

## 5. Change log

Newest entries at the top of this section. Format: date — what changed — where — why.

### 2026-12-17 — Database foundation written as real SQL; dev Supabase project wired into local env
- **What:** Replaced the comment skeletons of migrations 0001 and 0002 with executable SQL. 0001 creates: `companies` (tenant root), `company_settings` (GPS freshness/deviation/overdue thresholds per company, consumed later by the freshness function and alert engine), `roles` + `permission_areas` + `role_permissions` seeded with the five PRD roles (Company Owner, Transport Manager, Fleet Manager, HR Admin, Operations Staff) and the ten permission areas with their default grants, `company_members` (unique per user/company, extra and revoked permission arrays, active/suspended status), a last-active-company-owner guard trigger (PRD 2.4), and `invitations` (sha256 token hash only — raw token never stored, expiry sanity check, revoke columns, one open invitation per company+email and per company+mobile, derived status view pending/accepted/expired/revoked). 0002 enables RLS on every table with security-definer helpers `active_member_company_ids()` and `has_company_permission(company, area, action)`, tenant-scoped select/update policies, admin-users-gated membership and invitation policies, hides `token_hash` from client roles via column revoke, and revokes client write grants as defense in depth. Added `supabase/tests/rls/0002_tenant_isolation.sql` as the assertion checklist for ADM-003. Created gitignored `.env` files for admin-web and driver-app pointing at the dev Supabase project (`spwzgehizgzueitbkbni`), added `infra/dev-supabase.md`, and fixed `.gitignore` so `.env.example` files are versioned while real env files stay ignored.
- **Where:** `supabase/migrations/0001_companies_memberships_roles.sql`, `supabase/migrations/0002_rls_tenant_isolation.sql`, `supabase/tests/rls/`, `apps/*/.env`, `infra/`, repo root `.gitignore`.
- **Why:** Database foundation is step 2 of the agreed order; tenant isolation (ADM-003) and least privilege must be enforced before any business tables exist. The publishable key is public by design but stays out of git. Migrations were **not yet applied** to the hosted project: running DDL needs the database password or a Supabase access token, never the publishable key; apply via SQL Editor file-by-file or `supabase link` + `db push`.

### 2026-12-17 — Repository connected to GitHub; this project log created
- **What:** Created `PROJECT_LOG.md` (this file) as the permanent record of scope, decisions and changes, and added a standing rule to `CLAUDE.md` that every future change must append an entry here in the same session. Initialized git in the repository root, set the remote to `https://github.com/maheshjagzap/corprovia-platform.git` on branch `main`, and committed the scaffold.
- **Where:** repo root, `CLAUDE.md`, git metadata.
- **Why:** You asked for one file where everything — what we are building, what was built, what changed, why and when — is visible and kept current. The CLAUDE.md rule makes the log a hard requirement rather than a habit.

### 2026-12-17 — Review pass applied to the scaffold (structure-only change)
- **What (each with reason):**
  - Removed `apps/employee-app`, `apps/platform-console`, `apps/admin-mobile`. Why: the first proof is one real phone sending GPS to an Admin map; only admin-web, driver-app, supabase and shared packages are needed now. Their `docs/prd/` placeholders remain. A seed script (`scripts/seed-dev-company`) replaces the Platform Owner console for dev.
  - Reduced `packages/ui` to tokens and status definitions (removed `src/components`, `src/theme`). Why: sharing components between React web and React Native is fragile; tokens (colours, spacing, Live/Delayed/Stale/Unavailable look) are what actually transfer.
  - Added migration skeleton `0005_assignment_exclusion_constraints.sql` (GiST exclusion on vehicle/driver + time range). Why: make assignment overlaps impossible at the database level, not only in application code — ADM-010.
  - Added migration skeleton `0007_gps_freshness_function.sql` with thresholds sourced from company settings. Why: server-side freshness keeps web and mobile in agreement and makes thresholds tunable after field testing.
  - Added `.npmrc` (`node-linker=hoisted`) and `apps/driver-app/metro.config.js` (workspace watch folders, fallback module paths). Why: pnpm + Expo needs both or mobile dependency resolution fails.
  - Added root files: `CLAUDE.md` (working invariants), `.nvmrc`, `.github/workflows/ci.yml` (lint, type-check, RLS tests with a Postgres service), `.env.example` for admin-web and driver-app.
  - Supabase additions: `config.toml` placeholder, ordered migration skeletons 0001–0009 (tenancy/memberships/invitations → RLS → fleet domain → trips/events → exclusion constraints → GPS tables → freshness → alerts → audit log + triggers), `db/schedules/alert-engine.sql` (pg_cron), generated DB types location `packages/shared/src/types/database`.
  - Docs additions: `docs/requirements/` for the master requirements document; `docs/architecture/gps-retention.md` (monthly partitioning, archive-then-drop, summarized trip paths kept longer); ADR-001..ADR-008 capturing the eight open decisions from PRD section 20.2; `docs/qa/acceptance-company-admin.md` with the ADM-001..ADM-016 evidence table; `infra/README.md` specifying one Supabase project and separately restricted Google Maps keys per environment.
- **Where:** throughout the repo (post-change counts: 150 directories, 170 files).
- **Why:** Incorporates the approved external review of the initial scaffold before any code is written, so the foundations (RLS, GPS model, event model, constraints) are correct from migration 0001 onward.

### 2026-12-17 — Initial repository scaffold created
- **What:** Extracted the Company Admin PRD text from the docx, designed a multi-module monorepo (apps/packages/supabase/docs/infra/scripts), created 197 directories and 186 stub/README files, placed README purpose notes in every meaningful folder, added `.gitignore` and `pnpm-workspace.yaml`, moved the PRD docx into `docs/prd/company-admin/` with `prd-extract.txt`, and added `.gitkeep` files so empty folders survive git.
- **Where:** entire repository tree.
- **Why:** The PRD ships one module but states Driver, Employee and Platform Owner modules follow, sharing tenant, identity, permission and GPS foundations. A scalable structure was designed up front rather than retrofitting later; each future module gets `docs/prd/<module>/` + `apps/<module>/` and reuses `packages/shared`.

### 2026-12-16 — PRD baseline
- **What:** Company Admin Module PRD v1.0 finalized (production V1, web + Android + iOS) covering scope, permissions, map-first dashboard, live GPS tracking, trips and event rules, fleet records, alerts, reports, Supabase/data requirements, workflows, exceptional cases, audit governance, acceptance criteria ADM-001..ADM-016, implementation sequence and open decisions.
- **Where:** `docs/prd/company-admin/CorpRovia_Company_Admin_Module_PRD_v1.0.docx`.
- **Why:** Functional baseline for implementation; every rule traced above originates here.

## 6. Status of acceptance criteria

Tracked with evidence links in `docs/qa/acceptance-company-admin.md` (ADM-001..ADM-016, all currently open — no application code exists yet).

## 7. Open decisions (must be closed before/during implementation)

Tracked as ADRs in `docs/decisions/`: trip types and shifts (ADR-001), departure/arrival event source precedence (ADR-002), GPS tracking window policy (ADR-003), GPS retention period (ADR-004), deviation/staleness thresholds (ADR-005), capacity and latency targets (ADR-006), employee roster in first delivery or later (ADR-007), which roles see driver/employee contacts and precise GPS history (ADR-008).

## 8. Next steps (agreed order of work)

1. Foundation: repo, CLAUDE.md, docs, Supabase project — done at the structure level; code-level setup pending.
2. Database migrations: companies, memberships, invitations, RLS, cross-company tests — SQL for 0001–0002 is written; applying it to the hosted dev project is pending (needs the DB password or a Supabase access token, or a manual run in the Supabase SQL Editor).
3. GPS tables and the `gps-ingest` Edge Function (0006 + function).
4. Minimal driver-app sending a location + admin-web live map rendering it with truthful freshness (the first vertical slice).
5. Then vehicles, drivers, routes, trips; then alerts and reports.
6. Only after the web slice works: admin-mobile, then the next module PRDs (employee-app, platform-owner).

## 9. Known pending items

- Root folder is still named `App`. Renaming to `corprovia` was attempted and deliberately stopped: this session holds the folder open, and a sibling `corprovia` folder with its own `.git`, apps and dependencies already exists (as do `CorpRovia` and `_CorpRovia`). Rename manually with the session closed, or reconcile with the existing `corprovia` repo after choosing the keeper. The git remote name is unaffected.
- `CorpRovia_Demo_Mobile_App_Specification_v1.0.docx` in `..\_CorpRovia` is a candidate additional module PRD, not yet extracted or scaffolded.
- Migration files 0003–0009 are still comment skeletons; 0001–0002 are executable SQL pending application to the hosted dev project.
- Google Maps keys, CI secrets, the service-role key (Edge Functions only) and the database password are not configured yet; the dev project's publishable key is wired only into gitignored `.env` files (`infra/dev-supabase.md` documents how to apply migrations).
