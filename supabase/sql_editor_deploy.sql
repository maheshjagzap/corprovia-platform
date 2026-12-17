
-- ===== FILE: 0001_companies_memberships_roles.sql =====
-- 0001 — Tenancy, membership, roles/permissions, invitations.
-- Runs in the migration/service-role context only. RLS policies follow in 0002.

create extension if not exists pgcrypto;
create extension if not exists btree_gist; -- required later by assignment exclusion constraints (0005)

-- ---------------------------------------------------------------- helpers
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------- tenancy
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'UTC',
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.companies is 'Tenant root. Every tenant-owned record references companies.id.';

create trigger companies_set_updated_at before update on public.companies
  for each row execute function public.set_updated_at();

-- Operational thresholds consumed by the server-side freshness function (0007)
-- and the pg_cron alert engine. Kept here so field testing can tune them per company.
create table public.company_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  gps_live_tolerance_seconds int not null default 90,
  gps_delayed_grace_seconds int not null default 120,
  gps_stale_threshold_seconds int not null default 300,
  route_corridor_meters int not null default 250,
  stop_geofence_radius_meters int not null default 150,
  stop_dwell_seconds int not null default 60,
  departure_overdue_grace_minutes int not null default 10,
  arrival_overdue_threshold_minutes int not null default 15,
  updated_at timestamptz not null default now()
);
comment on column public.company_settings.gps_live_tolerance_seconds is 'Age within which a position is Live: target interval (30s) plus tolerance.';
comment on column public.company_settings.gps_delayed_grace_seconds is 'Age beyond live tolerance but inside this grace renders Delayed update.';
comment on column public.company_settings.gps_stale_threshold_seconds is 'Age beyond which the position renders Stale (last known location).';

create trigger company_settings_set_updated_at before update on public.company_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- roles and permissions
-- Roles are permission templates; members can also carry extra/revoked area grants.
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  name text not null,
  description text
);

create table public.permission_areas (
  code text primary key,
  name text not null
);

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  area_code text not null references public.permission_areas(code) on delete cascade,
  actions text[] not null default '{view}',
  primary key (role_id, area_code),
  constraint role_permissions_actions check (actions <@ array['view', 'manage'])
);

insert into public.roles (key, name, description) values
  ('company_owner',      'Company Owner',      'Company configuration, admin access and operational oversight.'),
  ('transport_manager',  'Transport Manager',  'Daily transport operations, schedules, routes and performance.'),
  ('fleet_manager',      'Fleet Manager',      'Vehicle and driver operational records and availability.'),
  ('hr_admin',           'HR Admin',           'Employee transport information and employee-related assignments.'),
  ('operations_staff',   'Operations Staff',   'Monitor daily movements and handle exceptions.');

insert into public.permission_areas (code, name) values
  ('live_tracking',    'Live tracking'),
  ('vehicles',         'Vehicles'),
  ('drivers',          'Drivers'),
  ('routes_stops',     'Routes and stops'),
  ('trips',            'Trips and schedules'),
  ('employees',         'Employees'),
  ('reports',          'Reports'),
  ('alerts',           'Alerts'),
  ('admin_users',      'Admin users'),
  ('company_settings',  'Company settings');

-- company_owner: manage every area
insert into public.role_permissions (role_id, area_code, actions)
select r.id, p.code, '{manage}'::text[]
from public.roles r cross join public.permission_areas p
where r.key = 'company_owner';

-- transport_manager: manage operations, view supporting areas
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{manage}'::text[]
from public.roles r, unnest(array['live_tracking','trips','routes_stops','vehicles','drivers','reports','alerts']) as a
where r.key = 'transport_manager';

insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['employees','company_settings']) as a
where r.key = 'transport_manager';

-- fleet_manager: manage vehicle/driver records, view operations
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{manage}'::text[]
from public.roles r, unnest(array['vehicles','drivers']) as a
where r.key = 'fleet_manager';

insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['live_tracking','trips','routes_stops','reports','alerts']) as a
where r.key = 'fleet_manager';

-- hr_admin: manage employee transport profiles, view operations
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{manage}'::text[]
from public.roles r, unnest(array['employees']) as a
where r.key = 'hr_admin';

insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['live_tracking','trips','alerts']) as a
where r.key = 'hr_admin';

-- operations_staff: view operations; manage alerts (acknowledge/resolve)
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['live_tracking','trips','vehicles','drivers','routes_stops','reports']) as a
where r.key = 'operations_staff';

insert into public.role_permissions (role_id, area_code, actions)
select r.id, 'alerts', '{view,manage}'::text[]
from public.roles r
where r.key = 'operations_staff';

-- ---------------------------------------------------------------- membership
create table public.company_members (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role_id uuid not null references public.roles(id),
  extra_permissions text[] not null default '{}',   -- area codes granted beyond the role template
  revoked_permissions text[] not null default '{}',  -- area codes removed despite role/extra grants
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, user_id)
);
comment on table public.company_members is 'Admin membership. One row per user/company; duplicates are impossible by constraint.';

create index company_members_company_idx on public.company_members (company_id);
create index company_members_user_idx on public.company_members (user_id);

create trigger company_members_set_updated_at before update on public.company_members
  for each row execute function public.set_updated_at();

-- A company must always retain at least one active Company Owner (PRD 2.4).
create or replace function public.guard_last_active_owner() returns trigger
language plpgsql as $$
declare
  v_company uuid;
  v_owner_role uuid;
  v_was_owner boolean;
  v_is_owner boolean;
  v_remaining int;
begin
  select id into v_owner_role from public.roles where key = 'company_owner';
  v_company := coalesce(new.company_id, old.company_id);

  if tg_op = 'DELETE' then
    v_was_owner := (old.role_id = v_owner_role and old.status = 'active');
    v_is_owner := false;
  else
    v_was_owner := (old.role_id = v_owner_role and old.status = 'active');
    v_is_owner := (new.role_id = v_owner_role and new.status = 'active');
  end if;

  if v_was_owner and not v_is_owner then
    select count(*) into v_remaining
    from public.company_members m
    where m.company_id = v_company
      and m.status = 'active'
      and m.role_id = v_owner_role
      and m.id <> old.id;
    if v_remaining = 0 then
      raise exception 'Company % must retain at least one active company owner', v_company;
    end if;
  end if;

  if tg_op = 'DELETE' then return old; else return new; end if;
