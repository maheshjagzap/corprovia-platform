import type { Route, Stop } from '@/lib/types'
import type { StationaryStopEvent } from '@/features/live-tracking/types'

export interface RouteTripSummary {
  id: string
  status: string
  shift_name: string | null
  trip_type: string
  is_delayed: boolean
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  actual_departure_at: string | null
  actual_arrival_at: string | null
  vehicle_id: string | null
  vehicle_registration: string | null
  vehicle_fleet_number: string | null
  vehicle_type: string | null
  driver_name: string | null
}

export interface RouteAssignedVehicle {
  vehicle_id: string
  registration: string
  fleet_number: string | null
  vehicle_type: string
  driver_name: string | null
  trip_id: string
  trip_status: string
}

export interface RouteWithDetails extends Route {
  stops: Stop[]
  trips: RouteTripSummary[]
  assignedVehicles: RouteAssignedVehicle[]
  historicalTripCount: number
  scheduledTripCount: number
}

export interface RoutePerformanceMetrics {
  completedCount: number
  tripsWithDepartureData: number
  onTimeDepartures: number
  avgDepartureVarianceMin: number | null
  tripsWithArrivalData: number
  avgArrivalVarianceMin: number | null
}

export interface RouteGeofenceConfig {
  stopGeofenceRadiusMeters: number
  stopDwellSeconds: number
  routeCorridorMeters: number
  gpsLiveToleranceSeconds: number
  gpsDelayedGraceSeconds: number
  gpsStaleThresholdSeconds: number
}

export const DEFAULT_ROUTE_GEOFENCE_CONFIG: RouteGeofenceConfig = {
  stopGeofenceRadiusMeters: 150,
  stopDwellSeconds: 60,
  routeCorridorMeters: 250,
  gpsLiveToleranceSeconds: 90,
  gpsDelayedGraceSeconds: 120,
  gpsStaleThresholdSeconds: 300,
}

export function computeRoutePerformance(
  trips: RouteTripSummary[],
  departureGraceMinutes = 10,
): RoutePerformanceMetrics {
  const completedCount = trips.filter(t => t.status === 'completed' || t.status === 'arrived').length

  const depVariances: number[] = []
  let onTimeDepartures = 0
  for (const t of trips) {
    if (t.scheduled_departure_at && t.actual_departure_at) {
      const diffMin = Math.round(
        (Date.parse(t.actual_departure_at) - Date.parse(t.scheduled_departure_at)) / 60_000,
      )
      depVariances.push(diffMin)
      if (diffMin <= departureGraceMinutes) onTimeDepartures++
    }
  }

  const arrVariances: number[] = []
  for (const t of trips) {
    if (t.scheduled_arrival_at && t.actual_arrival_at) {
      const diffMin = Math.round(
        (Date.parse(t.actual_arrival_at) - Date.parse(t.scheduled_arrival_at)) / 60_000,
      )
      arrVariances.push(diffMin)
    }
  }

  const avg = (nums: number[]) =>
    nums.length > 0 ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null

  return {
    completedCount,
    tripsWithDepartureData: depVariances.length,
    onTimeDepartures,
    avgDepartureVarianceMin: avg(depVariances),
    tripsWithArrivalData: arrVariances.length,
    avgArrivalVarianceMin: avg(arrVariances),
  }
}

export interface RouteDetectedStop extends StationaryStopEvent {
  vehicleRegistration: string | null
  tripId: string | null
}
