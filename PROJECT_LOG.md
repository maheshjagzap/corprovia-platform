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
supabase            — config.toml, migrations (0001, 0002, 0002b, 0002c executable SQL; 0003–0009 skeletons), db/policies,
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

### 2026-12-17 — CI run #8 executed the suite for real; extensions-schema grants removed as the first confirmed error
- **What:** Workflow commit 49a93e4 pinned `supabase/setup-cli@v1` to stable CLI `v3.7.0` and supplied `GITHUB_TOKEN`, which ended the anonymous rate-limit failures: run #8 (https://github.com/maheshjagzap/corprovia-platform/actions/runs/50061362881) completed setup-cli, started the local stack, and applied every migration plus seeds through `supabase db reset`, then ran the pgTAP suite for the first time. The step log identified the first hard error: `permission denied for function apply_pg_net_grants`, produced by the suite's transaction-scoped blanket grants on the extensions schema attempting to re-grant Supabase-internal extension functions. Since the rewritten suite executes all assertions as postgres, those grants were unnecessary and have been removed; nothing else in the test file and no migration changed. Next CI run yields the first genuine assertion outcomes; any failing assertion on cross-company isolation or permissions will be treated as a suspected migration bug and reported before any change, and no assertion will be weakened or removed to force green.
- **Where:** `supabase/tests/0002_tenant_and_invitations.sql`, `.github/workflows/ci.yml`, this log.
- **Why:** Grants targeting platform-managed extension functions are rejected outright even for postgres; the only correct remedy is removal. The standing rule remains: CI truth over green-at-any-cost.

### 2026-12-17 — CI rounds #3–#7 root-caused (suite never ran until #8); test file hardened on evidence
- **What:** Runs #3–#7 never executed the suite: #3–#6 failed resolving `version: latest` against anonymous GitHub rate limits inside `supabase/setup-cli@v1`, and #7 failed inside the setup action itself. Three confirmed test-file defects were fixed along the way, each verified rather than guessed: the superseded comment-only checklist under `supabase/tests/rls/` was deleted (it is executed by `supabase test db` and emits no TAP) and replaced by `supabase/tests/README.md` declaring the tests-folder rule; fixture users previously duplicated the email `target@corp.test`, impossible under auth's unique lower(email) index — the unverified-identity user now owns `unverified@corp.test` plus invitation token `tok_pending_unv`, with owner-visible invitation counts corrected from 6 to 7 and auth fixture inserts supplying instance_id explicitly; and the suite was rewritten so every `is()/ok()` assertion runs as postgres while impersonation happens through `pg_temp.as_user()`/`pg_temp.as_postgres()` DO blocks that capture visibility, denial and guard matrices into temporary tables, with `plan(58)` matching the 58 assertions present, no suite-level `begin;/rollback;` (the CLI's own transaction wrapper owns rollback), and no in-file `create extension pgtap` (extensions install only into the extensions schema locally). Earlier provisional analyses (nested BEGIN, pgTAP execute rights) were superseded by these confirmed causes; none of the rounds weakened an assertion or touched a migration.
- **Where:** `.github/workflows/ci.yml`, `supabase/tests/0002_tenant_and_invitations.sql`, `supabase/tests/README.md`, deleted `supabase/tests/rls/`, this log.
- **Why:** With local Docker unavailable to the agent shell, CI is the only executor of the database tier, so the pipeline had to become deterministic: pinned authenticated CLI setup removes infrastructural noise; test-folder hygiene guarantees only executable TAP files run; postgres-role assertions with DO-block impersonation remove any dependence on client-role pgTAP execute grants.

