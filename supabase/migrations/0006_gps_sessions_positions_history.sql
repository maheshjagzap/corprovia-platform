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
