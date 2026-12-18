import type { GpsFreshnessState, Stop } from '@/lib/types'
import type {
  FreshnessThresholds,
  GpsHistoryRow,
  LiveTripEventRow,
  StationaryStopEvent,
} from './types'

const EARTH_RADIUS_M = 6_371_000

/** Great-circle distance between two coordinates in meters. */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Computes GPS freshness state consistently with SQL `get_vehicle_freshness` / `fleet_freshness` (0007).
 * Never labels backfilled/buffered coordinates or missing coordinates as live.
 */
export function computeFreshnessState(
  capturedAt: string | null,
  isBackfilled: boolean,
  hasCoords: boolean,
  thresholds: FreshnessThresholds,
  nowMs = Date.now(),
): { freshness: GpsFreshnessState; ageSeconds: number | null } {
  if (!hasCoords || !capturedAt) {
    return { freshness: 'unavailable', ageSeconds: null }
  }
  const capturedMs = Date.parse(capturedAt)
  if (Number.isNaN(capturedMs)) {
    return { freshness: 'unavailable', ageSeconds: null }
  }
  const ageSeconds = Math.max(0, Math.round((nowMs - capturedMs) / 1000))
  if (isBackfilled) {
    return { freshness: 'stale', ageSeconds }
  }
  if (ageSeconds <= thresholds.liveToleranceSeconds) {
    return { freshness: 'live', ageSeconds }
  }
  if (ageSeconds <= thresholds.liveToleranceSeconds + thresholds.delayedGraceSeconds) {
    return { freshness: 'delayed_update', ageSeconds }
  }
  return { freshness: 'stale', ageSeconds }
}

/**
 * Formats a duration in seconds as human-readable e.g. "2m 15s" or "1h 04m".
 */
export function formatDurationSeconds(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  const mins = Math.floor(s / 60)
  const remS = s % 60
  if (mins < 60) return remS > 0 ? `${mins}m ${remS}s` : `${mins}m`
  const hrs = Math.floor(mins / 60)
  const remM = mins % 60
  return `${hrs}h ${String(remM).padStart(2, '0')}m`
}

/**
 * Pairs explicit `stop_arrival`/`stop_departure` trip events AND detects confirmed
 * stationary intervals from `gps_points` using the company's configured
 * `stopDwellSeconds`, `stopGeofenceRadiusMeters`, and GPS accuracy.
 *
 * Normal short traffic pauses (< `stopDwellSeconds`) and low-accuracy GPS noise
 * (`accuracy_meters > max(100, stopGeofenceRadiusMeters)`) are rejected.
 */
