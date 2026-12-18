import type { GpsFreshnessState, Stop } from '@/lib/types'

export interface FleetVehicleRecord {
  vehicle_id: string
  registration: string
  fleet_number: string | null
  vehicle_type: 'bus' | 'cab' | string
  capacity: number | null
  vehicle_status: string
  latitude: number | null
  longitude: number | null
  accuracy_meters: number | null
  speed_kmh: number | null
  heading_degrees: number | null
  captured_at: string | null
  received_at: string | null
  is_backfilled: boolean
  session_id: string | null
  freshness: GpsFreshnessState
  ageSeconds: number | null
  // Assignment / Trip / Driver / Route
  trip_id: string | null
  route_id: string | null
  route_name: string | null
  route_code: string | null
  trip_status: string | null
  is_delayed: boolean
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  actual_departure_at: string | null
  actual_arrival_at: string | null
  driver_id: string | null
  driver_name: string | null
  driver_phone: string | null
  // Activity / Stop state
  is_on_trip: boolean
  is_stopped: boolean
  current_stop_label: string | null
  activity_label: string
}

export interface LiveTripEventRow {
  id: string
  trip_id: string
  stop_id: string | null
  event_type: string
  event_source: string
  occurred_at: string
  latitude: number | null
  longitude: number | null
  notes: string | null
  correction_reason: string | null
}

export interface GpsHistoryRow {
  id: string
  vehicle_id: string
  latitude: number
  longitude: number
  accuracy_meters: number | null
  speed_kmh: number | null
  heading_degrees: number | null
  captured_at: string
  received_at: string
  is_backfilled: boolean
}

export interface StationaryStopEvent {
  id: string
  classification: 'planned_stop' | 'detected_stop'
  label: string
  latitude: number
  longitude: number
  arrivalAt: string
  departureAt: string | null
  durationSeconds: number
  isOngoing: boolean
  source: 'trip_event' | 'gps_telemetry'
  plannedStop?: Stop | null
}

export interface FreshnessThresholds {
  liveToleranceSeconds: number
  delayedGraceSeconds: number
  staleThresholdSeconds: number
  stopGeofenceRadiusMeters: number
  stopDwellSeconds: number
}

export const FRESHNESS_META: Record<
  GpsFreshnessState,
  { label: string; shortLabel: string; color: string; bgClass: string; textClass: string }
> = {
  live: {
    label: 'Live GPS',
    shortLabel: 'Live',
    color: '#16a34a',
    bgClass: 'bg-green-100 text-green-800',
    textClass: 'text-green-700',
  },
  delayed_update: {
    label: 'Delayed update',
    shortLabel: 'Delayed',
    color: '#d97706',
    bgClass: 'bg-amber-100 text-amber-800',
    textClass: 'text-amber-700',
  },
  stale: {
    label: 'Stale (last known)',
    shortLabel: 'Stale',
    color: '#6b7280',
    bgClass: 'bg-gray-100 text-gray-700',
    textClass: 'text-gray-600',
  },
  unavailable: {
    label: 'GPS Unavailable',
    shortLabel: 'Unavailable',
    color: '#dc2626',
    bgClass: 'bg-red-100 text-red-800',
    textClass: 'text-red-700',
  },
}
