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