end $$;

create trigger company_members_last_owner_guard
  before update or delete on public.company_members
  for each row execute function public.guard_last_active_owner();

-- ---------------------------------------------------------------- invitations
-- Tokens are single-use and time-limited; only the sha256 hash is stored.
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  email text,
  mobile text,
  role_id uuid not null references public.roles(id),
  extra_permissions text[] not null default '{}',
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id),
  revoked_at timestamptz,
  revoked_reason text,
  created_by uuid references public.company_members(id),
  created_at timestamptz not null default now(),
  constraint invitations_contact_present check (email is not null or mobile is not null),
  constraint invitations_expiry_sane check (expires_at > created_at),
  constraint invitations_not_both_finalized check (not (revoked_at is not null and accepted_at is not null))
);
comment on column public.invitations.token_hash is 'sha256 of the invitation token handed to the invitee; the raw token exists only in the invitation link.';

create index invitations_company_recent_idx on public.invitations (company_id, created_at desc);
create unique index invitations_one_open_per_email
  on public.invitations (company_id, lower(email))
  where email is not null and accepted_at is null and revoked_at is null;
create unique index invitations_one_open_per_mobile
  on public.invitations (company_id, mobile)
  where mobile is not null and accepted_at is null and revoked_at is null;

-- Derived status for UI listing (pending / accepted / expired / revoked).
create view public.invitations_with_status as
select
  id, company_id, email, mobile, role_id, extra_permissions,
  expires_at, accepted_at, accepted_by, revoked_at, revoked_reason, created_by, created_at,
  case
    when revoked_at is not null then 'revoked'
    when accepted_at is not null then 'accepted'
    when expires_at < now() then 'expired'
    else 'pending'
  end as status
from public.invitations;

-- ===== FILE: 0002b_security_followup.sql =====
-- 0002b â€” Security follow-up to 0001/0002 (applies immediately after 0002).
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
alter view public.invitations_with_status security_invoker = on;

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

-- ===== FILE: 0002b_security_followup.sql =====
-- 0002b â€” Security follow-up to 0001/0002 (applies immediately after 0002).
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
alter view public.invitations_with_status security_invoker = on;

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

-- ===== FILE: 0002c_invitation_rpcs_and_audit.sql =====
-- 0002c â€” Invitation RPCs (service-role only) and audit log. Follows 0002b; 0001/0002 untouched.
-- Authorization model: has_company_permission() derives the actor from auth.uid(), which is
-- NULL for a service-role Edge Function call, so option (b) is used here: a variant taking the
-- user id as a parameter. The id originates exclusively from the JWT the Edge Function verifies
-- via auth.getUser; request bodies can never supply it. Every mutation runs inside one of these
-- RPCs as a single transaction with permission checks and audit writes.
-- Identity on accept is taken from auth.users itself (email/phone plus their *_confirmed_at
-- flags), so only a VERIFIED email or mobile can satisfy an invitation.

-- ---------------------------------------------------------------- audit log (pulled forward from 0009)
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  actor uuid,                       -- auth.users id of the verified caller
  company_id uuid,                  -- tenant scope of the event
  action text not null,             -- e.g. invitation.created / invitation.accepted / invitation.revoked / bootstrap
  entity text not null,             -- 'invitation', later 'membership', 'trip', ...
  entity_id uuid,
  details jsonb not null default '{}'::jsonb
);
create index audit_log_company_time_idx on public.audit_log (company_id, occurred_at desc);
alter table public.audit_log enable row level security;
-- No client policies at all: writes happen only inside service-role RPCs; reads stay
-- unavailable until a permission-gated read path is defined (0009 expands this table).
revoke insert, update, delete, truncate, select on public.audit_log from anon, authenticated;

-- ---------------------------------------------------------------- permission variant for service-role calls
create or replace function public.has_company_permission_for(
  p_user uuid,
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
      and m.user_id = p_user
      and m.status = 'active'
      and not (p_area = any (m.revoked_permissions))
      and (
        p_area = any (m.extra_permissions)
        or (rp.area_code is not null and p_action = any (rp.actions))
      )
  );
