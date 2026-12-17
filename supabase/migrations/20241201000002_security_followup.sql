-- 0002b — Security follow-up to 0001/0002 (applies immediately after 0002).
-- Nothing in 0001/0002 is edited. This migration:
--   (a) hardens every SECURITY DEFINER function (pinned search_path, fully qualified names)
--       and locks EXECUTE to authenticated + service_role only,
--   (b) removes write policies that revoked client grants can never satisfy,
--   (d) re-asserts RLS on every table and forces security_invoker on the status view.

-- ================================================================ (a) helpers
-- Design note: both helpers run as SECURITY DEFINER so policies do not recurse
-- into company_members RLS. search_path is pinned to the empty string and every
-- reference is schema-qualified, so a hostile session cannot shadow public/auth
-- objects. auth.uid() is schema-qualified too.

create or replace function public.active_member_company_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select cm.company_id
  from public.company_members cm
  where cm.user_id = auth.uid()
    and cm.status = 'active';
$$;

create or replace function public.has_company_permission(
  p_company uuid,
  p_area text,
  p_action text default 'manage'
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.company_members m
    join public.roles r on r.id = m.role_id
    left join public.role_permissions rp
      on rp.role_id = r.id
     and rp.area_code = p_area
    where m.company_id = p_company
      and m.user_id = auth.uid()
      and m.status = 'active'
      and not (p_area = any (m.revoked_permissions))
      and (
        p_area = any (m.extra_permissions)
        or (rp.area_code is not null and p_action = any (rp.actions))
      )
  );
$$;

-- EXECUTE is PUBLIC by default; strip that and hand it only to the roles that need it.
-- authenticated: client-side permission gating (UI affordances) and any select-time checks.
-- service_role: Edge Functions performing trusted writes with server-side validation.
revoke execute on function public.active_member_company_ids() from public, anon;
revoke execute on function public.has_company_permission(uuid, text, text) from public, anon;
grant execute on function public.active_member_company_ids() to authenticated, service_role;
grant execute on function public.has_company_permission(uuid, text, text) to authenticated, service_role;

-- Trigger helpers are not SECURITY DEFINER, but EXECUTE is still PUBLIC by default.
-- Trigger firing uses the table owner's privileges, so these revokes cannot break triggers.
revoke execute on function public.set_updated_at() from public, anon;
revoke execute on function public.guard_last_active_owner() from public, anon;

-- ================================================================ (b) write path
-- After 0002's grant revokes, anon/authenticated hold SELECT only on these tables;
-- every INSERT/UPDATE/DELETE from a client is impossible at the grant level,
-- independent of RLS. The insert/update/delete policies created in 0002 are
-- therefore dead rules that can never fire. Chosen design: clients are READ-ONLY
-- through RLS; every mutation (company settings, membership management, invitation
-- create/revoke/accept) goes through Edge Functions running as service_role with
-- explicit has_company_permission() validation inside the function and audit
-- logging. Rationale: one enforcement point instead of policy+grant drift,
-- inviter-authority and identity checks belong in trusted server code, and the
-- PRD requires backend-validated invitations and audited sensitive changes.
-- Dead policies removed accordingly:
drop policy companies_update on public.companies;
drop policy company_settings_update on public.company_settings;
drop policy company_members_insert on public.company_members;
drop policy company_members_update on public.company_members;
drop policy company_members_delete on public.company_members;
drop policy invitations_insert on public.invitations;
drop policy invitations_update on public.invitations;

-- Select policies remain: tenant-scoped reads for members on companies,
-- company_settings, company_members and invitations; open reference reads on the
-- three role-template tables. No select policy exists anywhere that is scoped by
-- anything other than authenticated membership, so reads cannot leak cross-tenant.

-- ================================================================ view safety
-- A view defaults to owner privileges; over an RLS table that would bypass RLS
-- for any client able to select the view. Force invoker security so RLS applies.
alter view public.invitations_with_status set (security_invoker = true);

-- ================================================================ (d) RLS re-assert
-- Idempotent belt-and-braces: every table from 0001 carries RLS. New tables in
-- later migrations must repeat this pattern; the pgTAP suite asserts it via
-- pg_class.relrowsecurity so any future table without RLS fails CI.
alter table public.companies           enable row level security;
alter table public.company_settings    enable row level security;
alter table public.roles               enable row level security;
alter table public.permission_areas    enable row level security;
alter table public.role_permissions    enable row level security;
alter table public.company_members     enable row level security;
alter table public.invitations         enable row level security;

-- ================================================================ (c) constraint contract
-- btree_gist is created in 0001 (verified there). The exclusion constraints land
-- in 0005, which must be written as PARTIAL exclusion constraints so cancelled
-- trips no longer reserve their vehicle/driver time window:
--   alter table public.trip_assignments
--     add constraint trip_assignments_vehicle_no_overlap
--     exclude using gist (vehicle_id with =, during with &&)
--     where (status not in ('cancelled'));
--   ... same shape for (driver_id, during) ...
-- Draft/scheduled/assigned/awaiting/in-progress/delayed/arrived/completed rows
-- still block overlapping windows; only cancelled releases the window. Completed
-- ranges are historical and cannot overlap future ranges anyway.
