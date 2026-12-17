-- 0009 — Employee cab requests and Smart Cab Pooling allocation.
-- Prerequisites: 0003 (employees, routes, stops), 0004 (trips, trip_employees).
-- Replaces the original 0009 audit-triggers skeleton (audit log was created in 0002c;
-- triggers are added here after all business tables exist).

-- ================================================================ cab_requests
-- Employees submit cab requests; the pooling engine matches them into trips.
create table public.cab_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  -- requested travel details
  pickup_stop_id uuid references public.stops(id) on delete set null,
  pickup_latitude numeric(9,6),
  pickup_longitude numeric(9,6),
  pickup_address text,
  destination_stop_id uuid references public.stops(id) on delete set null,
  destination_latitude numeric(9,6),
  destination_longitude numeric(9,6),
  destination_address text,
  -- travel time window
  requested_departure_at timestamptz not null,
  latest_arrival_at timestamptz,
  -- preferences
  passenger_count int not null default 1 check (passenger_count >= 1 and passenger_count <= 10),
  shared_ride_preference text not null default 'any'
    check (shared_ride_preference in ('any', 'prefer_shared', 'prefer_private', 'private_only')),
  max_detour_minutes int default 20,
  -- lifecycle
  status text not null default 'pending'
    check (status in ('pending','matched','confirmed','in_progress','completed','cancelled','no_match')),
  -- allocated trip (set when matched)
  allocated_trip_id uuid references public.trips(id) on delete set null,
  allocated_at timestamptz,
  -- admin notes
  admin_notes text,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.cab_requests is 'Employee cab ride requests. The pooling engine matches these into trips.';

create index cab_requests_company_idx on public.cab_requests (company_id);
create index cab_requests_employee_idx on public.cab_requests (employee_id);
create index cab_requests_status_idx on public.cab_requests (company_id, status);
create index cab_requests_departure_idx on public.cab_requests (company_id, requested_departure_at);

create trigger cab_requests_set_updated_at before update on public.cab_requests
  for each row execute function public.set_updated_at();

alter table public.cab_requests enable row level security;

-- Employees can view and create their own requests.
create policy cab_requests_employee_select on public.cab_requests
  for select to authenticated
  using (
    company_id in (select public.active_member_company_ids())
    and employee_id in (
      select e.id from public.employees e
      where e.user_id = auth.uid() and e.company_id = cab_requests.company_id
    )
  );

create policy cab_requests_employee_insert on public.cab_requests
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and employee_id in (
      select e.id from public.employees e
      where e.user_id = auth.uid() and e.company_id = cab_requests.company_id
    )
  );

create policy cab_requests_employee_update on public.cab_requests
  for update to authenticated
  using (
    employee_id in (
      select e.id from public.employees e where e.user_id = auth.uid()
    )
    and status in ('pending')   -- employees can only cancel pending requests
  )
  with check (
    employee_id in (
      select e.id from public.employees e where e.user_id = auth.uid()
    )
  );

-- Admins with 'trips' manage permission can see and manage all requests for their company.
create policy cab_requests_admin_select on public.cab_requests
  for select to authenticated
  using (
    company_id in (select public.active_member_company_ids())
    and public.has_company_permission(company_id, 'trips', 'manage')
  );

create policy cab_requests_admin_update on public.cab_requests
  for update to authenticated
  using (public.has_company_permission(company_id, 'trips', 'manage'))
  with check (public.has_company_permission(company_id, 'trips', 'manage'));

-- ================================================================ pooling_proposals
-- The pooling engine creates proposals; employees accept or reject them.
create table public.pooling_proposals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  -- requests included in this proposal
  request_ids uuid[] not null,
  -- calculated pooling metrics
  total_passengers int not null,
  estimated_detour_minutes int,
  estimated_arrival_at timestamptz,
  -- status
  status text not null default 'pending'
    check (status in ('pending','accepted','partial','rejected','expired','superseded')),
  expires_at timestamptz,
  created_by_system boolean not null default true,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.pooling_proposals is 'Pooling proposal generated by the matching engine. Employees accept or reject via their request.';

create index pooling_proposals_company_idx on public.pooling_proposals (company_id);
create index pooling_proposals_trip_idx on public.pooling_proposals (trip_id);
create index pooling_proposals_status_idx on public.pooling_proposals (company_id, status);

create trigger pooling_proposals_set_updated_at before update on public.pooling_proposals
  for each row execute function public.set_updated_at();

alter table public.pooling_proposals enable row level security;

create policy pooling_proposals_select on public.pooling_proposals
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy pooling_proposals_update on public.pooling_proposals
  for update to authenticated
  using (public.has_company_permission(company_id, 'trips', 'manage'))
  with check (public.has_company_permission(company_id, 'trips', 'manage'));

-- ================================================================ audit log triggers
-- The audit_log table was created in 0002c. Here we add triggers for business tables.

-- generic audit trigger function
create or replace function public.audit_log_trigger()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_action text;
  v_entity_id uuid;
  v_company_id uuid;
  v_details jsonb;
begin
  v_action := lower(tg_op);  -- 'insert', 'update', 'delete'

  if tg_op = 'DELETE' then
    v_entity_id := old.id;
    v_company_id := old.company_id;
    v_details := to_jsonb(old);
  else
    v_entity_id := new.id;
    v_company_id := new.company_id;
    if tg_op = 'UPDATE' then
      v_details := jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new));
    else
      v_details := to_jsonb(new);
    end if;
  end if;

  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (auth.uid(), v_company_id, tg_table_name || '.' || v_action, tg_table_name, v_entity_id, v_details);

  if tg_op = 'DELETE' then return old; else return new; end if;
end $$;

-- Apply audit triggers to tables that require audit trails per PRD section 17.
-- Keeping it targeted: invitations, membership changes and trip corrections already audited
-- by RPCs. Here we add triggers for the remaining sensitive tables.
create trigger vehicles_audit after insert or update or delete on public.vehicles
  for each row execute function public.audit_log_trigger();

create trigger drivers_audit after insert or update or delete on public.drivers
  for each row execute function public.audit_log_trigger();

create trigger trips_audit after insert or update or delete on public.trips
  for each row execute function public.audit_log_trigger();

create trigger trip_assignments_audit after insert or update or delete on public.trip_assignments
  for each row execute function public.audit_log_trigger();

create trigger trip_events_audit after insert on public.trip_events
  for each row execute function public.audit_log_trigger();

-- ================================================================ dev GPS retention purge (Free plan)
-- Detailed GPS points are purged after 7 days in dev to stay within Free plan storage.
-- Production retention is an open decision (ADR-004).
-- This requires pg_cron; on the hosted project it is enabled in the dashboard.
-- select cron.schedule('purge-dev-gps', '0 3 * * *',
--   $$delete from public.gps_points where captured_at < now() - interval '7 days'$$);
-- Uncomment and run in SQL Editor after enabling pg_cron extension.
