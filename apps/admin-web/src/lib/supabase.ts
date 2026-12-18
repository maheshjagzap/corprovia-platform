import { createClient } from '@supabase/supabase-js'
import type { Database } from '@corprovia/shared/types/database'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string
const demoMode = import.meta.env.VITE_DEMO_MODE === 'true'

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment')
}

const companyId = '00000000-0000-4000-8000-000000000002'
const memberId = '00000000-0000-4000-8000-000000000001'
const now = new Date()
const iso = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 60 * 60 * 1000).toISOString()

const demoCompanies = [{
  id: companyId,
  name: 'Demo Transport Company',
  timezone: 'Asia/Kolkata',
  status: 'active',
  created_at: iso(24 * 30),
  updated_at: iso(1),
}]

const demoSettings = [{
  company_id: companyId,
  gps_live_tolerance_seconds: 90,
  gps_delayed_grace_seconds: 120,
  gps_stale_threshold_seconds: 300,
  departure_overdue_grace_minutes: 10,
  arrival_overdue_threshold_minutes: 15,
  route_corridor_meters: 250,
  stop_geofence_radius_meters: 150,
  stop_dwell_seconds: 60,
  created_at: iso(24 * 30),
  updated_at: iso(1),
}]

const demoVehicles = [
  { id: '10000000-0000-4000-8000-000000000001', company_id: companyId, registration: 'MH 12 AB 1234', fleet_number: 'BUS-101', vehicle_type: 'bus', make: 'Tata', model: 'Starbus', colour: 'White', capacity: 40, status: 'active', notes: null, created_at: iso(720), updated_at: iso(2) },
  { id: '10000000-0000-4000-8000-000000000002', company_id: companyId, registration: 'MH 12 CD 5678', fleet_number: 'BUS-204', vehicle_type: 'bus', make: 'Ashok Leyland', model: 'JanBus', colour: 'Blue', capacity: 36, status: 'active', notes: null, created_at: iso(600), updated_at: iso(3) },
  { id: '10000000-0000-4000-8000-000000000003', company_id: companyId, registration: 'MH 12 EF 9012', fleet_number: 'CAB-305', vehicle_type: 'cab', make: 'Toyota', model: 'Innova', colour: 'Silver', capacity: 7, status: 'active', notes: null, created_at: iso(480), updated_at: iso(4) },
]

const demoDrivers = [
  { id: '20000000-0000-4000-8000-000000000001', company_id: companyId, name: 'Rajesh Kumar', phone: '+91 98765 43210', email: 'rajesh@example.test', license_number: 'MH-12-2024001', license_expiry: '2028-12-31', status: 'active', notes: null, created_at: iso(600), updated_at: iso(2) },
  { id: '20000000-0000-4000-8000-000000000002', company_id: companyId, name: 'Anita Patil', phone: '+91 98765 43211', email: 'anita@example.test', license_number: 'MH-12-2024002', license_expiry: '2027-10-31', status: 'active', notes: null, created_at: iso(500), updated_at: iso(3) },
  { id: '20000000-0000-4000-8000-000000000003', company_id: companyId, name: 'Vijay Singh', phone: '+91 98765 43212', email: 'vijay@example.test', license_number: 'MH-12-2024003', license_expiry: '2029-04-30', status: 'active', notes: null, created_at: iso(400), updated_at: iso(4) },
]

const demoRoutes = [
  { id: '30000000-0000-4000-8000-000000000001', company_id: companyId, name: 'Route 101 - North', code: 'R101', status: 'active', description: 'North corridor', created_at: iso(500), updated_at: iso(2) },
  { id: '30000000-0000-4000-8000-000000000002', company_id: companyId, name: 'Route 204 - East', code: 'R204', status: 'active', description: 'East corridor', created_at: iso(450), updated_at: iso(3) },
  { id: '30000000-0000-4000-8000-000000000003', company_id: companyId, name: 'Route 305 - West', code: 'R305', status: 'active', description: 'West corridor', created_at: iso(400), updated_at: iso(4) },
]

const demoEmployees = [
  { id: '40000000-0000-4000-8000-000000000001', company_id: companyId, employee_ref: 'EMP-001', name: 'Aarav Sharma', phone: '+91 90000 00001', email: 'aarav@example.test', department: 'Engineering', default_route_id: demoRoutes[0].id, default_stop_id: null, shared_ride_preference: 'prefer_shared', pickup_instructions: 'Main lobby', status: 'active', created_at: iso(400), updated_at: iso(2) },
  { id: '40000000-0000-4000-8000-000000000002', company_id: companyId, employee_ref: 'EMP-002', name: 'Meera Nair', phone: '+91 90000 00002', email: 'meera@example.test', department: 'Finance', default_route_id: demoRoutes[1].id, default_stop_id: null, shared_ride_preference: 'any', pickup_instructions: null, status: 'active', created_at: iso(350), updated_at: iso(3) },
  { id: '40000000-0000-4000-8000-000000000003', company_id: companyId, employee_ref: 'EMP-003', name: 'Kabir Mehta', phone: '+91 90000 00003', email: 'kabir@example.test', department: 'Operations', default_route_id: demoRoutes[2].id, default_stop_id: null, shared_ride_preference: 'prefer_private', pickup_instructions: 'Reception desk', status: 'active', created_at: iso(300), updated_at: iso(4) },
]

