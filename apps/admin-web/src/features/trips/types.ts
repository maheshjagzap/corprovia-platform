import type { Alert, Driver, Employee, Route, Stop, Trip, Vehicle } from '@/lib/types'

export interface TripEventItem {
  id: string
  event_type: string
  event_source: string
  occurred_at: string
  notes: string | null
  previous_value: any
  correction_reason: string | null
  actor: string | null
  stop_id: string | null
}

export interface TripEmployeeItem {
  id: string
  employee_id: string
  status: string
  pickup_stop_id: string | null
  dropoff_stop_id: string | null
  employees: { name: string; employee_ref: string | null; phone: string | null } | null
}

export interface TripBoardRow extends Trip {
  routes: { id: string; name: string; code: string | null; version: number } | null
  trip_assignments: {
    id: string
    vehicle_id: string
    driver_id: string
    during: unknown
    status: string
    vehicles: {
      id: string
      registration: string
      fleet_number: string | null
      vehicle_type: string
      capacity: number | null
    } | null
    drivers: {
      id: string
      name: string
      phone: string | null
    } | null
  } | null
  trip_events: { event_type: string; occurred_at: string; event_source: string }[]
  trip_employees: { id: string; status: string }[]
}

export interface TripGpsPointItem {
  id: string
  latitude: number
  longitude: number
  speed_kmh: number | null
  accuracy_meters: number | null
  captured_at: string
  is_backfilled: boolean
}

export interface ActiveAssignmentSlot {
  trip_id: string
  vehicle_id: string
  driver_id: string
  during: string
  trip_route_name?: string | null
}

export interface TripThresholds {
  departureOverdueGraceMinutes: number
  arrivalOverdueThresholdMinutes: number
}

export const TRIP_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  assigned: 'Assigned',
  awaiting_departure: 'Acknowledged',
  in_progress: 'In Progress',
  arrived: 'Arrived',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export const TRIP_STATUS_BADGE: Record<string, string> = {
  draft: 'badge-inactive',
  scheduled: 'badge-info',
  assigned: 'badge-info',
  awaiting_departure: 'badge-warning',
  in_progress: 'badge-active',
  arrived: 'badge-active',
  completed: 'badge-active',
  cancelled: 'badge-inactive',
}

export function parsePgRange(during: unknown): { startMs: number; endMs: number } | null {
  if (typeof during !== 'string') return null
  const match = during.match(/[\[\(](.+),(.+)[\]\)]/)
  if (!match) return null
  const startMs = Date.parse(match[1].replace(/"/g, '').trim())
  const endMs = Date.parse(match[2].replace(/"/g, '').trim())
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null
  return { startMs, endMs }
}

export function rangesOverlap(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && endA > startB
}

export function computeTripDelayBadge(
  trip: TripBoardRow,
  thresholds: TripThresholds,
  nowMs = Date.now(),
): { label: string; badgeClass: string; isDelayedOrOverdue: boolean } {
  if (trip.status === 'cancelled') {
    return { label: 'Cancelled', badgeClass: 'badge-inactive', isDelayedOrOverdue: false }
  }

  const depEv = trip.trip_events.find(e => e.event_type === 'departure')
  const arrEv = trip.trip_events.find(e => e.event_type === 'arrival')
  const schedDepMs = trip.scheduled_departure_at ? Date.parse(trip.scheduled_departure_at) : null
  const schedArrMs = trip.scheduled_arrival_at ? Date.parse(trip.scheduled_arrival_at) : null
  const actDepMs = depEv ? Date.parse(depEv.occurred_at) : null
  const actArrMs = arrEv ? Date.parse(arrEv.occurred_at) : null

  if (actArrMs != null && schedArrMs != null) {
    const diffMin = Math.round((actArrMs - schedArrMs) / 60_000)
    if (diffMin > thresholds.arrivalOverdueThresholdMinutes) {
      return { label: `Arr. +${diffMin}m late`, badgeClass: 'badge-danger', isDelayedOrOverdue: true }
    }
    if (diffMin > 0) {
      return { label: `Arr. +${diffMin}m`, badgeClass: 'badge-warning', isDelayedOrOverdue: true }
    }
    return { label: 'On time', badgeClass: 'badge-active', isDelayedOrOverdue: false }
  }

  if (
    trip.status === 'in_progress' &&
    schedArrMs != null &&
    nowMs > schedArrMs + thresholds.arrivalOverdueThresholdMinutes * 60_000
  ) {
    const overMin = Math.round((nowMs - schedArrMs) / 60_000)
    return { label: `Arr. overdue +${overMin}m`, badgeClass: 'badge-danger', isDelayedOrOverdue: true }
  }

  if (actDepMs != null && schedDepMs != null) {
    const diffMin = Math.round((actDepMs - schedDepMs) / 60_000)
    if (diffMin > thresholds.departureOverdueGraceMinutes) {
      return { label: `Dep. +${diffMin}m late`, badgeClass: 'badge-warning', isDelayedOrOverdue: true }
    }
    if (diffMin > 0) {
      return { label: `Dep. +${diffMin}m`, badgeClass: 'badge-info', isDelayedOrOverdue: false }
    }
    return { label: 'On schedule', badgeClass: 'badge-active', isDelayedOrOverdue: false }
  }

  if (
    !actDepMs &&
    schedDepMs != null &&
    ['draft', 'scheduled', 'assigned', 'awaiting_departure'].includes(trip.status) &&
    nowMs > schedDepMs + thresholds.departureOverdueGraceMinutes * 60_000
  ) {
    const overMin = Math.round((nowMs - schedDepMs) / 60_000)
    return { label: `Dep. overdue +${overMin}m`, badgeClass: 'badge-danger', isDelayedOrOverdue: true }
  }

  if (trip.is_delayed) {
    return { label: 'Delayed', badgeClass: 'badge-warning', isDelayedOrOverdue: true }
  }

  return { label: 'On schedule', badgeClass: 'badge-inactive', isDelayedOrOverdue: false }
}

export type { Alert, Driver, Employee, Route, Stop, Vehicle }
