import type { Alert, FleetFreshness } from '@/lib/types'

export type AlertCategory =
  | 'departure_overdue'
  | 'arrival_overdue'
  | 'gps_stale'
  | 'gps_unavailable'
  | 'route_deviation'
  | 'unassigned_trip'
  | 'assignment_conflict'
  | 'missing_event'

export const ALERT_CATEGORY_META: Record<
  AlertCategory,
  { label: string; shortLabel: string; description: string }
> = {
  departure_overdue: {
    label: 'Departure Overdue',
    shortLabel: 'Dep. Overdue',
    description: 'Scheduled departure plus grace period elapsed without a departure event.',
  },
  arrival_overdue: {
    label: 'Arrival Overdue',
    shortLabel: 'Arr. Overdue',
    description: 'In-progress trip exceeded scheduled arrival plus overdue threshold.',
  },
  gps_stale: {
    label: 'GPS Stale',
    shortLabel: 'GPS Stale',
    description: 'No live GPS point received within the configured stale threshold.',
  },
  gps_unavailable: {
    label: 'GPS Unavailable',
    shortLabel: 'GPS Unavail.',
    description: 'Tracking expected but no valid location is available.',
  },
  route_deviation: {
    label: 'Route Deviation',
    shortLabel: 'Route Dev.',
    description: 'Vehicle persisted outside the configured route corridor.',
  },
  unassigned_trip: {
    label: 'Unassigned Trip',
    shortLabel: 'Unassigned',
    description: 'Trip is approaching departure without a valid vehicle or driver assignment.',
  },
  assignment_conflict: {
    label: 'Assignment Conflict',
    shortLabel: 'Conflict',
    description: 'Vehicle or driver assignment conflicts with another scheduled trip.',
  },
  missing_event: {
    label: 'Missing Event',
    shortLabel: 'Missing Event',
    description: 'Required departure or arrival event was not recorded on time.',
  },
}

export interface EnrichedAlert extends Alert {
  vehicles?: { id: string; registration: string; fleet_number: string | null; vehicle_type: string } | null
  drivers?: { id: string; name: string; phone: string | null } | null
  trips?: {
    id: string
    status: string
    shift_name: string | null
    scheduled_departure_at: string | null
    scheduled_arrival_at: string | null
    route_id: string | null
    routes: { id: string; name: string; code: string | null } | null
  } | null
}

export interface AlertDetailContext {
  freshness: FleetFreshness | null
  relatedHistory: EnrichedAlert[]
  tripEvents: { event_type: string; occurred_at: string; event_source: string }[]
}
