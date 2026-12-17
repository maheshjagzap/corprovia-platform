# Database tests

Executable pgTAP suites live directly in this folder as .sql files; `supabase test db`
(and the CI db-tests job) executes every .sql file here against the local stack after
`supabase db reset`. Fixtures are created inside each suite transaction and rolled
back, so no test data persists.

0002_tenant_and_invitations.sql — cross-tenant isolation per table, no-membership and
suspended-member zero visibility, anon/authenticated EXECUTE denial on service-role RPCs,
audit_log and token_hash unreadability, security_invoker on invitations_with_status,
last-owner guard, owner-only grant of company_owner, extra-permission restriction,
duplicate/expired/revoked/double-accepted invitations, identity_mismatch and
identity_unverified acceptance, verified email and confirmed-phone success paths with
audit rows, relrowsecurity on every public table, and pinned search_path on all definer
helpers/RPCs.

Keep this folder free of non-test .sql files: comment-only or superseded files are
executed too and fail the run with no TAP output.