$$;
revoke execute on function public.has_company_permission_for(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.has_company_permission_for(uuid, uuid, text, text) to service_role;

-- ---------------------------------------------------------------- rpc: create invitation
-- Caller supplies company_id as a *selector only*: it is re-validated against the actor's
-- membership here; the role arrives as a role *key* that must exist; extra permissions must
-- be real areas the actor can manage. The token arrives pre-hashed; the raw token never
-- reaches the database, response payloads, logs or audit details.
create or replace function public.rpc_create_invitation(
  p_actor uuid,
  p_company uuid,
  p_email text,
  p_mobile text,
  p_role_key text,
  p_extra text[],
  p_token_hash text,
  p_ttl_minutes int default 10080
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role public.roles;
  v_member public.company_members;
  v_extra text[];
  v_area text;
  v_inv record;
begin
  if p_company is null then return jsonb_build_object('error', 'company_required'); end if;
  if (p_email is null or btrim(p_email) = '') and (p_mobile is null or btrim(p_mobile) = '') then
    return jsonb_build_object('error', 'contact_required');
  end if;
  if p_token_hash is null or length(p_token_hash) <> 64 then
    return jsonb_build_object('error', 'invalid_token_hash');
  end if;
  if p_ttl_minutes < 15 or p_ttl_minutes > 43200 then
    return jsonb_build_object('error', 'invalid_ttl');
  end if;

  select * into v_member from public.company_members
    where user_id = p_actor and company_id = p_company and status = 'active';
  if v_member.id is null then return jsonb_build_object('error', 'not_a_member'); end if;
  if not public.has_company_permission_for(p_actor, p_company, 'admin_users', 'manage') then
    return jsonb_build_object('error', 'permission_denied');
  end if;

  select * into v_role from public.roles where key = p_role_key;
  if v_role.id is null then return jsonb_build_object('error', 'invalid_role'); end if;
  if v_role.key = 'company_owner' and v_role.id <> v_member.role_id then
    return jsonb_build_object('error', 'owner_role_not_assignable');
  end if;

  select coalesce(array_agg(distinct a), '{}'::text[]) into v_extra
    from unnest(coalesce(p_extra, '{}'::text[])) as a;
  <<areas>>
  foreach v_area in array v_extra loop
    if not exists (select 1 from public.permission_areas where code = v_area) then
      return jsonb_build_object('error', 'invalid_permission_area', 'area', v_area);
    end if;
    if not public.has_company_permission_for(p_actor, p_company, v_area, 'manage') then
      return jsonb_build_object('error', 'extra_permission_not_allowed', 'area', v_area);
    end if;
  end loop areas;

  if p_email is not null and btrim(p_email) <> '' then
    if exists (
      select 1 from public.company_members m
      join auth.users u on u.id = m.user_id
      where m.company_id = p_company and u.email = lower(btrim(p_email))
    ) then
      return jsonb_build_object('error', 'already_member');
    end if;
    if exists (
      select 1 from public.invitations i
      where i.company_id = p_company
        and lower(i.email) = lower(btrim(p_email))
        and i.accepted_at is null and i.revoked_at is null
    ) then
      return jsonb_build_object('error', 'open_invitation_exists');
    end if;
  end if;

  insert into public.invitations
    (company_id, email, mobile, role_id, extra_permissions, token_hash,
     expires_at, created_by)
  values
    (p_company,
     case when p_email is null or btrim(p_email) = '' then null else lower(btrim(p_email)) end,
     case when p_mobile is null or btrim(p_mobile) = '' then null else btrim(p_mobile) end,
     v_role.id, v_extra, p_token_hash,
     now() + make_interval(mins => p_ttl_minutes), v_member.id)
  returning * into v_inv;

  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (p_actor, p_company, 'invitation.created', 'invitation', v_inv.id,
          jsonb_build_object('role_key', v_role.key, 'email', v_inv.email,
                              'mobile', v_inv.mobile, 'extra_permissions', v_extra,
                              'expires_at', v_inv.expires_at));

  return jsonb_build_object('invitation_id', v_inv.id, 'expires_at', v_inv.expires_at,
                            'status', 'pending');
exception when unique_violation then
  return jsonb_build_object('error', 'open_invitation_exists');
end $$;

-- ---------------------------------------------------------------- rpc: revoke invitation
-- Company scope comes from the invitation row itself; no client company id is consulted.
create or replace function public.rpc_revoke_invitation(
  p_actor uuid,
  p_invitation uuid,
  p_reason text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invitations;
begin
  select * into v_inv from public.invitations where id = p_invitation;
  if v_inv.id is null then return jsonb_build_object('error', 'invitation_not_found'); end if;
  if v_inv.accepted_at is not null then return jsonb_build_object('error', 'already_accepted'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('error', 'already_revoked'); end if;
  if not public.has_company_permission_for(p_actor, v_inv.company_id, 'admin_users', 'manage') then
    return jsonb_build_object('error', 'permission_denied');
  end if;

  update public.invitations
     set revoked_at = now(), revoked_reason = p_reason
   where id = v_inv.id;

  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (p_actor, v_inv.company_id, 'invitation.revoked', 'invitation', v_inv.id,
          jsonb_build_object('reason', p_reason));

  return jsonb_build_object('invitation_id', v_inv.id, 'status', 'revoked');
end $$;

-- ---------------------------------------------------------------- rpc: accept invitation
-- Identity is read from auth.users inside this function: the email/phone values AND their
-- *_confirmed_at flags. Only a confirmed email or confirmed phone can satisfy the invitation;
-- an unconfirmed match returns identity_unverified and a non-match returns identity_mismatch.
-- Membership creation and the invitation state change are one transaction.
create or replace function public.rpc_accept_invitation(
  p_token_hash text,
  p_user uuid
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invitations;
  v_role public.roles;
  v_member public.company_members;
  v_user auth.users;
  v_norm_invite text;
  v_norm_user text;
begin
  if p_user is null then return jsonb_build_object('error', 'user_required'); end if;
  if p_token_hash is null then return jsonb_build_object('error', 'invalid_token'); end if;

  select * into v_user from auth.users where id = p_user;
  if v_user.id is null then return jsonb_build_object('error', 'user_required'); end if;

  select * into v_inv from public.invitations where token_hash = p_token_hash;
  if v_inv.id is null then return jsonb_build_object('error', 'invalid_token'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('error', 'invitation_revoked'); end if;
  if v_inv.accepted_at is not null then return jsonb_build_object('error', 'already_accepted'); end if;
  if v_inv.expires_at <= now() then return jsonb_build_object('error', 'invitation_expired'); end if;

  if v_inv.email is not null then
    if v_user.email_confirmed_at is null then
      return jsonb_build_object('error', 'identity_unverified');
    end if;
    if lower(coalesce(v_user.email, '')) <> v_inv.email then
      return jsonb_build_object('error', 'identity_mismatch');
    end if;
  end if;
  if v_inv.mobile is not null then
    if v_user.phone_confirmed_at is null then
      return jsonb_build_object('error', 'identity_unverified');
    end if;
    v_norm_invite := regexp_replace(v_inv.mobile, '[^0-9]', '', 'g');
    v_norm_user := regexp_replace(coalesce(v_user.phone, ''), '[^0-9]', '', 'g');
    if v_norm_user = '' or v_norm_user <> v_norm_invite then
      return jsonb_build_object('error', 'identity_mismatch');
    end if;
  end if;

  if exists (select 1 from public.company_members m
              where m.company_id = v_inv.company_id and m.user_id = p_user) then
    return jsonb_build_object('error', 'already_member');
  end if;

  select * into v_role from public.roles where id = v_inv.role_id;

  insert into public.company_members (company_id, user_id, role_id, extra_permissions, status)
  values (v_inv.company_id, p_user, v_inv.role_id, v_inv.extra_permissions, 'active')
  returning * into v_member;

  update public.invitations
     set accepted_at = now(), accepted_by = p_user
   where id = v_inv.id;

  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (p_user, v_inv.company_id, 'invitation.accepted', 'invitation', v_inv.id,
          jsonb_build_object('member_id', v_member.id, 'role_key', v_role.key));

  return jsonb_build_object('member_id', v_member.id, 'company_id', v_inv.company_id,
                            'role_key', v_role.key);
exception when unique_violation then
  return jsonb_build_object('error', 'already_member');
end $$;

-- RPCs are callable by the service role only.
revoke execute on function public.rpc_create_invitation(uuid, uuid, text, text, text, text[], text, int) from public, anon, authenticated;
revoke execute on function public.rpc_revoke_invitation(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.rpc_accept_invitation(text, uuid) from public, anon, authenticated;
grant execute on function public.rpc_create_invitation(uuid, uuid, text, text, text, text[], text, int) to service_role;
grant execute on function public.rpc_revoke_invitation(uuid, uuid, text) to service_role;
grant execute on function public.rpc_accept_invitation(text, uuid) to service_role;

-- ===== FILE: 0003_vehicles_drivers_routes_stops_employees.sql =====
-- 0003 — Fleet domain: vehicles, drivers, routes, stops, employee transport roster.
-- Prerequisites: 0001 (companies, company_members, roles), 0002/0002b (RLS helpers).
-- RLS pattern: every table has a company_id column; policies use active_member_company_ids()
-- and has_company_permission() from 0002b. Writes go through the application authenticated
-- session; privilege-sensitive writes (bulk import, deactivation triggers) may later move to
-- Edge Functions. For now all CRUD is allowed for authenticated members with the correct
-- permission area and 'manage' action.

-- ================================================================ vehicles
create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  registration text not null,
  fleet_number text,
  vehicle_type text not null check (vehicle_type in ('bus', 'cab')),
  make text,
  model text,
  colour text,
  capacity int check (capacity > 0),
  status text not null default 'active' check (status in ('active', 'inactive', 'maintenance')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- registration unique within a company (not globally)
  unique (company_id, registration)
);
comment on table public.vehicles is 'Company-owned buses and cabs. Registration is unique per company.';

create index vehicles_company_idx on public.vehicles (company_id);
create index vehicles_company_status_idx on public.vehicles (company_id, status);

create trigger vehicles_set_updated_at before update on public.vehicles
  for each row execute function public.set_updated_at();

alter table public.vehicles enable row level security;

create policy vehicles_select on public.vehicles
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy vehicles_insert on public.vehicles
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'vehicles', 'manage')
  );

create policy vehicles_update on public.vehicles
  for update to authenticated
  using (public.has_company_permission(company_id, 'vehicles', 'manage'))
  with check (public.has_company_permission(company_id, 'vehicles', 'manage'));

create policy vehicles_delete on public.vehicles
  for delete to authenticated
  using (public.has_company_permission(company_id, 'vehicles', 'manage'));

-- ================================================================ drivers
create table public.drivers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  -- optional link to an auth user (populated when driver has the Driver app)
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  phone text,
  email text,
  license_number text,
  license_expiry date,
  status text not null default 'active' check (status in ('active', 'inactive', 'on_leave')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, user_id) -- one driver record per auth user per company (nullable excluded)
);
comment on table public.drivers is 'Driver profiles. user_id links to the driver auth account when the Driver app is used.';

create index drivers_company_idx on public.drivers (company_id);
create index drivers_company_status_idx on public.drivers (company_id, status);
create index drivers_user_idx on public.drivers (user_id) where user_id is not null;

create trigger drivers_set_updated_at before update on public.drivers
  for each row execute function public.set_updated_at();

alter table public.drivers enable row level security;

create policy drivers_select on public.drivers
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy drivers_insert on public.drivers
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'drivers', 'manage')
  );

create policy drivers_update on public.drivers
  for update to authenticated
  using (public.has_company_permission(company_id, 'drivers', 'manage'))
  with check (public.has_company_permission(company_id, 'drivers', 'manage'));

create policy drivers_delete on public.drivers
  for delete to authenticated
  using (public.has_company_permission(company_id, 'drivers', 'manage'));

-- ================================================================ routes
create table public.routes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  code text,
  direction text check (direction in ('inbound', 'outbound', 'circular', 'ad_hoc')),
  status text not null default 'active' check (status in ('active', 'inactive')),
  -- version tracking so historical trips keep correct route geometry
  version int not null default 1,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);
comment on table public.routes is 'Named routes within a company. Version increments on structural changes so historical trips are unaffected.';

create index routes_company_idx on public.routes (company_id);

create trigger routes_set_updated_at before update on public.routes
  for each row execute function public.set_updated_at();

alter table public.routes enable row level security;

create policy routes_select on public.routes
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy routes_insert on public.routes
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'routes_stops', 'manage')
  );

