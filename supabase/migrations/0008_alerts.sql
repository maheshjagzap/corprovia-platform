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
