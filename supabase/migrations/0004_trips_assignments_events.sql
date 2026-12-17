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
