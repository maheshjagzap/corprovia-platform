-- REPAIR SCRIPT — Run once in Supabase SQL Editor (Dashboard → SQL Editor → New query)
-- This restores the auth schema grants that Supabase Auth needs to function.
-- The "Database error querying schema" error on sign-in is caused by missing grants
-- that were removed by our broad REVOKE statements in migrations 0002/0002b.

-- 1. Restore supabase_auth_admin full access to auth schema (required for sign-in)
GRANT USAGE ON SCHEMA auth TO supabase_auth_admin;
GRANT ALL ON ALL TABLES IN SCHEMA auth TO supabase_auth_admin;
GRANT ALL ON ALL SEQUENCES IN SCHEMA auth TO supabase_auth_admin;
GRANT ALL ON ALL ROUTINES IN SCHEMA auth TO supabase_auth_admin;

-- 2. Restore authenticator role access (PostgREST uses this for schema introspection)
GRANT USAGE ON SCHEMA auth TO authenticator;
GRANT SELECT ON ALL TABLES IN SCHEMA auth TO authenticator;

-- 3. Restore dashboard_user if present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dashboard_user') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA auth TO dashboard_user';
    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA auth TO dashboard_user';
  END IF;
END $$;

-- 4. Ensure public schema grants are correct for PostgREST
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- 5. Confirm the fix worked — should return true for auth_usage
SELECT
  has_schema_privilege('supabase_auth_admin', 'auth', 'USAGE') AS auth_admin_ok,
  has_schema_privilege('authenticator', 'auth', 'USAGE') AS authenticator_ok,
  has_schema_privilege('authenticated', 'public', 'USAGE') AS public_ok;