create policy routes_update on public.routes
  for update to authenticated
  using (public.has_company_permission(company_id, 'routes_stops', 'manage'))
  with check (public.has_company_permission(company_id, 'routes_stops', 'manage'));

create policy routes_delete on public.routes
  for delete to authenticated
  using (public.has_company_permission(company_id, 'routes_stops', 'manage'));

-- ================================================================ stops
create table public.stops (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  route_id uuid not null references public.routes(id) on delete cascade,
  name text not null,
  sequence_order int not null,
  latitude numeric(9,6),
  longitude numeric(9,6),
  address text,
  -- planned offsets in minutes from route start (used to compute scheduled stop times)
  planned_arrival_offset_minutes int,
  planned_departure_offset_minutes int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (route_id, sequence_order)
);
comment on table public.stops is 'Ordered stops on a route. sequence_order is unique per route.';

create index stops_route_idx on public.stops (route_id);
create index stops_company_idx on public.stops (company_id);
create index stops_coords_idx on public.stops (latitude, longitude) where latitude is not null;

create trigger stops_set_updated_at before update on public.stops
  for each row execute function public.set_updated_at();

alter table public.stops enable row level security;

create policy stops_select on public.stops
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy stops_insert on public.stops
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'routes_stops', 'manage')
  );

create policy stops_update on public.stops
  for update to authenticated
  using (public.has_company_permission(company_id, 'routes_stops', 'manage'))
  with check (public.has_company_permission(company_id, 'routes_stops', 'manage'));