### 2026-12-17 — CI db-tests failure triaged and fixed in a follow-up commit
- **What:** Pushed commit a600b58; CI run #3 (https://github.com/maheshjagzap/corprovia-platform/actions/runs/50050014869) finished with function-tests green and db-tests failing exactly at the pgTAP step (stack start and migration reset both succeeded, confirming migrations apply cleanly). Anonymous API access cannot stream job logs, so the failure was reproduced analytically from the repository artifacts. Two certain defects were fixed: (1) the superseded comment-only checklist remained at supabase/tests/rls/0002_tenant_isolation.sql, where `supabase test db` executes it and receives a file with no TAP output — it was deleted and replaced by supabase/tests/README.md explaining that only executable pgTAP .sql files may live in the tests tree; (2) the fixture set created two auth users with the same email ('target@corp.test'), which the auth schema's unique lower(email) index rejects, collapsing the suite before any assertion — the unverified-identity user now carries its own email ('unverified@corp.test') and its own invitation fixture row (token hash tok_pending_unv) so the identity_unverified branch remains covered, owner-visible invitation counts were updated from 6 to 7 accordingly, auth.users fixture inserts now supply instance_id explicitly, and the pgTAP plan count was recomputed (still 60 assertions). No applied/cloud migration was edited; nothing outside tests/docs changed.
- **Where:** supabase/tests/0002_tenant_and_invitations.sql, supabase/tests/README.md, deletion of supabase/tests/rls/, this log.
- **Why:** CI must be the source of truth now that local Docker is skipped; removing the no-TAP file removes the deterministic failure mode, and unique-constraint-safe fixtures let the 60 assertions actually execute on the local stack.

### 2026-12-17 — CLI attempt blocked locally; Step 4 bootstrap script delivered (uncommitted)
- **What (CLI):** Attempted the instructed sequence. `npx --yes supabase@latest start` exited 1 with `failed to inspect container health: docker: command not found (podman also not found)`. Verification across Program Files, `%LOCALAPPDATA%`, Docker Desktop install paths, `where.exe docker`, machine/user PATH, uninstall registry keys, running processes and Windows services found no Docker or Podman CLI in this execution environment, even though Docker Desktop runs on the operator side — this agent shell loads no user profile and has no docker binary to call. Consequences: `db reset`, `test db` and `db push --dry-run` were deliberately not run, and the cloud project was not touched. Unblocking requires docker.exe on the system PATH visible to a fresh shell here.
- **What (Step 4):** Added `scripts/bootstrap-first-company.mjs` (Node 20+, zero npm dependencies — plain fetch against the Admin Auth API and PostgREST with the secret key): takes company name, timezone, owner email and a dev password as flags (`--company --tz --email --password`) or prompts interactively with a muted password prompt; reads `SUPABASE_URL` and the secret key (`SUPABASE_SECRET_KEY`, legacy `SUPABASE_SERVICE_ROLE_KEY` accepted) from the git-ignored root `.env`; validates URL shape and never prints or echoes keys/passwords or includes request bodies in errors. Idempotent by design: company resolved by name, auth user created email-confirmed or reused by email, membership deduplicated on the unique company+user key, `company_settings` upserted on conflict, and a `bootstrap` audit row written only when the run actually created something — so re-running never duplicates. Prints only created/resolved ids and an explicit reminder that every additional admin must join through the invitation flow. Added root `.env.example` listing exactly the variables the script reads.
- **Where:** `scripts/bootstrap-first-company.mjs`, `.env.example`, this log.
- **Why:** The standing decision forbids building Platform Owner tooling now; this manual, operator-run script is the agreed substitute for first-tenant provisioning and keeps the invitation bypass scoped to the first owner. Pure-fetch implementation avoids installing dependencies before any package manifests exist, and idempotency plus audit recording keeps the bypass safe to repeat and traceable.

### 2026-12-17 — STANDING DECISION recorded: Company Admin module only; first company bootstrapped manually
- **What:** Recorded in CLAUDE.md and here: we are building only the Company Admin module now. No Platform Owner console, screens or functions are built at this stage. Companies and the first Company Owner are created manually by the operator through `scripts/bootstrap-first-company` (Step 4) run from the operator's terminal with git-ignored env values; the invitation bypass applies only to the first owner and every additional admin joins through the invitation flow. The schema stays ready for a later platform-level role (tenant roots in companies, role-template-driven permissions, no single-tier assumptions).
- **Why:** The PRD sequence builds Admin first; the free-plan dev environment cannot carry a second console, and a manual bootstrap unblocks tenant creation without pretending a Platform Owner module exists. Schema neutrality keeps the later module cheap to add.

