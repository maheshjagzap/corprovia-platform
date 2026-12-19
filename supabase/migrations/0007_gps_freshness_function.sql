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