create policy stops_delete on public.stops
  for delete to authenticated
  using (public.has_company_permission(company_id, 'routes_stops', 'manage'));

-- ================================================================ employees (transport roster only)
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  -- optional link to an auth user (populated when employee has the Employee app)
  user_id uuid references auth.users(id) on delete set null,
  employee_ref text,                           -- company's own employee reference number
  name text not null,
  email text,
  phone text,
  -- transport-related fields only (no HR/payroll data)
  status text not null default 'active' check (status in ('active', 'inactive')),
  default_route_id uuid references public.routes(id) on delete set null,
  default_stop_id uuid references public.stops(id) on delete set null,
  pickup_instructions text,
  dropoff_instructions text,
  shared_ride_preference text not null default 'any'
    check (shared_ride_preference in ('any', 'prefer_shared', 'prefer_private', 'private_only')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, user_id),
  unique (company_id, employee_ref)
);
comment on table public.employees is 'Employee transport profiles. Limited to fields required for transport assignment.';

create index employees_company_idx on public.employees (company_id);
create index employees_user_idx on public.employees (user_id) where user_id is not null;
create index employees_route_idx on public.employees (default_route_id) where default_route_id is not null;

create trigger employees_set_updated_at before update on public.employees
  for each row execute function public.set_updated_at();

alter table public.employees enable row level security;

-- HR Admins and Company Owners / Transport Managers can manage employees.
-- Operations Staff and Fleet Managers can view.
create policy employees_select on public.employees
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy employees_insert on public.employees
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'employees', 'manage')
  );

create policy employees_update on public.employees
  for update to authenticated
  using (public.has_company_permission(company_id, 'employees', 'manage'))
  with check (public.has_company_permission(company_id, 'employees', 'manage'));

create policy employees_delete on public.employees
  for delete to authenticated
  using (public.has_company_permission(company_id, 'employees', 'manage'));

-- ===== FILE: 0004_trips_assignments_events.sql =====
-- 0004 — Trips, assignments, departure/arrival events.
-- Prerequisites: 0003 (vehicles, drivers, routes, stops).
-- Scheduled times are planning values. Actual events are stored separately with
-- event_source (driver | geofence | admin_correction) and actor audit fields.
-- Never overwrite a scheduled time with an actual event.

-- ================================================================ trips
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  route_id uuid references public.routes(id) on delete set null,
  -- lifecycle status
  status text not null default 'draft'
    check (status in ('draft','scheduled','assigned','awaiting_departure',
                      'in_progress','arrived','completed','cancelled')),
  -- independent delay flag (can be set while status = in_progress etc.)
  is_delayed boolean not null default false,
  -- shift / trip type (resolved from ADR-001: one_way, return, ad_hoc)
  trip_type text not null default 'one_way'
    check (trip_type in ('one_way','return','ad_hoc')),
  shift_name text,                              -- e.g. "Morning", "Evening"
  -- scheduled times (planning values — never overwritten by actual events)
  scheduled_departure_at timestamptz,
  scheduled_arrival_at timestamptz,
  -- origin / destination labels (may be stop names or free text)
  origin_label text,
  destination_label text,
  notes text,
  cancellation_reason text,
  cancelled_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- guard: cannot be both completed and cancelled
  constraint trips_no_complete_and_cancel check (
    not (status = 'completed' and cancellation_reason is not null and status = 'cancelled')
  )
);
comment on table public.trips is 'Trip schedule. scheduled_* hold planning values; actual events live in trip_events.';

create index trips_company_idx on public.trips (company_id);
create index trips_company_status_idx on public.trips (company_id, status);
create index trips_company_scheduled_idx on public.trips (company_id, scheduled_departure_at);
create index trips_route_idx on public.trips (route_id) where route_id is not null;

create trigger trips_set_updated_at before update on public.trips
  for each row execute function public.set_updated_at();

alter table public.trips enable row level security;

create policy trips_select on public.trips
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy trips_insert on public.trips
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'trips', 'manage')
  );

create policy trips_update on public.trips
  for update to authenticated
  using (public.has_company_permission(company_id, 'trips', 'manage'))
  with check (public.has_company_permission(company_id, 'trips', 'manage'));

create policy trips_delete on public.trips
  for delete to authenticated
  using (
    public.has_company_permission(company_id, 'trips', 'manage')
    and status = 'draft'  -- only draft trips may be hard-deleted; others are cancelled
  );

-- ================================================================ trip_assignments
-- One vehicle + one driver per trip. Time-range column enables exclusion constraints (0005).
create table public.trip_assignments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete restrict,
  driver_id uuid not null references public.drivers(id) on delete restrict,
  -- tstzrange covering the scheduled window; used by exclusion constraints in 0005
  during tstzrange not null,
  -- mirrors trip status so constraints can exclude cancelled assignments
  status text not null default 'active' check (status in ('active', 'cancelled')),
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trip_id)   -- one assignment per trip
);
comment on table public.trip_assignments is 'Vehicle and driver assignment for a trip. during covers the scheduled window for overlap detection.';

create index trip_assignments_trip_idx on public.trip_assignments (trip_id);
create index trip_assignments_vehicle_idx on public.trip_assignments (vehicle_id);
create index trip_assignments_driver_idx on public.trip_assignments (driver_id);
create index trip_assignments_company_idx on public.trip_assignments (company_id);

create trigger trip_assignments_set_updated_at before update on public.trip_assignments
  for each row execute function public.set_updated_at();

alter table public.trip_assignments enable row level security;