export function detectStationaryStopEvents(
  pointsDescOrAsc: Pick<
    GpsHistoryRow,
    'id' | 'latitude' | 'longitude' | 'accuracy_meters' | 'speed_kmh' | 'captured_at'
  >[],
  routeStops: Stop[],
  explicitEvents: LiveTripEventRow[],
  thresholds: FreshnessThresholds,
  nowMs = Date.now(),
): { events: StationaryStopEvent[]; isCurrentlyStopped: boolean; currentStopLabel: string | null } {
  const stopMap = new Map(routeStops.map(s => [s.id, s]))
  const confirmed: StationaryStopEvent[] = []

  // 1. Pair explicit stop_arrival / stop_departure events from trip_events
  const sortedExplicit = [...explicitEvents]
    .filter(e => e.event_type === 'stop_arrival' || e.event_type === 'stop_departure')
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at))

  let openArrival: LiveTripEventRow | null = null
  for (const ev of sortedExplicit) {
    if (ev.event_type === 'stop_arrival') {
      if (openArrival) {
        const planned = openArrival.stop_id ? stopMap.get(openArrival.stop_id) : undefined
        const lat = openArrival.latitude ?? (planned?.latitude != null ? Number(planned.latitude) : null)
        const lng = openArrival.longitude ?? (planned?.longitude != null ? Number(planned.longitude) : null)
        if (lat != null && lng != null) {
          const dur = Math.max(0, Math.round((Date.parse(ev.occurred_at) - Date.parse(openArrival.occurred_at)) / 1000))
          confirmed.push({
            id: `ev-${openArrival.id}`,
            classification: planned ? 'planned_stop' : 'detected_stop',
            label: planned ? `${planned.sequence_order}. ${planned.name}` : 'Recorded Stop',
            latitude: lat,
            longitude: lng,
            arrivalAt: openArrival.occurred_at,
            departureAt: ev.occurred_at,
            durationSeconds: dur,
            isOngoing: false,
            source: 'trip_event',
            plannedStop: planned ?? null,
          })
        }
      }
      openArrival = ev
    } else if (ev.event_type === 'stop_departure' && openArrival) {
      const planned = (openArrival.stop_id ? stopMap.get(openArrival.stop_id) : undefined) ??
        (ev.stop_id ? stopMap.get(ev.stop_id) : undefined)
      const lat = openArrival.latitude ?? ev.latitude ?? (planned?.latitude != null ? Number(planned.latitude) : null)
      const lng = openArrival.longitude ?? ev.longitude ?? (planned?.longitude != null ? Number(planned.longitude) : null)
      if (lat != null && lng != null) {
        const dur = Math.max(0, Math.round((Date.parse(ev.occurred_at) - Date.parse(openArrival.occurred_at)) / 1000))
        confirmed.push({
          id: `ev-${openArrival.id}`,
          classification: planned ? 'planned_stop' : 'detected_stop',
          label: planned ? `${planned.sequence_order}. ${planned.name}` : 'Recorded Stop',
          latitude: lat,
          longitude: lng,
          arrivalAt: openArrival.occurred_at,
          departureAt: ev.occurred_at,
          durationSeconds: dur,
          isOngoing: false,
          source: 'trip_event',
          plannedStop: planned ?? null,
        })
      }
      openArrival = null
    }
  }

  if (openArrival) {
    const planned = openArrival.stop_id ? stopMap.get(openArrival.stop_id) : undefined
    const lat = openArrival.latitude ?? (planned?.latitude != null ? Number(planned.latitude) : null)
    const lng = openArrival.longitude ?? (planned?.longitude != null ? Number(planned.longitude) : null)
    if (lat != null && lng != null) {
      const dur = Math.max(0, Math.round((nowMs - Date.parse(openArrival.occurred_at)) / 1000))
      if (dur >= thresholds.stopDwellSeconds || openArrival.event_source === 'geofence' || openArrival.event_source === 'driver') {
        confirmed.push({
          id: `ev-${openArrival.id}`,
          classification: planned ? 'planned_stop' : 'detected_stop',
          label: planned ? `${planned.sequence_order}. ${planned.name}` : 'Recorded Stop',
          latitude: lat,
          longitude: lng,
          arrivalAt: openArrival.occurred_at,
          departureAt: null,
          durationSeconds: dur,
          isOngoing: true,
          source: 'trip_event',
          plannedStop: planned ?? null,
        })
      }
    }
  }

  // 2. Detect confirmed stationary clusters from GPS history
  const maxAllowedAccuracy = Math.max(100, thresholds.stopGeofenceRadiusMeters)
  const clusterRadiusM = Math.max(30, Math.min(80, thresholds.stopGeofenceRadiusMeters * 0.5))

  const cleanAsc = [...pointsDescOrAsc]
    .filter(p => p.accuracy_meters == null || p.accuracy_meters <= maxAllowedAccuracy)
    .sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at))

  let cluster: typeof cleanAsc = []

  const flushCluster = (isTail: boolean) => {
    if (cluster.length < 2) {
      cluster = []
      return
    }
    const first = cluster[0]
    const last = cluster[cluster.length - 1]
    const arrivalMs = Date.parse(first.captured_at)
    const endMs = Date.parse(last.captured_at)
    const dur = Math.max(0, Math.round((endMs - arrivalMs) / 1000))

    if (dur < thresholds.stopDwellSeconds) {
      cluster = []
      return
    }

    const avgLat = cluster.reduce((s, p) => s + p.latitude, 0) / cluster.length
    const avgLng = cluster.reduce((s, p) => s + p.longitude, 0) / cluster.length

    // Check if cluster overlaps an existing explicit stop event in time
    const overlapsExplicit = confirmed.some(ev => {
      const evStart = Date.parse(ev.arrivalAt)
      const evEnd = ev.departureAt ? Date.parse(ev.departureAt) : nowMs
      return arrivalMs <= evEnd + 30_000 && endMs >= evStart - 30_000
    })
    if (overlapsExplicit) {
      cluster = []
      return
    }

    // Match against planned route stops within configured stop_geofence_radius_meters
    let matchedStop: Stop | null = null
    let bestDist = Infinity
    for (const s of routeStops) {
      if (s.latitude == null || s.longitude == null) continue
      const d = haversineMeters(avgLat, avgLng, Number(s.latitude), Number(s.longitude))
      if (d <= thresholds.stopGeofenceRadiusMeters && d < bestDist) {
        bestDist = d
        matchedStop = s
      }
    }

    const isOngoing =
      isTail &&
      nowMs - endMs <= (thresholds.liveToleranceSeconds + thresholds.delayedGraceSeconds) * 1000

    confirmed.push({
      id: `gps-${first.id}`,
      classification: matchedStop ? 'planned_stop' : 'detected_stop',
      label: matchedStop ? `${matchedStop.sequence_order}. ${matchedStop.name}` : 'Stationary Stop',
      latitude: avgLat,
      longitude: avgLng,
      arrivalAt: first.captured_at,
      departureAt: isOngoing ? null : last.captured_at,
      durationSeconds: isOngoing ? Math.max(dur, Math.round((nowMs - arrivalMs) / 1000)) : dur,
      isOngoing,
      source: 'gps_telemetry',
      plannedStop: matchedStop,
    })
    cluster = []
  }

  for (let i = 0; i < cleanAsc.length; i++) {
    const pt = cleanAsc[i]
    const isLowSpeed = pt.speed_kmh == null || pt.speed_kmh <= 3

    if (!isLowSpeed) {
      flushCluster(false)
      continue
    }

    if (cluster.length === 0) {
      cluster.push(pt)
      continue
    }

    const anchor = cluster[0]
    const dist = haversineMeters(anchor.latitude, anchor.longitude, pt.latitude, pt.longitude)
    const allowedRadius = Math.max(clusterRadiusM, Math.min(pt.accuracy_meters ?? 0, 50))
    if (dist <= allowedRadius) {
      cluster.push(pt)
    } else {
      flushCluster(false)
      cluster.push(pt)
    }
  }
  flushCluster(true)

  confirmed.sort((a, b) => Date.parse(b.arrivalAt) - Date.parse(a.arrivalAt))
  const ongoing = confirmed.find(c => c.isOngoing) ?? null

  return {
    events: confirmed,
    isCurrentlyStopped: Boolean(ongoing),
    currentStopLabel: ongoing?.label ?? null,
  }
}