const todayAt = (hours: number, minutes: number) => {
  const value = new Date()
  value.setHours(hours, minutes, 0, 0)
  return value.toISOString()
}

const demoTrips = [
  { id: '50000000-0000-4000-8000-000000000001', company_id: companyId, route_id: demoRoutes[0].id, trip_type: 'pickup', shift_name: 'Morning Shift', status: 'in_progress', is_delayed: true, scheduled_departure_at: todayAt(8, 0), scheduled_arrival_at: todayAt(9, 30), actual_departure_at: todayAt(8, 4), actual_arrival_at: null, origin_label: 'Hinjewadi', destination_label: 'Corporate Campus', notes: null, created_at: iso(12), updated_at: iso(1), routes: { name: demoRoutes[0].name } },
  { id: '50000000-0000-4000-8000-000000000002', company_id: companyId, route_id: demoRoutes[1].id, trip_type: 'pickup', shift_name: 'Morning Shift', status: 'completed', is_delayed: false, scheduled_departure_at: todayAt(7, 30), scheduled_arrival_at: todayAt(8, 45), actual_departure_at: todayAt(7, 28), actual_arrival_at: todayAt(8, 43), origin_label: 'Kharadi', destination_label: 'Corporate Campus', notes: null, created_at: iso(14), updated_at: iso(3), routes: { name: demoRoutes[1].name } },
  { id: '50000000-0000-4000-8000-000000000003', company_id: companyId, route_id: demoRoutes[2].id, trip_type: 'drop', shift_name: 'Evening Shift', status: 'awaiting_departure', is_delayed: false, scheduled_departure_at: todayAt(18, 0), scheduled_arrival_at: todayAt(19, 20), actual_departure_at: null, actual_arrival_at: null, origin_label: 'Corporate Campus', destination_label: 'West Pune', notes: null, created_at: iso(10), updated_at: iso(2), routes: { name: demoRoutes[2].name } },
]

const demoPositions = [
  { id: '60000000-0000-4000-8000-000000000001', company_id: companyId, vehicle_id: demoVehicles[0].id, trip_id: demoTrips[0].id, latitude: 18.5913, longitude: 73.7389, speed_kmh: 32, heading_degrees: 82, altitude_m: 560, accuracy_m: 8, captured_at: iso(0.01), received_at: iso(0.01), is_backfilled: false, created_at: iso(0.01) },
  { id: '60000000-0000-4000-8000-000000000002', company_id: companyId, vehicle_id: demoVehicles[1].id, trip_id: demoTrips[1].id, latitude: 18.5523, longitude: 73.9365, speed_kmh: 28, heading_degrees: 176, altitude_m: 590, accuracy_m: 10, captured_at: iso(0.02), received_at: iso(0.02), is_backfilled: false, created_at: iso(0.02) },
]

const demoAlerts = [
  { id: '70000000-0000-4000-8000-000000000001', company_id: companyId, vehicle_id: demoVehicles[0].id, trip_id: demoTrips[0].id, alert_type: 'trip_delayed', severity: 'critical', title: 'Trip delayed', message: 'Route 101 departure is 4 minutes late', status: 'open', dedupe_key: 'demo-trip-delayed', metadata: {}, created_at: iso(0.2), updated_at: iso(0.1) },
  { id: '70000000-0000-4000-8000-000000000002', company_id: companyId, vehicle_id: demoVehicles[2].id, trip_id: demoTrips[2].id, alert_type: 'gps_stale', severity: 'warning', title: 'GPS delayed', message: 'Route 305 position needs attention', status: 'open', dedupe_key: 'demo-gps-delayed', metadata: {}, created_at: iso(0.4), updated_at: iso(0.3) },
]