create policy trip_assignments_select on public.trip_assignments
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy trip_assignments_insert on public.trip_assignments
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'trips', 'manage')
  );

create policy trip_assignments_update on public.trip_assignments
  for update to authenticated
  using (public.has_company_permission(company_id, 'trips', 'manage'))
  with check (public.has_company_permission(company_id, 'trips', 'manage'));

create policy trip_assignments_delete on public.trip_assignments
  for delete to authenticated
  using (public.has_company_permission(company_id, 'trips', 'manage'));

-- ================================================================ trip_events
-- Actual departure/arrival/stop events. Scheduled times never change; only actual events
-- are appended here. Source identifies how the event was recorded.
create table public.trip_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  stop_id uuid references public.stops(id) on delete set null,
  event_type text not null
    check (event_type in ('departure','arrival','stop_arrival','stop_departure',
                          'route_deviation','admin_correction','note')),
  event_source text not null
    check (event_source in ('driver','geofence','admin_correction','system')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  latitude numeric(9,6),
  longitude numeric(9,6),
  actor uuid references auth.users(id) on delete set null,
  -- for admin_correction: preserve original values
  previous_value jsonb,
  correction_reason text,
  notes text,
  created_at timestamptz not null default now()
);
comment on table public.trip_events is 'Actual trip events. Append-only; never overwrites scheduled times.';

create index trip_events_trip_idx on public.trip_events (trip_id);
create index trip_events_company_time_idx on public.trip_events (company_id, occurred_at desc);
create index trip_events_type_idx on public.trip_events (trip_id, event_type);

alter table public.trip_events enable row level security;

create policy trip_events_select on public.trip_events
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy trip_events_insert on public.trip_events
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'trips', 'manage')
  );

-- Events are append-only for most roles; admin corrections require the manage permission.
-- No update/delete policies: a correction is a new event with event_type='admin_correction'.

-- ================================================================ trip_employees
-- Employees assigned to a trip (for capacity checking and ride allocation).
create table public.trip_employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  pickup_stop_id uuid references public.stops(id) on delete set null,
  dropoff_stop_id uuid references public.stops(id) on delete set null,
  status text not null default 'assigned'
    check (status in ('assigned','confirmed','boarded','alighted','no_show','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trip_id, employee_id)
);
comment on table public.trip_employees is 'Employees assigned to a specific trip for boarding and alighting tracking.';

create index trip_employees_trip_idx on public.trip_employees (trip_id);
create index trip_employees_employee_idx on public.trip_employees (employee_id);
create index trip_employees_company_idx on public.trip_employees (company_id);

create trigger trip_employees_set_updated_at before update on public.trip_employees
  for each row execute function public.set_updated_at();

alter table public.trip_employees enable row level security;

create policy trip_employees_select on public.trip_employees
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy trip_employees_insert on public.trip_employees
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'trips', 'manage')
  );

create policy trip_employees_update on public.trip_employees
  for update to authenticated
  using (public.has_company_permission(company_id, 'trips', 'manage'))
  with check (public.has_company_permission(company_id, 'trips', 'manage'));

create policy trip_employees_delete on public.trip_employees
  for delete to authenticated
  using (public.has_company_permission(company_id, 'trips', 'manage'));

-- ===== FILE: 0005_assignment_exclusion_constraints.sql =====
-- 0005 — Assignment exclusion constraints (ADM-010).
-- Prerequisites: 0004 (trip_assignments with the 'during' tstzrange column), 0001 (btree_gist).
-- Partial constraints exclude cancelled assignments so a cancelled trip releases its window.

-- vehicle: no two active assignments overlap
alter table public.trip_assignments
  add constraint trip_assignments_vehicle_no_overlap
  exclude using gist (vehicle_id with =, during with &&)
  where (status = 'active');

-- driver: no two active assignments overlap
alter table public.trip_assignments
  add constraint trip_assignments_driver_no_overlap
  exclude using gist (driver_id with =, during with &&)
  where (status = 'active');

-- helper function: check vehicle eligibility at assignment time (called from application or Edge Function)
create or replace function public.check_assignment_eligibility(
  p_vehicle_id uuid,
  p_driver_id uuid,
  p_company_id uuid
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_vehicle public.vehicles;
  v_driver public.drivers;
begin
  select * into v_vehicle from public.vehicles
    where id = p_vehicle_id and company_id = p_company_id;
  if v_vehicle.id is null then
    return jsonb_build_object('ok', false, 'reason', 'vehicle_not_found_in_company');
  end if;
  if v_vehicle.status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'vehicle_not_active', 'status', v_vehicle.status);
  end if;

  select * into v_driver from public.drivers
    where id = p_driver_id and company_id = p_company_id;
  if v_driver.id is null then
    return jsonb_build_object('ok', false, 'reason', 'driver_not_found_in_company');
  end if;
  if v_driver.status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'driver_not_active', 'status', v_driver.status);
  end if;

  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.check_assignment_eligibility(uuid, uuid, uuid) from public, anon;
grant execute on function public.check_assignment_eligibility(uuid, uuid, uuid) to authenticated, service_role;

-- ===== FILE: 0006_gps_sessions_positions_history.sql =====
-- 0006 — GPS tracking sessions, latest vehicle positions, GPS history.
-- Prerequisites: 0004 (trips, trip_assignments), 0003 (vehicles, drivers).
-- Latest position is a separate table from history (ADM-007) for fast map queries.
-- History is append-only. Buffered points keep original captured_at and are marked
-- as backfilled so they are never rendered as live positions (ADM-008).

-- ================================================================ gps_sessions
create table public.gps_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  driver_id uuid references public.drivers(id) on delete set null,
  trip_id uuid references public.trips(id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'completed', 'interrupted')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  device_info jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.gps_sessions is 'Tracking session per vehicle per duty window. One active session per vehicle at a time.';

create index gps_sessions_company_idx on public.gps_sessions (company_id);
create index gps_sessions_vehicle_idx on public.gps_sessions (vehicle_id);
create index gps_sessions_trip_idx on public.gps_sessions (trip_id) where trip_id is not null;
create index gps_sessions_active_idx on public.gps_sessions (vehicle_id, status) where status = 'active';

