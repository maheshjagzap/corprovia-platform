# Supabase

- config.toml - local CLI config (separate Supabase projects and keys per environment: dev, staging, production).
- migrations/ - ordered SQL files: tenancy/memberships/invitations, RLS, fleet domain, trips/events with scheduled-vs-actual columns, assignment exclusion constraints (ADM-010), GPS sessions/latest/history, server-side freshness function, alerts, audit log + triggers.
- db/policies/ - policy definitions kept alongside migrations for review.
- db/seed/ - dev/staging seed data; scripts/seed-dev-company creates the test company and first Company Admin.
- db/schedules/ - pg_cron schedules for the alert engine.
- functions/ - Edge Functions: gps-ingest (validate session, tenant, vehicle, coordinate ranges, timestamps, duplicates; update latest position, append history), admin-invitations, trip-events (records actual events with source and correction audit), alert-engine, report-export (permission-checked CSV), assignment-checks (application-level pre-check on top of DB constraints).
- tests/rls/ - automated RLS tests including cross-tenant access attempts (ADM-003).
- tests/functions/ - Edge Function tests.