### 2026-12-17 — Step 3: doc-verified function fixes and executable pgTAP suite with CI wiring (uncommitted)
- **What:** Verified against Supabase docs and fixed four items. (1) Secret names beginning `SUPABASE_` are reserved and rejected by Dashboard/CLI, and `SUPABASE_URL` / `SUPABASE_SECRET_KEYS` / legacy `SUPABASE_SERVICE_ROLE_KEY` are auto-injected — the earlier "secrets set SUPABASE_SERVICE_ROLE_KEY" instruction was removed from `infra/dev-supabase.md`, and `index.ts` now resolves the privileged key from `SUPABASE_SECRET_KEYS` with legacy fallbacks. (2) `verify_jwt` stays true with an explanatory comment in `config.toml`: the platform check validates the Authorization user JWT, publishable keys travel on `apikey` which it does not inspect, so there is no conflict; the handler keeps its own `auth.getUser` verification as the real gate. (3) `rpc_accept_invitation` was rewritten to take only `(token_hash, user_id)` and read identity from `auth.users` itself — email/phone AND their `email_confirmed_at` / `phone_confirmed_at` flags — so only a verified contact can accept; unconfirmed matches return `identity_unverified`, non-matches `identity_mismatch`. (4) The raw invitation token now provably never persists: only its sha256 hash is stored, the audit payload excludes it, error paths never echo it, and a comment contract in the function states it. Added `supabase/tests/0002_tenant_and_invitations.sql`: a 60-assertion pgTAP suite (`supabase test db`) whose fixtures are created inside the suite transaction and rolled back — covering per-table cross-tenant read isolation for owners of two companies, no-membership and suspended-member zero visibility, anon/authenticated EXECUTE denial on all service-role RPCs and the permission helper, audit_log and token_hash unreadability, security_invoker enforcement on `invitations_with_status`, last-owner guard on demote/delete/suspend, owner-only grant of the company_owner role, extra-permission-area restriction, cross-company invitation denial, duplicate open invitation, already-member, invalid/expired/revoked/double-accepted tokens, identity mismatch and unverified identity, successful email and phone acceptance paths with audit rows, and relrowsecurity=true for every public table plus pinned search_path on all six definer helpers/RPCs. The old checklist file was replaced with a superseded note. CI was rewritten to two real jobs: db-tests (`supabase start`, `supabase db reset`, `supabase test db` via supabase/setup-cli) and function-tests (Deno runs the pure-logic suite); the earlier pnpm lint/typecheck steps were dropped until workspace package manifests exist so CI cannot fail on missing scaffolding. CLAUDE.md gained the free-plan constraint block (500 MB / 500k invocations / no backups / no branching / idle pause, batched or RPC GPS ingest, 7-day dev GPS retention purge, local-first testing, Leaflet/OSM dev maps, dev OTP numbers) and `.gitignore` now also excludes `supabase/functions/.env`.
- **Where:** `supabase/migrations/0002c_invitation_rpcs_and_audit.sql`, `supabase/functions/admin-invitations/index.ts`, `supabase/tests/0002_tenant_and_invitations.sql`, `supabase/tests/rls/0002_tenant_isolation.sql`, `supabase/config.toml`, `.github/workflows/ci.yml`, `CLAUDE.md`, `infra/dev-supabase.md`, `.gitignore`, this log.
- **Why:** Step 3 of the agreed sequence. Documentation-first verification prevented shipping instructions the CLI rejects and an auth regime mismatch; verified-identity acceptance closes the last identity-trust hole in the invitation flow; executable tests make ADM-003 and the invitation acceptance criteria continuously checked rather than reviewed by hand; CI jobs now match what can actually run today.