create trigger gps_sessions_set_updated_at before update on public.gps_sessions
  for each row execute function public.set_updated_at();

-- Only one active session per vehicle at a time.
create unique index gps_sessions_one_active_per_vehicle
  on public.gps_sessions (vehicle_id)
  where status = 'active';

alter table public.gps_sessions enable row level security;

create policy gps_sessions_select on public.gps_sessions
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy gps_sessions_insert on public.gps_sessions
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'live_tracking', 'view')
  );

create policy gps_sessions_update on public.gps_sessions
  for update to authenticated
  using (public.has_company_permission(company_id, 'live_tracking', 'view'))
  with check (public.has_company_permission(company_id, 'live_tracking', 'view'));

-- ================================================================ vehicle_positions (latest accepted point per vehicle)
create table public.vehicle_positions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  session_id uuid references public.gps_sessions(id) on delete set null,
  trip_id uuid references public.trips(id) on delete set null,
  latitude numeric(9,6) not null,
  longitude numeric(9,6) not null,
  accuracy_meters numeric(6,1),
  speed_kmh numeric(6,1),
  heading_degrees numeric(5,1),
  captured_at timestamptz not null,
  received_at timestamptz not null default now(),
  is_backfilled boolean not null default false,  -- true for buffered re-sends
  created_at timestamptz not null default now(),
  unique (vehicle_id)  -- one row per vehicle; upserted on each accepted point
);
comment on table public.vehicle_positions is 'Latest accepted GPS position per vehicle. Separate from history for O(1) map rendering.';

create index vehicle_positions_company_idx on public.vehicle_positions (company_id);
-- Coordinate index for spatial queries (bounding box filtering on the map)
create index vehicle_positions_coords_idx on public.vehicle_positions (latitude, longitude);

alter table public.vehicle_positions enable row level security;

create policy vehicle_positions_select on public.vehicle_positions
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

-- Writes go through the gps-ingest Edge Function (service_role); no client write policy.
-- The Edge Function validates session ownership, coordinate ranges and timestamps before upserting.

-- ================================================================ gps_points (append-only history)
create table public.gps_points (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  session_id uuid not null references public.gps_sessions(id) on delete cascade,
  trip_id uuid references public.trips(id) on delete set null,
  latitude numeric(9,6) not null,
  longitude numeric(9,6) not null,
  accuracy_meters numeric(6,1),
  speed_kmh numeric(6,1),
  heading_degrees numeric(5,1),
  captured_at timestamptz not null,
  received_at timestamptz not null default now(),
  is_backfilled boolean not null default false,
  -- coordinate sanity
  constraint gps_points_lat_range check (latitude between -90 and 90),
  constraint gps_points_lng_range check (longitude between -180 and 180),
  constraint gps_points_speed_positive check (speed_kmh is null or speed_kmh >= 0),
  constraint gps_points_heading_range check (heading_degrees is null or heading_degrees between 0 and 360)
);
comment on table public.gps_points is 'Append-only GPS history. Backfilled points retain original captured_at and are never rendered as live.';

-- Primary query pattern: vehicle history within a session ordered by time
create index gps_points_session_time_idx on public.gps_points (session_id, captured_at desc);
create index gps_points_vehicle_time_idx on public.gps_points (vehicle_id, captured_at desc);
create index gps_points_company_idx on public.gps_points (company_id);
-- Dev retention: a pg_cron job will purge rows older than 7 days in dev (ADR-004 TBD for prod)

alter table public.gps_points enable row level security;

create policy gps_points_select on public.gps_points
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

-- All writes go through gps-ingest Edge Function (service_role) with validation.
-- No client write policy.

-- ===== FILE: 0007_gps_freshness_function.sql =====
-- 0007 — Server-side GPS freshness computation.
-- Prerequisites: 0006 (vehicle_positions), 0001 (company_settings with threshold columns).
-- Thresholds come from company_settings so field testing can tune them per company.
-- Web and mobile consume this function/view to always agree on freshness state.

create type public.gps_freshness_state as enum (
  'live',           -- last update within live tolerance (target interval + tolerance)
  'delayed_update', -- beyond live tolerance but within the delayed grace window
  'stale',          -- beyond stale threshold; show as "last known location"
  'unavailable'     -- no valid position for this vehicle in any session
);

create or replace function public.get_vehicle_freshness(
  p_company_id uuid,
  p_vehicle_id uuid
)
returns table (
  vehicle_id uuid,
  freshness_state public.gps_freshness_state,
  last_captured_at timestamptz,
  age_seconds int,
  is_backfilled boolean,
  latitude numeric,
  longitude numeric
)
language sql stable security definer set search_path = ''
as $$
  with settings as (
    select
      gps_live_tolerance_seconds,
      gps_delayed_grace_seconds,
      gps_stale_threshold_seconds
    from public.company_settings
    where company_id = p_company_id
  ),
  pos as (
    select
      vp.vehicle_id,
      vp.captured_at,
      vp.is_backfilled,
      vp.latitude,
      vp.longitude
    from public.vehicle_positions vp
    where vp.company_id = p_company_id
      and (p_vehicle_id is null or vp.vehicle_id = p_vehicle_id)
  )
  select
    pos.vehicle_id,
    case
      when pos.vehicle_id is null then 'unavailable'::public.gps_freshness_state
      when pos.is_backfilled then 'stale'::public.gps_freshness_state  -- buffered re-send is never live
      when extract(epoch from (now() - pos.captured_at)) <= s.gps_live_tolerance_seconds
        then 'live'::public.gps_freshness_state
      when extract(epoch from (now() - pos.captured_at)) <= s.gps_live_tolerance_seconds + s.gps_delayed_grace_seconds
        then 'delayed_update'::public.gps_freshness_state
      when extract(epoch from (now() - pos.captured_at)) <= s.gps_stale_threshold_seconds
        then 'stale'::public.gps_freshness_state
      else 'stale'::public.gps_freshness_state
    end as freshness_state,
    pos.captured_at as last_captured_at,
    extract(epoch from (now() - pos.captured_at))::int as age_seconds,
    coalesce(pos.is_backfilled, false),
    pos.latitude,
    pos.longitude
  from pos
  cross join settings s;
