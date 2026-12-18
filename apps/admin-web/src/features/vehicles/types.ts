import type { FleetFreshness, GpsFreshnessState, GpsSession, Stop, Vehicle } from '@/lib/types'
import type { GpsHistoryRow, LiveTripEventRow, StationaryStopEvent } from '@/features/live-tracking/types'

export type VehicleAvailability =
  | 'on_trip'
  | 'assigned_upcoming'
  | 'available'
  | 'maintenance'
  | 'inactive'

export interface ActiveVehicleAssignment {
  assignment_id: string
  trip_id: string
  trip_status: string
  shift_name: string | null
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  route_id: string | null
  route_name: string | null
  route_code: string | null
  driver_id: string
  driver_name: string
  driver_phone: string | null
}

export interface VehicleListRow extends Vehicle {
  availability: VehicleAvailability
  currentAssignment: ActiveVehicleAssignment | null
  upcomingAssignmentsCount: number
  freshnessState: GpsFreshnessState
  lastCapturedAt: string | null
  lastSpeedKmh: number | null
}

export interface VehicleAssignmentDetail {
  id: string
  status: string
  assigned_at: string
  during: unknown
  trip_id: string
  trip_status: string
  trip_type: string
  shift_name: string | null
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  actual_departure_at: string | null
  actual_arrival_at: string | null
  is_delayed: boolean
  route_id: string | null
  route_name: string | null
  route_code: string | null
  driver_id: string
  driver_name: string
  driver_phone: string | null
}

export interface VehicleDetailBundle {
  currentAssignment: VehicleAssignmentDetail | null
  upcomingAssignments: VehicleAssignmentDetail[]
  assignmentHistory: VehicleAssignmentDetail[]
  driverHistory: {
    driver_id: string
    driver_name: string
    driver_phone: string | null
    trip_count: number
    last_assigned_at: string
  }[]
  gpsSessions: GpsSession[]
  gpsPoints: GpsHistoryRow[]
  stopHistory: StationaryStopEvent[]
  tripEvents: LiveTripEventRow[]
  routeStops: Stop[]
  freshness: FleetFreshness | null
}

export const AVAILABILITY_META: Record<
  VehicleAvailability,
  { label: string; badgeClass: string }
> = {
  on_trip: { label: 'On Trip', badgeClass: 'badge-active' },
  assigned_upcoming: { label: 'Assigned', badgeClass: 'badge-info' },
  available: { label: 'Available', badgeClass: 'badge-active' },
  maintenance: { label: 'Maintenance', badgeClass: 'badge-warning' },
  inactive: { label: 'Inactive', badgeClass: 'badge-inactive' },
}
