import type { Database } from './supabase'

// Table row types
export type Company               = Database['public']['Tables']['companies']['Row']
export type CompanySettings       = Database['public']['Tables']['company_settings']['Row']
export type Role                  = Database['public']['Tables']['roles']['Row']
export type PermissionArea        = Database['public']['Tables']['permission_areas']['Row']
export type RolePermission        = Database['public']['Tables']['role_permissions']['Row']
export type CompanyMember         = Database['public']['Tables']['company_members']['Row']
export type Invitation            = Database['public']['Tables']['invitations']['Row']
export type NotificationPreference = Database['public']['Tables']['notification_preferences']['Row']
export type Vehicle               = Database['public']['Tables']['vehicles']['Row']
export type Driver                = Database['public']['Tables']['drivers']['Row']
export type Route                 = Database['public']['Tables']['routes']['Row']
export type Stop                  = Database['public']['Tables']['stops']['Row']
export type Employee              = Database['public']['Tables']['employees']['Row']
export type Trip                  = Database['public']['Tables']['trips']['Row']
export type TripAssignment        = Database['public']['Tables']['trip_assignments']['Row']
export type TripEvent             = Database['public']['Tables']['trip_events']['Row']
export type TripEmployee          = Database['public']['Tables']['trip_employees']['Row']
export type GpsSession            = Database['public']['Tables']['gps_sessions']['Row']
export type VehiclePosition       = Database['public']['Tables']['vehicle_positions']['Row']
export type GpsPoint              = Database['public']['Tables']['gps_points']['Row']
export type Alert                 = Database['public']['Tables']['alerts']['Row']
export type CabRequest            = Database['public']['Tables']['cab_requests']['Row']
export type PoolingProposal       = Database['public']['Tables']['pooling_proposals']['Row']

// Views
export type FleetFreshness        = Database['public']['Views']['fleet_freshness']['Row']
export type InvitationWithStatus  = Database['public']['Views']['invitations_with_status']['Row']

// Insert types
export type InsertVehicle  = Database['public']['Tables']['vehicles']['Insert']
export type InsertDriver   = Database['public']['Tables']['drivers']['Insert']
export type InsertRoute    = Database['public']['Tables']['routes']['Insert']
export type InsertStop     = Database['public']['Tables']['stops']['Insert']
export type InsertEmployee = Database['public']['Tables']['employees']['Insert']
export type InsertTrip     = Database['public']['Tables']['trips']['Insert']

// Update types
export type UpdateVehicle  = Database['public']['Tables']['vehicles']['Update']
export type UpdateDriver   = Database['public']['Tables']['drivers']['Update']
export type UpdateTrip     = Database['public']['Tables']['trips']['Update']

// Enums
export type GpsFreshnessState = Database['public']['Enums']['gps_freshness_state']

// App-level types
export type MemberWithRole = CompanyMember & {
  roles: Pick<Role, 'key' | 'name'>
}

export type VehicleWithPosition = Vehicle & {
  vehicle_positions?: VehiclePosition | null
}

export type TripWithAssignment = Trip & {
  trip_assignments?: (TripAssignment & {
    vehicles?: Pick<Vehicle, 'registration' | 'fleet_number' | 'vehicle_type'>
    drivers?: Pick<Driver, 'name' | 'phone'>
  }) | null
  routes?: Pick<Route, 'name' | 'code'> | null
}