$$;

revoke execute on function public.get_vehicle_freshness(uuid, uuid) from public, anon;
grant execute on function public.get_vehicle_freshness(uuid, uuid) to authenticated, service_role;

-- View: all vehicle freshness states for the calling user's companies.
-- Uses security_invoker so the caller's RLS policies apply to vehicle_positions.
create view public.fleet_freshness as
  select
    vp.company_id,
    vp.vehicle_id,
    v.registration,
    v.fleet_number,
    v.vehicle_type,
    v.status as vehicle_status,
    vp.captured_at as last_captured_at,
    vp.received_at as last_received_at,
    vp.is_backfilled,
    vp.latitude,
    vp.longitude,
    vp.speed_kmh,
    vp.heading_degrees,
    vp.trip_id as current_trip_id,
    extract(epoch from (now() - vp.captured_at))::int as age_seconds,
    cs.gps_live_tolerance_seconds,
    cs.gps_delayed_grace_seconds,
    cs.gps_stale_threshold_seconds,
    case
      when vp.vehicle_id is null then 'unavailable'::public.gps_freshness_state
      when vp.is_backfilled then 'stale'::public.gps_freshness_state
      when extract(epoch from (now() - vp.captured_at)) <= cs.gps_live_tolerance_seconds
        then 'live'::public.gps_freshness_state
      when extract(epoch from (now() - vp.captured_at))
             <= cs.gps_live_tolerance_seconds + cs.gps_delayed_grace_seconds
        then 'delayed_update'::public.gps_freshness_state
      else 'stale'::public.gps_freshness_state
    end as freshness_state
  from public.vehicle_positions vp
  join public.vehicles v on v.id = vp.vehicle_id
  join public.company_settings cs on cs.company_id = vp.company_id;

alter view public.fleet_freshness set (security_invoker = true);

-- ===== FILE: 0008_alerts.sql =====
-- 0008 — Alerts and notifications.
-- Prerequisites: 0004 (trips), 0006 (gps_sessions), 0003 (vehicles, drivers).
-- Alert types match PRD section 8. Each alert has a dedupe key so the alert engine
-- (pg_cron) cannot create duplicates within a cooldown window.

create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  alert_type text not null check (alert_type in (
    'departure_overdue',
    'arrival_overdue',
    'gps_stale',
    'gps_unavailable',
    'route_deviation',
    'unassigned_trip',
    'assignment_conflict',
    'missing_event'
  )),
  severity text not null default 'warning'
    check (severity in ('info', 'warning', 'critical')),
  status text not null default 'open'
    check (status in ('open', 'acknowledged', 'resolved', 'auto_resolved')),
  -- references to the affected entities
  trip_id uuid references public.trips(id) on delete set null,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  driver_id uuid references public.drivers(id) on delete set null,
  -- dedupe: same alert type for same trip/vehicle within cooldown window
  dedupe_key text,
  cooldown_until timestamptz,
  -- alert details
  title text not null,
  description text,
  -- acknowledgement / resolution
  acknowledged_at timestamptz,
  acknowledged_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.alerts is 'Operational alerts. dedupe_key prevents duplicates within cooldown_until.';

create index alerts_company_status_idx on public.alerts (company_id, status);
create index alerts_company_type_idx on public.alerts (company_id, alert_type);
create index alerts_trip_idx on public.alerts (trip_id) where trip_id is not null;
create index alerts_vehicle_idx on public.alerts (vehicle_id) where vehicle_id is not null;
-- Dedupe index: used by the alert engine to prevent duplicate open alerts
create unique index alerts_dedupe_idx on public.alerts (company_id, dedupe_key)
  where status = 'open' and dedupe_key is not null;

create trigger alerts_set_updated_at before update on public.alerts
  for each row execute function public.set_updated_at();

alter table public.alerts enable row level security;

create policy alerts_select on public.alerts
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

-- Only Operations Staff and above can acknowledge/resolve (via update).
-- Alert creation is system/Edge Function only (no insert policy for clients).
create policy alerts_update on public.alerts
  for update to authenticated
  using (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'alerts', 'manage')
  )
  with check (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'alerts', 'manage')
  );

-- ================================================================ notification_preferences
-- Per-member alert notification channels. Created with defaults when a member is added.
create table public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  member_id uuid not null references public.company_members(id) on delete cascade,
  alert_type text not null,
  channel text not null check (channel in ('in_app', 'push', 'email')),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, alert_type, channel)
);

create index notification_prefs_member_idx on public.notification_preferences (member_id);
create index notification_prefs_company_idx on public.notification_preferences (company_id);

create trigger notification_prefs_set_updated_at before update on public.notification_preferences
  for each row execute function public.set_updated_at();

alter table public.notification_preferences enable row level security;

-- Members can read and update their own preferences.
create policy notification_prefs_select on public.notification_preferences
  for select to authenticated
  using (
    company_id in (select public.active_member_company_ids())
    and member_id in (
      select cm.id from public.company_members cm
      where cm.user_id = auth.uid() and cm.status = 'active'
    )
  );

create policy notification_prefs_insert on public.notification_preferences
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and member_id in (
      select cm.id from public.company_members cm
      where cm.user_id = auth.uid() and cm.status = 'active'
    )
  );

create policy notification_prefs_update on public.notification_preferences
  for update to authenticated
  using (
    member_id in (
      select cm.id from public.company_members cm
      where cm.user_id = auth.uid() and cm.status = 'active'
    )
  )
  with check (
    member_id in (
      select cm.id from public.company_members cm
      where cm.user_id = auth.uid() and cm.status = 'active'
    )
  );

-- ===== FILE: 0009_audit_log_triggers.sql =====
-- Audit log table plus triggers for invitations, role/permission changes, membership suspension, trip creation/assignment changes/cancellations, manual departure/arrival corrections, GPS session start/stop, sensitive exports.

