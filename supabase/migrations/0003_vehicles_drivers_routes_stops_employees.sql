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
