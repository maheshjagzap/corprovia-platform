import type { Driver } from '@/lib/types'

export type OnboardingState =
  | 'linked'
  | 'ready_to_link'
  | 'pending'
  | 'expired'
  | 'revoked'
  | 'not_invited'

export interface DriverInvitationMatch {
  id: string
  email: string | null
  mobile: string | null
  status: string
  expires_at: string
  created_at: string
  accepted_at: string | null
  accepted_by: string | null
  role_name: string | null
}

export interface DriverAssignmentItem {
  assignment_id: string
  assignment_status: string
  assigned_at: string
  trip_id: string
  trip_status: string
  trip_type: string
  shift_name: string | null
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  actual_departure_at: string | null
  actual_arrival_at: string | null
  route_name: string | null
  route_code: string | null
  vehicle_id: string
  vehicle_registration: string
  vehicle_fleet_number: string | null
  vehicle_type: string
}

export interface DriverListRow extends Driver {
  onboardingState: OnboardingState
  latestInvitation: DriverInvitationMatch | null
  currentAssignment: DriverAssignmentItem | null
  upcomingCount: number
  licenseWarning: 'expired' | 'expiring_soon' | null
}

export interface DriverRecentEvent {
  id: string
  trip_id: string
  event_type: string
  event_source: string
  occurred_at: string
  notes: string | null
  route_name: string | null
}

export const ONBOARDING_META: Record<
  OnboardingState,
  { label: string; badgeClass: string }
> = {
  linked: { label: 'Account Linked', badgeClass: 'badge-active' },
  ready_to_link: { label: 'Verified · Link Ready', badgeClass: 'badge-info' },
  pending: { label: 'Invite Pending', badgeClass: 'badge-warning' },
  expired: { label: 'Invite Expired', badgeClass: 'badge-inactive' },
  revoked: { label: 'Invite Revoked', badgeClass: 'badge-danger' },
  not_invited: { label: 'Not Invited', badgeClass: 'badge-inactive' },
}

export function normalizeDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/[^0-9]/g, '')
}

export function getLicenseWarning(
  licenseExpiry: string | null | undefined,
  todayStr: string,
  soonStr: string,
): 'expired' | 'expiring_soon' | null {
  if (!licenseExpiry) return null
  if (licenseExpiry < todayStr) return 'expired'
  if (licenseExpiry <= soonStr) return 'expiring_soon'
  return null
}