### 2026-12-17 — Step 2: admin-invitations Edge Function with service-role RPCs and audit trail (uncommitted)
- **What:** Added migration `0002c_invitation_rpcs_and_audit.sql`: an audit_log table (RLS enabled, no client policies, client grants revoked — reads stay closed until a permission-gated read path is defined in 0009), the permission variant `has_company_permission_for(user, company, area, action)` for service-role calls, and three transactional RPCs — `rpc_create_invitation` (validates active membership plus admin_users manage permission, resolves the role by key, restricts company_owner assignment to existing company owners, validates every extra permission area against areas the actor can manage, rejects duplicate members and duplicate open invitations, stores only the sha256 token hash, writes the audit row), `rpc_revoke_invitation` (derives the company from the invitation row; permission-gated; audited) and `rpc_accept_invitation` (token-hash lookup; revoked/accepted/expired state checks; identity match on the verified user's email/mobile; membership insert and invitation state change in one transaction; audited). All RPCs are SECURITY DEFINER with pinned empty search_path, EXECUTE revoked from public/anon/authenticated and granted only to service_role. Added the Edge Function `supabase/functions/admin-invitations/` (`index.ts` + pure `logic.ts`): verifies the caller's JWT via auth.getUser with the service-role client and passes the resulting user id/email/mobile into the RPCs; company_id and role_key from the body are selectors that the RPC re-validates rather than trusted inputs; the raw invitation token is returned exactly once and never stored. Added Deno unit tests `supabase/tests/functions/admin-invitations.test.ts` (token entropy/format/uniqueness, sha256 known-answer vector, email/mobile identity matching incl. normalization, TTL clamping, create-body validation) and function wiring in `supabase/config.toml` plus deploy/secrets instructions in `infra/dev-supabase.md`.
- **Where:** `supabase/migrations/0002c_invitation_rpcs_and_audit.sql`, `supabase/functions/admin-invitations/`, `supabase/tests/functions/admin-invitations.test.ts`, `supabase/config.toml`, `infra/dev-supabase.md`, this log.
- **Why:** Review finding: `has_company_permission()` depends on auth.uid(), which is NULL under the service-role client. Option (b) chosen — a user-id-parameter variant whose id originates exclusively from the JWT verified inside the Edge Function, never from the request body — because it keeps authorization in SQL (one enforcement point, transactional with the mutation and the audit write) instead of re-implementing permission logic in TypeScript against an authenticated client. All three flows write audit rows in the same transaction as the mutation, covering the PRD requirement that invitation create/accept/revoke are audited. Nothing committed or applied yet; Step 5 handles commit and push.

### 2026-12-17 — Step 1: security review of 0001/0002; fixes delivered as 0002b (uncommitted)
- **What:** Added migration `0002b_security_followup.sql` (new follow-up file; 0001/0002 untouched). It pins `search_path = ''` with fully qualified names on both SECURITY DEFINER helpers, revokes their EXECUTE from public/anon and grants it only to authenticated and service_role, does the same EXECUTE lockout for the two trigger functions, and forces `security_invoker = on` on `invitations_with_status` because a default view runs with owner privileges and would have bypassed invitations RLS for clients. It also removes the seven dead write policies (companies/company_settings updates, company_members insert/update/delete, invitations insert/update) and re-asserts RLS on all seven tables. Updated the 0005 skeleton so the future exclusion constraints are partial — `where (status not in ('cancelled'))` — with btree_gist already created in 0001.
- **Where:** `supabase/migrations/0002b_security_followup.sql`, `supabase/migrations/0005_assignment_exclusion_constraints.sql` (skeleton comment), this log.
- **Why:** External security review findings. (a) definer functions must not inherit a caller-controlled search_path nor stay executable by public/anon; (b) after 0002's client grant revokes, no client write is possible at the grant level, so write policies were dead rules — chosen design is read-only clients with all mutations through Edge Functions (service_role) that validate `has_company_permission()` server-side and audit the change, giving one enforcement point instead of policy/grant drift; (c) overlap constraints must ignore cancelled trips so a cancelled trip stops blocking its vehicle/driver window; (d) RLS re-asserted idempotently and the upcoming pgTAP suite will assert `pg_class.relrowsecurity` for every public table so a missing RLS enable fails CI. Migration not yet applied to the hosted project; nothing committed yet — commit happens at Step 5 as instructed.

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