const demoFleetFreshness = [
  {
    company_id: companyId,
    vehicle_id: demoVehicles[0].id,
    registration: demoVehicles[0].registration,
    fleet_number: demoVehicles[0].fleet_number,
    vehicle_type: demoVehicles[0].vehicle_type,
    vehicle_status: demoVehicles[0].status,
    last_captured_at: demoPositions[0].captured_at,
    last_received_at: demoPositions[0].received_at,
    is_backfilled: false,
    latitude: demoPositions[0].latitude,
    longitude: demoPositions[0].longitude,
    speed_kmh: demoPositions[0].speed_kmh,
    heading_degrees: demoPositions[0].heading_degrees,
    current_trip_id: demoTrips[0].id,
    age_seconds: 36,
    gps_live_tolerance_seconds: 90,
    gps_delayed_grace_seconds: 120,
    gps_stale_threshold_seconds: 300,
    freshness_state: 'live',
  },
  {
    company_id: companyId,
    vehicle_id: demoVehicles[1].id,
    registration: demoVehicles[1].registration,
    fleet_number: demoVehicles[1].fleet_number,
    vehicle_type: demoVehicles[1].vehicle_type,
    vehicle_status: demoVehicles[1].status,
    last_captured_at: demoPositions[1].captured_at,
    last_received_at: demoPositions[1].received_at,
    is_backfilled: false,
    latitude: demoPositions[1].latitude,
    longitude: demoPositions[1].longitude,
    speed_kmh: demoPositions[1].speed_kmh,
    heading_degrees: demoPositions[1].heading_degrees,
    current_trip_id: demoTrips[1].id,
    age_seconds: 72,
    gps_live_tolerance_seconds: 90,
    gps_delayed_grace_seconds: 120,
    gps_stale_threshold_seconds: 300,
    freshness_state: 'live',
  },
]

const demoPermissionAreas = [
  { code: 'live_tracking', name: 'Live tracking' },
  { code: 'vehicles', name: 'Vehicles' },
  { code: 'drivers', name: 'Drivers' },
  { code: 'routes_stops', name: 'Routes and stops' },
  { code: 'trips', name: 'Trips and schedules' },
  { code: 'employees', name: 'Employees' },
  { code: 'reports', name: 'Reports' },
  { code: 'alerts', name: 'Alerts' },
  { code: 'admin_users', name: 'Admin users' },
  { code: 'company_settings', name: 'Company settings' },
]

const demoFetch: typeof fetch = async (input, init) => {
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (!url.pathname.startsWith('/rest/v1/') && !url.pathname.includes('/functions/v1/')) {
    return fetch(input, init)
  }

  if (url.pathname.includes('/functions/v1/admin-members')) {
    return new Response(JSON.stringify({ members: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  if (method !== 'GET') {
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/*' } })
  }

  const table = url.pathname.split('/rest/v1/')[1]?.split('?')[0] ?? ''
  let payload: unknown = []

  if (table === 'companies') payload = demoCompanies
  if (table === 'company_settings') payload = demoSettings
  if (table === 'vehicles') payload = demoVehicles
  if (table === 'drivers') payload = demoDrivers
  if (table === 'routes') payload = demoRoutes
  if (table === 'stops') payload = []
  if (table === 'employees') payload = demoEmployees
  if (table === 'trips') {
    const accept = init?.headers
      ? new Headers(init.headers).get('accept') ?? ''
      : ''
    payload = accept.includes('application/vnd.pgrst.object+json')
      ? { ...demoTrips[0], trip_assignments: { vehicles: { registration: demoVehicles[0].registration, fleet_number: demoVehicles[0].fleet_number }, drivers: { name: demoDrivers[0].name, phone: demoDrivers[0].phone } } }
      : demoTrips
  }
  if (table === 'trip_assignments') payload = [
    { vehicle_id: demoVehicles[0].id, trip_id: demoTrips[0].id, status: 'active', drivers: { name: demoDrivers[0].name, phone: demoDrivers[0].phone }, trips: { status: demoTrips[0].status, scheduled_departure_at: demoTrips[0].scheduled_departure_at, scheduled_arrival_at: demoTrips[0].scheduled_arrival_at, routes: { name: demoRoutes[0].name } } },
  ]
  if (table === 'trip_events') payload = []
  if (table === 'trip_employees') payload = []
  if (table === 'cab_requests') payload = []
  if (table === 'pooling_proposals') payload = []
  if (table === 'vehicle_positions') payload = demoPositions
  if (table === 'fleet_freshness') payload = demoFleetFreshness
  if (table === 'gps_points') payload = []
  if (table === 'alerts') payload = demoAlerts
  if (table === 'notification_preferences') payload = []
  if (table === 'permission_areas') payload = demoPermissionAreas
  if (table === 'roles') payload = [{ id: '90000000-0000-4000-8000-000000000001', key: 'company_owner', name: 'Company Admin', description: 'Demo company administrator' }]
  if (table === 'company_members') payload = []
  if (table === 'invitations_with_status') payload = []

  if (url.searchParams.has('id') && table === 'companies') payload = demoCompanies[0]
  if (url.searchParams.has('company_id') && table === 'company_settings') payload = demoSettings[0]

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/*' },
  })
}

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  global: demoMode ? { fetch: demoFetch } : undefined,
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
  },
})

export type { Database }
