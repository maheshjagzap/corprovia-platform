import { useEffect, useState, useCallback, useMemo } from 'react'
import {
  Plus, Search, Truck, Edit2, Bus, Car, CheckCircle, AlertTriangle,
  Wifi, X, Calendar, Clock, MapPin, User, RefreshCw, ExternalLink, Wrench,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Driver, FleetFreshness, GpsFreshnessState, GpsSession, InsertVehicle, Stop } from '@/lib/types'
import { formatDateTimeInZone, formatTimeInZone } from '@/lib/time'
import { FRESHNESS_META, type FreshnessThresholds, type GpsHistoryRow, type LiveTripEventRow } from '@/features/live-tracking/types'
import { computeFreshnessState, detectStationaryStopEvents, formatDurationSeconds } from '@/features/live-tracking/stopDetection'
import {
  AVAILABILITY_META,
  type ActiveVehicleAssignment,
  type VehicleAssignmentDetail,
  type VehicleAvailability,
  type VehicleDetailBundle,
  type VehicleListRow,
} from '@/features/vehicles/types'
import PageHeader from '@/components/ui/PageHeader'
import StatCard from '@/components/ui/StatCard'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'

type VehicleForm = {
  registration: string
  fleet_number: string
  vehicle_type: 'bus' | 'cab'
  status: 'active' | 'inactive' | 'maintenance'
  make: string
  model: string
  colour: string
  capacity: string
  notes: string
}

const blankForm: VehicleForm = {
  registration: '',
  fleet_number: '',
  vehicle_type: 'bus',
  status: 'active',
  make: '',
  model: '',
  colour: '',
  capacity: '',
  notes: '',
}

type DetailTab = 'assignments' | 'drivers' | 'gps' | 'stops'

interface UnassignedTripOption {
  id: string
  status: string
  shift_name: string | null
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  routes: { name: string } | null
  trip_employees: { id: string; status: string }[]
}

export default function VehiclesPage() {
  const { profile, hasPermission } = useAuth()
  const navigate = useNavigate()
  const tz = profile?.company.timezone ?? 'UTC'

  const canView = hasPermission('vehicles', 'view')
  const canManage = hasPermission('vehicles', 'manage')
  const canManageTrips = hasPermission('trips', 'manage')
  const canViewTrips = hasPermission('trips', 'view')
  const canViewDrivers = hasPermission('drivers', 'view')
  const canViewTracking = hasPermission('live_tracking', 'view')

  const [vehicles, setVehicles] = useState<VehicleListRow[]>([])
  const [freshnessByVehicle, setFreshnessByVehicle] = useState<Map<string, FleetFreshness>>(new Map())
  const [thresholds, setThresholds] = useState<FreshnessThresholds>({
    liveToleranceSeconds: 90,
    delayedGraceSeconds: 120,
    staleThresholdSeconds: 300,
    stopGeofenceRadiusMeters: 150,
    stopDwellSeconds: 60,
  })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<'' | 'bus' | 'cab'>('')
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'maintenance' | 'inactive'>('')
  const [availabilityFilter, setAvailabilityFilter] = useState<'' | VehicleAvailability>('')

  // Create / Edit Modal
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<VehicleListRow | null>(null)
  const [form, setForm] = useState<VehicleForm>(blankForm)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Vehicle Detail Panel
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleListRow | null>(null)
  const [detailTab, setDetailTab] = useState<DetailTab>('assignments')
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailBundle, setDetailBundle] = useState<VehicleDetailBundle | null>(null)

  // Safe Assign to Trip Modal
  const [assignModalVehicle, setAssignModalVehicle] = useState<VehicleListRow | null>(null)
  const [unassignedTrips, setUnassignedTrips] = useState<UnassignedTripOption[]>([])
  const [activeDrivers, setActiveDrivers] = useState<Driver[]>([])
  const [selectedTripId, setSelectedTripId] = useState('')
  const [selectedDriverId, setSelectedDriverId] = useState('')
  const [assignError, setAssignError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!profile || !canView) return
    setLoading(true)
    setError(null)
    try {
      const companyId = profile.company.id
      const [settingsRes, vehRes, freshRes, assignRes] = await Promise.all([
        supabase
          .from('company_settings')
          .select(
            'gps_live_tolerance_seconds, gps_delayed_grace_seconds, gps_stale_threshold_seconds, stop_geofence_radius_meters, stop_dwell_seconds',
          )
          .eq('company_id', companyId)
          .maybeSingle(),
        supabase.from('vehicles').select('*').eq('company_id', companyId).order('registration'),
        supabase.from('fleet_freshness').select('*').eq('company_id', companyId),
        supabase
          .from('trip_assignments')
          .select(`
            id, vehicle_id, driver_id, trip_id,
            drivers(id, name, phone),
            trips!inner(id, status, shift_name, scheduled_departure_at, scheduled_arrival_at, route_id, routes(name, code))
          `)
          .eq('company_id', companyId)
          .eq('status', 'active'),
      ])

      const firstErr = settingsRes.error || vehRes.error || freshRes.error || assignRes.error
      if (firstErr) throw new Error(firstErr.message)

      const th: FreshnessThresholds = {
        liveToleranceSeconds: settingsRes.data?.gps_live_tolerance_seconds ?? 90,
        delayedGraceSeconds: settingsRes.data?.gps_delayed_grace_seconds ?? 120,
        staleThresholdSeconds: settingsRes.data?.gps_stale_threshold_seconds ?? 300,
        stopGeofenceRadiusMeters: settingsRes.data?.stop_geofence_radius_meters ?? 150,
        stopDwellSeconds: settingsRes.data?.stop_dwell_seconds ?? 60,
      }
      setThresholds(th)

      const freshMap = new Map<string, FleetFreshness>()
      for (const f of (freshRes.data ?? []) as FleetFreshness[]) {
        if (f.vehicle_id) freshMap.set(f.vehicle_id, f)
      }
      setFreshnessByVehicle(freshMap)

      const assignmentsByVehicle = new Map<string, ActiveVehicleAssignment[]>()
      for (const raw of (assignRes.data ?? []) as any[]) {
        const trip = Array.isArray(raw.trips) ? raw.trips[0] : raw.trips
        const drv = Array.isArray(raw.drivers) ? raw.drivers[0] : raw.drivers
        if (!trip || ['completed', 'cancelled'].includes(trip.status)) continue

        const item: ActiveVehicleAssignment = {
          assignment_id: raw.id,
          trip_id: trip.id,
          trip_status: trip.status,
          shift_name: trip.shift_name,
          scheduled_departure_at: trip.scheduled_departure_at,
          scheduled_arrival_at: trip.scheduled_arrival_at,
          route_id: trip.route_id ?? null,
          route_name: trip.routes?.name ?? null,
          route_code: trip.routes?.code ?? null,
          driver_id: raw.driver_id,
          driver_name: drv?.name ?? 'Assigned driver',
          driver_phone: drv?.phone ?? null,
        }
        const list = assignmentsByVehicle.get(raw.vehicle_id) ?? []
        list.push(item)
        assignmentsByVehicle.set(raw.vehicle_id, list)
      }

      const nowMs = Date.now()
      const rows: VehicleListRow[] = (vehRes.data ?? []).map(v => {
        const vehAssignments = (assignmentsByVehicle.get(v.id) ?? []).sort((a, b) => {
          const rank = (s: string) => (s === 'in_progress' ? 0 : s === 'arrived' ? 1 : 2)
          const rDiff = rank(a.trip_status) - rank(b.trip_status)
          if (rDiff !== 0) return rDiff
          return (
            (a.scheduled_departure_at ? Date.parse(a.scheduled_departure_at) : Infinity) -
            (b.scheduled_departure_at ? Date.parse(b.scheduled_departure_at) : Infinity)
          )
        })

        const primaryAssignment = vehAssignments[0] ?? null
        let availability: VehicleAvailability = 'available'
        if (v.status === 'inactive') availability = 'inactive'
        else if (v.status === 'maintenance') availability = 'maintenance'
        else if (primaryAssignment?.trip_status === 'in_progress') availability = 'on_trip'
        else if (primaryAssignment) availability = 'assigned_upcoming'

        const f = freshMap.get(v.id)
        const hasCoords = f?.latitude != null && f?.longitude != null
        const computed = computeFreshnessState(
          f?.last_captured_at ?? null,
          Boolean(f?.is_backfilled),
          hasCoords,
          th,
          nowMs,
        )
        const freshnessState: GpsFreshnessState = hasCoords
          ? (f?.freshness_state ?? computed.freshness)
          : 'unavailable'

        return {
          ...v,
          availability,
          currentAssignment: primaryAssignment,
          upcomingAssignmentsCount: vehAssignments.filter(a => a.trip_status !== 'in_progress').length,
          freshnessState,
          lastCapturedAt: f?.last_captured_at ?? null,
          lastSpeedKmh: f?.speed_kmh ?? null,
        }
      })

      setVehicles(rows)
      setSelectedVehicle(prev => (prev ? rows.find(r => r.id === prev.id) ?? null : null))
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load fleet vehicles')
    } finally {
      setLoading(false)
    }
  }, [profile, canView])

  useEffect(() => {
    if (profile && canView) load()
  }, [profile, canView, load])

  const loadVehicleDetails = useCallback(async (vehicle: VehicleListRow) => {
    if (!profile) return
    setSelectedVehicle(vehicle)
    setDetailLoading(true)
    setDetailBundle(null)

    try {
      const companyId = profile.company.id
      const [assignRes, sessRes, ptsRes] = await Promise.all([
        supabase
          .from('trip_assignments')
          .select(`
            id, status, assigned_at, during,
            drivers(id, name, phone),
            trips!inner(
              id, status, trip_type, shift_name, is_delayed,
              scheduled_departure_at, scheduled_arrival_at, route_id,
              routes(id, name, code),
              trip_events(id, trip_id, stop_id, event_type, event_source, occurred_at, latitude, longitude, notes, correction_reason)
            )
          `)
          .eq('company_id', companyId)
          .eq('vehicle_id', vehicle.id)
          .order('assigned_at', { ascending: false })
          .limit(100),
        supabase
          .from('gps_sessions')
          .select('*')
          .eq('company_id', companyId)
          .eq('vehicle_id', vehicle.id)
          .order('started_at', { ascending: false })
          .limit(20),
        supabase
          .from('gps_points')
          .select('id, vehicle_id, latitude, longitude, accuracy_meters, speed_kmh, heading_degrees, captured_at, received_at, is_backfilled')
          .eq('company_id', companyId)
          .eq('vehicle_id', vehicle.id)
          .order('captured_at', { ascending: false })
          .limit(200),
      ])

      if (assignRes.error || sessRes.error || ptsRes.error) {
        throw new Error((assignRes.error || sessRes.error || ptsRes.error)!.message)
      }

      const allEvents: LiveTripEventRow[] = []
      const routeIds = new Set<string>()
      const mappedAssignments: VehicleAssignmentDetail[] = []
      const driverStats = new Map<
        string,
        { driver_id: string; driver_name: string; driver_phone: string | null; trip_count: number; last_assigned_at: string }
      >()

      for (const raw of (assignRes.data ?? []) as any[]) {
        const trip = Array.isArray(raw.trips) ? raw.trips[0] : raw.trips
        const drv = Array.isArray(raw.drivers) ? raw.drivers[0] : raw.drivers
        if (!trip) continue
        if (trip.route_id) routeIds.add(trip.route_id)
        const events = Array.isArray(trip.trip_events) ? trip.trip_events : []
        for (const ev of events) allEvents.push(ev as LiveTripEventRow)

        const depEv = events.find((e: any) => e.event_type === 'departure')
        const arrEv = events.find((e: any) => e.event_type === 'arrival')

        mappedAssignments.push({
          id: raw.id,
          status: raw.status,
          assigned_at: raw.assigned_at,
          during: raw.during,
          trip_id: trip.id,
          trip_status: trip.status,
          trip_type: trip.trip_type,
          shift_name: trip.shift_name,
          scheduled_departure_at: trip.scheduled_departure_at,
          scheduled_arrival_at: trip.scheduled_arrival_at,
          actual_departure_at: depEv?.occurred_at ?? null,
          actual_arrival_at: arrEv?.occurred_at ?? null,
          is_delayed: Boolean(trip.is_delayed),
          route_id: trip.route_id ?? null,
          route_name: trip.routes?.name ?? null,
          route_code: trip.routes?.code ?? null,
          driver_id: drv?.id ?? '',
          driver_name: drv?.name ?? '—',
          driver_phone: drv?.phone ?? null,
        })

        if (drv?.id && raw.status === 'active') {
          const prev = driverStats.get(drv.id)
          if (!prev) {
            driverStats.set(drv.id, {
              driver_id: drv.id,
              driver_name: drv.name,
              driver_phone: drv.phone ?? null,
              trip_count: 1,
              last_assigned_at: raw.assigned_at,
            })
          } else {
            prev.trip_count += 1
          }
        }
      }

      let routeStops: Stop[] = []
      if (routeIds.size > 0) {
        const { data: stopsData } = await supabase
          .from('stops')
          .select('*')
          .eq('company_id', companyId)
          .in('route_id', Array.from(routeIds))
          .order('sequence_order')
        routeStops = (stopsData ?? []) as Stop[]
      }

      const currentAssignment =
        mappedAssignments.find(a => a.status === 'active' && a.trip_status === 'in_progress') ??
        mappedAssignments.find(a => a.status === 'active' && !['completed', 'cancelled'].includes(a.trip_status)) ??
        null

      const upcomingAssignments = mappedAssignments.filter(
        a =>
          a.status === 'active' &&
          a.id !== currentAssignment?.id &&
          ['draft', 'scheduled', 'assigned', 'awaiting_departure'].includes(a.trip_status),
      )

      const assignmentHistory = mappedAssignments.filter(
        a =>
          a.status !== 'active' ||
          ['arrived', 'completed', 'cancelled'].includes(a.trip_status),
      )

      const gpsPoints = (ptsRes.data ?? []) as GpsHistoryRow[]
      const stopRes = detectStationaryStopEvents(gpsPoints, routeStops, allEvents, thresholds)

      setDetailBundle({
        currentAssignment,
        upcomingAssignments,
        assignmentHistory,
        driverHistory: Array.from(driverStats.values()),
        gpsSessions: (sessRes.data ?? []) as GpsSession[],
        gpsPoints,
        stopHistory: stopRes.events,
        tripEvents: allEvents.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)),
        routeStops,
        freshness: freshnessByVehicle.get(vehicle.id) ?? null,
      })
    } catch (err: any) {
      toast.error(err?.message ?? 'Failed to load vehicle details')
    } finally {
      setDetailLoading(false)
    }
  }, [profile, thresholds, freshnessByVehicle])

  function openCreate() {
    setEditing(null)
    setForm(blankForm)
    setFormError(null)
    setShowModal(true)
  }

  function openEdit(v: VehicleListRow) {
    setEditing(v)
    setForm({
      registration: v.registration,
      fleet_number: v.fleet_number ?? '',
      vehicle_type: v.vehicle_type as 'bus' | 'cab',
      status: v.status as 'active' | 'inactive' | 'maintenance',
      make: v.make ?? '',
      model: v.model ?? '',
      colour: v.colour ?? '',
      capacity: v.capacity?.toString() ?? '',
      notes: v.notes ?? '',
    })
    setFormError(null)
    setShowModal(true)
  }

  async function save() {
    if (!profile) return
    setFormError(null)
    const reg = form.registration.trim().toUpperCase()
    if (!reg) {
      setFormError('Registration number is required.')
      return
    }
    const cap = form.capacity.trim() ? parseInt(form.capacity, 10) : null
    if (cap !== null && (!Number.isFinite(cap) || cap <= 0)) {
      setFormError('Capacity must be a positive integer.')
      return
    }

    // Prevent silently putting a vehicle with an in-progress trip into inactive/maintenance
    if (editing && form.status !== 'active' && editing.availability === 'on_trip') {
      setFormError(
        `Cannot mark vehicle ${editing.registration} as ${form.status} while it is currently on an in-progress trip. Complete or reassign the active trip first.`,
      )
      return
    }
    if (
      editing &&
      form.status !== 'active' &&
      editing.availability === 'assigned_upcoming' &&
      !confirm(
        `This vehicle has ${editing.upcomingAssignmentsCount} upcoming assigned trip(s). Changing status to "${form.status}" will require reassigning those trips. Continue?`,
      )
    ) {
      return
    }

    setSaving(true)
    const payload: InsertVehicle = {
      company_id: profile.company.id,
      registration: reg,
      fleet_number: form.fleet_number.trim() || null,
      vehicle_type: form.vehicle_type,
      status: form.status,
      make: form.make.trim() || null,
      model: form.model.trim() || null,
      colour: form.colour.trim() || null,
      capacity: cap,
      notes: form.notes.trim() || null,
    }

    const { error: saveErr } = editing
      ? await supabase.from('vehicles').update(payload).eq('id', editing.id)
      : await supabase.from('vehicles').insert(payload)

    setSaving(false)
    if (saveErr) {
      setFormError(
        saveErr.code === '23505'
          ? `A vehicle with registration "${reg}" already exists in this company.`
          : saveErr.message,
      )
    } else {
      toast.success(editing ? 'Vehicle updated (audited)' : 'Vehicle created (audited)')
      setShowModal(false)
      load()
    }
  }

  async function openAssignToTrip(v: VehicleListRow) {
    if (!profile) return
    if (v.status !== 'active') {
      toast.error(`Cannot assign ${v.registration}: vehicle status is ${v.status}.`)
      return
    }
    setAssignModalVehicle(v)
    setSelectedTripId('')
    setSelectedDriverId('')
    setAssignError(null)

    const [tripsRes, drvRes] = await Promise.all([
      supabase
        .from('trips')
        .select('id, status, shift_name, scheduled_departure_at, scheduled_arrival_at, routes(name), trip_employees(id, status)')
        .eq('company_id', profile.company.id)
        .in('status', ['draft', 'scheduled'])
        .order('scheduled_departure_at', { ascending: true })
        .limit(100),
      supabase
        .from('drivers')
        .select('*')
        .eq('company_id', profile.company.id)
        .eq('status', 'active')
        .order('name'),
    ])

    setUnassignedTrips((tripsRes.data ?? []) as any)
    setActiveDrivers((drvRes.data ?? []) as Driver[])
  }

  async function submitVehicleAssignment() {
    if (!profile || !assignModalVehicle || !selectedTripId || !selectedDriverId) return
    setAssignError(null)

    if (assignModalVehicle.status !== 'active') {
      setAssignError(`Inactive or maintenance vehicles cannot be assigned.`)
      return
    }

    const trip = unassignedTrips.find(t => t.id === selectedTripId)
    if (!trip) return

    const paxCount = (trip.trip_employees ?? []).filter(e => e.status !== 'cancelled').length
    if (assignModalVehicle.capacity != null && paxCount > assignModalVehicle.capacity) {
      setAssignError(
        `Capacity conflict: ${assignModalVehicle.registration} has ${assignModalVehicle.capacity} seats, but ${paxCount} employees are assigned to this trip.`,
      )
      return
    }

    const start = trip.scheduled_departure_at ?? new Date().toISOString()
    const end = trip.scheduled_arrival_at ?? new Date(Date.parse(start) + 3_600_000).toISOString()
    if (Date.parse(end) <= Date.parse(start)) {
      setAssignError('Selected trip has an invalid departure/arrival time window.')
      return
    }

    setSaving(true)
    const checkRes = await supabase.functions.invoke('assignment-checks', {
      body: {
        company_id: profile.company.id,
        vehicle_id: assignModalVehicle.id,
        driver_id: selectedDriverId,
        start_time: start,
        end_time: end,
        exclude_trip_id: trip.id,
      },
    })

    if (checkRes.error || checkRes.data?.error) {
      setAssignError(
        checkRes.data?.message ??
          checkRes.data?.error ??
          checkRes.error?.message ??
          'Assignment validation failed',
      )
      setSaving(false)
      return
    }

    const { error: upErr } = await supabase.from('trip_assignments').upsert(
      {
        company_id: profile.company.id,
        trip_id: trip.id,
        vehicle_id: assignModalVehicle.id,
        driver_id: selectedDriverId,
        during: `[${start},${end})`,
        status: 'active',
        assigned_by: profile.member.user_id,
      },
      { onConflict: 'trip_id' },
    )

    if (upErr) {
      setAssignError(
        upErr.code === '23P01'
          ? 'PostgreSQL exclusion constraint blocked an overlapping vehicle or driver assignment.'
          : upErr.message,
      )
      setSaving(false)
      return
    }

    await supabase.from('trips').update({ status: 'assigned' }).eq('id', trip.id)
    setSaving(false)
    toast.success(`Assigned ${assignModalVehicle.registration} to trip`)
    setAssignModalVehicle(null)
    load()
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return vehicles.filter(v => {
      if (typeFilter && v.vehicle_type !== typeFilter) return false
      if (statusFilter && v.status !== statusFilter) return false
      if (availabilityFilter && v.availability !== availabilityFilter) return false
      if (!q) return true
      return (
        v.registration.toLowerCase().includes(q) ||
        (v.fleet_number ?? '').toLowerCase().includes(q) ||
        (v.make ?? '').toLowerCase().includes(q) ||
        (v.model ?? '').toLowerCase().includes(q) ||
        (v.currentAssignment?.driver_name ?? '').toLowerCase().includes(q) ||
        (v.currentAssignment?.route_name ?? '').toLowerCase().includes(q)
      )
    })
  }, [vehicles, search, typeFilter, statusFilter, availabilityFilter])

  if (!canView) {
    return <PermissionDeniedState area="Vehicles" roleName={profile?.role.name} />
  }

  // 1. Fleet Overview metrics
  const totalBuses = vehicles.filter(v => v.vehicle_type === 'bus').length
  const totalCabs = vehicles.filter(v => v.vehicle_type === 'cab').length
  const activeCount = vehicles.filter(v => v.status === 'active').length
  const inactiveCount = vehicles.filter(v => v.status === 'inactive').length
  const maintenanceCount = vehicles.filter(v => v.status === 'maintenance').length
  const assignedCount = vehicles.filter(
    v => v.availability === 'on_trip' || v.availability === 'assigned_upcoming',
  ).length
  const availableCount = vehicles.filter(v => v.availability === 'available').length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vehicle Management"
        subtitle={`${filtered.length} of ${vehicles.length} vehicles${maintenanceCount > 0 ? ` · ${maintenanceCount} in maintenance` : ''}`}
        actions={(
          <div className="flex items-center gap-2">
            <button onClick={load} className="btn-secondary py-2 px-3 text-xs">
              <RefreshCw size={13} /> Refresh
            </button>
            {canManage && (
              <button className="btn-primary" onClick={openCreate}>
                <Plus size={16} /> Add Vehicle
              </button>
            )}
          </div>
        )}
      />

      {/* 1. Fleet Overview */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <StatCard label="Total Buses" value={totalBuses} icon={<Bus size={19} />} color="blue" />
        <StatCard label="Total Cabs" value={totalCabs} icon={<Car size={19} />} color="blue" />
        <StatCard label="Active Vehicles" value={activeCount} icon={<CheckCircle size={19} />} color="green" />
        <StatCard label="Inactive" value={inactiveCount} icon={<AlertTriangle size={19} />} color="gray" />
        <StatCard label="Currently Assigned" value={assignedCount} icon={<Clock size={19} />} color="yellow" />
        <StatCard label="Available" value={availableCount} icon={<Truck size={19} />} color="green" />
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="flex flex-col xl:flex-row gap-6">
          {/* 2. Vehicle Listing */}
          <div className={`card flex flex-col ${selectedVehicle ? 'flex-1 min-w-0' : 'w-full'}`}>
            <div className="p-4 border-b border-gray-100 flex flex-wrap gap-2.5 items-center">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  className="input pl-9 py-1.5 text-sm"
                  placeholder="Search reg, fleet, make, driver, route…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              <select className="input w-auto py-1.5 text-sm" value={typeFilter} onChange={e => setTypeFilter(e.target.value as any)}>
                <option value="">All types</option>
                <option value="bus">Bus</option>
                <option value="cab">Cab</option>
              </select>
              <select className="input w-auto py-1.5 text-sm" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)}>
                <option value="">All op. statuses</option>
                <option value="active">Active</option>
                <option value="maintenance">Maintenance</option>
                <option value="inactive">Inactive</option>
              </select>
              <select className="input w-auto py-1.5 text-sm" value={availabilityFilter} onChange={e => setAvailabilityFilter(e.target.value as any)}>
                <option value="">All availability</option>
                <option value="available">Available</option>
                <option value="on_trip">On Trip</option>
                <option value="assigned_upcoming">Assigned (Upcoming)</option>
                <option value="maintenance">Maintenance</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>

            {loading ? (
              <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<Truck size={48} />}
                title="No vehicles"
                description={vehicles.length === 0 ? 'Add your first bus or cab to start tracking.' : 'No vehicles match your active filters.'}
                action={canManage && vehicles.length === 0 ? <button className="btn-primary" onClick={openCreate}><Plus size={16} /> Add Vehicle</button> : undefined}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-3 py-3 text-left">Registration</th>
                      <th className="px-3 py-3 text-left">Fleet No.</th>
                      <th className="px-3 py-3 text-left">Type</th>
                      <th className="px-3 py-3 text-left">Make / Model</th>
                      <th className="px-3 py-3 text-left">Cap.</th>
                      <th className="px-3 py-3 text-left">Status / Avail.</th>
                      <th className="px-3 py-3 text-left">Current Driver</th>
                      <th className="px-3 py-3 text-left">Current Route</th>
                      <th className="px-3 py-3 text-left">Current Trip</th>
                      <th className="px-3 py-3 text-left">GPS Freshness</th>
                      <th className="px-3 py-3 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filtered.map(v => {
                      const avail = AVAILABILITY_META[v.availability]
                      const gpsMeta = FRESHNESS_META[v.freshnessState]
                      const isSel = selectedVehicle?.id === v.id
                      return (
                        <tr
                          key={v.id}
                          onClick={() => loadVehicleDetails(v)}
                          className={`hover:bg-gray-50 cursor-pointer ${isSel ? 'bg-blue-50' : ''}`}
                        >
                          <td className="px-3 py-3 font-mono font-semibold text-sm text-gray-900 whitespace-nowrap">
                            {v.registration}
                          </td>
                          <td className="px-3 py-3 text-gray-600 whitespace-nowrap">{v.fleet_number ?? '—'}</td>
                          <td className="px-3 py-3 capitalize whitespace-nowrap">{v.vehicle_type}</td>
                          <td className="px-3 py-3 text-gray-600 whitespace-nowrap">
                            {[v.make, v.model].filter(Boolean).join(' ') || '—'}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">{v.capacity ?? '—'}</td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className="flex flex-col gap-1 items-start">
                              <span className={v.status === 'active' ? 'badge-active' : v.status === 'maintenance' ? 'badge-warning' : 'badge-inactive'}>
                                {v.status}
                              </span>
                              {v.status === 'active' && (
                                <span className={`${avail.badgeClass} text-[10px]`}>{avail.label}</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-gray-700 whitespace-nowrap">
                            {v.currentAssignment?.driver_name ?? <span className="text-gray-400">—</span>}
                          </td>
                          <td className="px-3 py-3 text-gray-700 whitespace-nowrap">
                            {v.currentAssignment?.route_name ?? <span className="text-gray-400">—</span>}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {v.currentAssignment ? (
                              <span className="capitalize text-gray-700">
                                {v.currentAssignment.trip_status.replace(/_/g, ' ')}
                              </span>
                            ) : (
                              <span className="text-gray-400">None</span>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${gpsMeta.bgClass}`}>
                              {gpsMeta.shortLabel}
                            </span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center gap-1.5">
                              {canManage && (
                                <button
                                  onClick={() => openEdit(v)}
                                  className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                                  title="Edit vehicle"
                                >
                                  <Edit2 size={14} />
                                </button>
                              )}
                              {canManageTrips && (
                                <button
                                  onClick={() => openAssignToTrip(v)}
                                  disabled={v.status !== 'active'}
                                  className="btn-secondary py-1 px-2 text-[11px]"
                                  title={v.status !== 'active' ? `Cannot assign ${v.status} vehicle` : 'Assign to scheduled trip'}
                                >
                                  Assign
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 4. Vehicle Details Panel */}
          {selectedVehicle && (
            <div className="card w-full xl:w-[460px] shrink-0 flex flex-col overflow-hidden max-h-[820px]">
              <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-bold font-mono text-gray-900">{selectedVehicle.registration}</h2>
                    {selectedVehicle.fleet_number && (
                      <span className="text-xs text-gray-500">({selectedVehicle.fleet_number})</span>
                    )}
                    <span className={AVAILABILITY_META[selectedVehicle.availability].badgeClass}>
                      {AVAILABILITY_META[selectedVehicle.availability].label}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 capitalize mt-0.5">
                    {selectedVehicle.vehicle_type}
                    {selectedVehicle.make || selectedVehicle.model ? ` · ${[selectedVehicle.make, selectedVehicle.model].filter(Boolean).join(' ')}` : ''}
                    {selectedVehicle.capacity != null ? ` · ${selectedVehicle.capacity} seats` : ''}
                    {selectedVehicle.colour ? ` · ${selectedVehicle.colour}` : ''}
                  </p>
                </div>
                <button onClick={() => setSelectedVehicle(null)} className="text-gray-400 hover:text-gray-600 p-1">
                  <X size={18} />
                </button>
              </div>

              <div className="px-4 border-b border-gray-100 flex gap-4 text-xs font-medium overflow-x-auto shrink-0">
                {([
                  { id: 'assignments', label: 'Assignments & Trips' },
                  { id: 'drivers', label: 'Driver History' },
                  { id: 'gps', label: 'GPS Activity' },
                  { id: 'stops', label: 'Stop History' },
                ] as const).map(t => (
                  <button
                    key={t.id}
                    onClick={() => setDetailTab(t.id)}
                    className={`py-2.5 border-b-2 whitespace-nowrap transition ${
                      detailTab === t.id
                        ? 'border-brand-600 text-brand-600'
                        : 'border-transparent text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-4 text-xs space-y-4">
                {detailLoading || !detailBundle ? (
                  <div className="flex justify-center py-10"><LoadingSpinner /></div>
                ) : (
                  <>
                    {detailTab === 'assignments' && (
                      <>
                        {/* Current Assignment */}
                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5">
                            Current Assignment
                          </p>
                          {detailBundle.currentAssignment ? (
                            <div className="p-3 bg-blue-50/70 border border-blue-100 rounded-lg space-y-1">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-gray-900">
                                  {detailBundle.currentAssignment.route_name ?? 'Ad-hoc Trip'}
                                </span>
                                <span className="badge-info capitalize">
                                  {detailBundle.currentAssignment.trip_status.replace(/_/g, ' ')}
                                </span>
                              </div>
                              <p className="text-gray-700">Driver: {detailBundle.currentAssignment.driver_name}</p>
                              <p className="text-gray-500">
                                Sched: {formatDateTimeInZone(detailBundle.currentAssignment.scheduled_departure_at, tz)} →{' '}
                                {formatTimeInZone(detailBundle.currentAssignment.scheduled_arrival_at, tz)}
                              </p>
                              {canViewTrips && (
                                <button
                                  onClick={() => navigate(`/trips?tripId=${detailBundle.currentAssignment!.trip_id}`)}
                                  className="text-brand-600 hover:underline inline-flex items-center gap-1 pt-0.5"
                                >
                                  Open trip <ExternalLink size={11} />
                                </button>
                              )}
                            </div>
                          ) : (
                            <p className="text-gray-400">No active assignment right now.</p>
                          )}
                        </div>

                        {/* Upcoming Assignments */}
                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5 flex items-center gap-1">
                            <Calendar size={12} /> Upcoming Assignments ({detailBundle.upcomingAssignments.length})
                          </p>
                          {detailBundle.upcomingAssignments.length === 0 ? (
                            <p className="text-gray-400">No upcoming assignments.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {detailBundle.upcomingAssignments.map(a => (
                                <div key={a.id} className="p-2.5 bg-gray-50 rounded-lg flex items-center justify-between gap-2">
                                  <div>
                                    <p className="font-medium text-gray-900">{a.route_name ?? 'Ad-hoc Trip'}</p>
                                    <p className="text-gray-500">
                                      {a.driver_name} · {formatDateTimeInZone(a.scheduled_departure_at, tz)}
                                    </p>
                                  </div>
                                  {canViewTrips && (
                                    <button onClick={() => navigate(`/trips?tripId=${a.trip_id}`)} className="text-brand-600 hover:underline">
                                      Trip
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Assignment & Trip History */}
                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5">
                            Assignment &amp; Trip History ({detailBundle.assignmentHistory.length})
                          </p>
                          {detailBundle.assignmentHistory.length === 0 ? (
                            <p className="text-gray-400">No past assignments or completed trips recorded.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {detailBundle.assignmentHistory.slice(0, 20).map(a => (
                                <div key={a.id} className="p-2.5 bg-gray-50 rounded-lg space-y-0.5">
                                  <div className="flex items-center justify-between">
                                    <span className="font-medium text-gray-900">{a.route_name ?? 'Ad-hoc Trip'}</span>
                                    <span className="badge-inactive capitalize">{a.trip_status.replace(/_/g, ' ')}</span>
                                  </div>
                                  <p className="text-gray-500">
                                    Driver: {a.driver_name} · {formatDateTimeInZone(a.scheduled_departure_at, tz)}
                                  </p>
                                  {(a.actual_departure_at || a.actual_arrival_at) && (
                                    <p className="text-gray-600">
                                      Actual: {formatTimeInZone(a.actual_departure_at, tz)} → {formatTimeInZone(a.actual_arrival_at, tz)}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {detailTab === 'drivers' && (
                      <div>
                        <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-2 flex items-center gap-1">
                          <User size={12} /> Driver Assignment History ({detailBundle.driverHistory.length})
                        </p>
                        {detailBundle.driverHistory.length === 0 ? (
                          <p className="text-gray-400">No drivers have been assigned to this vehicle yet.</p>
                        ) : (
                          <div className="space-y-2">
                            {detailBundle.driverHistory.map(d => (
                              <div key={d.driver_id} className="p-3 bg-gray-50 rounded-lg flex items-center justify-between">
                                <div>
                                  <p className="font-semibold text-gray-900">{d.driver_name}</p>
                                  {canViewDrivers && d.driver_phone && (
                                    <p className="text-gray-500">{d.driver_phone}</p>
                                  )}
                                  <p className="text-gray-400 mt-0.5">
                                    Last assigned: {formatDateTimeInZone(d.last_assigned_at, tz)}
                                  </p>
                                </div>
                                <span className="badge-info">{d.trip_count} trip(s)</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {detailTab === 'gps' && (
                      <div className="space-y-4">
                        <div className="p-3 bg-gray-50 rounded-lg space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-gray-700 flex items-center gap-1">
                              <Wifi size={13} /> Current GPS State
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${FRESHNESS_META[selectedVehicle.freshnessState].bgClass}`}>
                              {FRESHNESS_META[selectedVehicle.freshnessState].label}
                            </span>
                          </div>
                          {detailBundle.freshness?.latitude != null ? (
                            <>
                              <p className="font-mono text-gray-800">
                                {detailBundle.freshness.latitude.toFixed(5)}, {detailBundle.freshness.longitude?.toFixed(5)}
                              </p>
                              <p className="text-gray-500">
                                Last update: {formatDateTimeInZone(detailBundle.freshness.last_captured_at, tz)}
                                {detailBundle.freshness.speed_kmh != null ? ` · ${detailBundle.freshness.speed_kmh} km/h` : ''}
                              </p>
                            </>
                          ) : (
                            <p className="text-gray-400">No position reported yet.</p>
                          )}
                          {canViewTracking && (
                            <button onClick={() => navigate('/live-tracking')} className="text-brand-600 hover:underline inline-flex items-center gap-1 pt-1">
                              Open in Live Fleet Operations <ExternalLink size={11} />
                            </button>
                          )}
                        </div>

                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5">
                            Recent Tracking Sessions ({detailBundle.gpsSessions.length})
                          </p>
                          {detailBundle.gpsSessions.length === 0 ? (
                            <p className="text-gray-400">No GPS tracking sessions recorded.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {detailBundle.gpsSessions.slice(0, 8).map(s => (
                                <div key={s.id} className="p-2 bg-gray-50 rounded flex items-center justify-between">
                                  <span>
                                    {formatDateTimeInZone(s.started_at, tz)} → {s.ended_at ? formatTimeInZone(s.ended_at, tz) : 'Active'}
                                  </span>
                                  <span className={s.status === 'active' ? 'badge-active' : 'badge-inactive'}>{s.status}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5">
                            Recent GPS Points ({detailBundle.gpsPoints.length})
                          </p>
                          {detailBundle.gpsPoints.length === 0 ? (
                            <p className="text-gray-400">No historical GPS points recorded.</p>
                          ) : (
                            <div className="max-h-52 overflow-y-auto border border-gray-100 rounded">
                              <table className="w-full text-[11px]">
                                <thead className="bg-gray-50 text-gray-400 sticky top-0">
                                  <tr>
                                    <th className="px-2 py-1 text-left">Captured</th>
                                    <th className="px-2 py-1 text-left">Coords</th>
                                    <th className="px-2 py-1 text-left">Speed</th>
                                    <th className="px-2 py-1 text-left">Type</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-50">
                                  {detailBundle.gpsPoints.slice(0, 50).map(pt => (
                                    <tr key={pt.id}>
                                      <td className="px-2 py-1">{formatDateTimeInZone(pt.captured_at, tz)}</td>
                                      <td className="px-2 py-1 font-mono">{pt.latitude.toFixed(4)}, {pt.longitude.toFixed(4)}</td>
                                      <td className="px-2 py-1">{pt.speed_kmh != null ? `${pt.speed_kmh} km/h` : '—'}</td>
                                      <td className="px-2 py-1">{pt.is_backfilled ? 'Buffered' : 'Live'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {detailTab === 'stops' && (
                      <div>
                        <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-2 flex items-center gap-1">
                          <MapPin size={12} /> Confirmed Stop History ({detailBundle.stopHistory.length})
                        </p>
                        {detailBundle.stopHistory.length === 0 ? (
                          <p className="text-gray-400">
                            No confirmed stationary stops meeting company dwell ({thresholds.stopDwellSeconds}s) and accuracy thresholds.
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {detailBundle.stopHistory.map(ev => (
                              <div key={ev.id} className="p-2.5 bg-gray-50 rounded-lg space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-gray-900">{ev.label}</span>
                                  <span className={ev.classification === 'planned_stop' ? 'badge-info' : 'badge-warning'}>
                                    {ev.classification === 'planned_stop' ? 'Planned stop' : 'Detected stop'}
                                  </span>
                                </div>
                                <p className="text-gray-600">
                                  Arr: {formatDateTimeInZone(ev.arrivalAt, tz)} · Dep:{' '}
                                  {ev.departureAt ? formatTimeInZone(ev.departureAt, tz) : 'Ongoing'}
                                </p>
                                <p className="text-gray-500">
                                  Duration: <strong>{formatDurationSeconds(ev.durationSeconds)}</strong> ·{' '}
                                  <span className="font-mono">{ev.latitude.toFixed(4)}, {ev.longitude.toFixed(4)}</span>
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Vehicle Modal */}
      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Edit Vehicle' : 'Add Vehicle'}>
        <div className="space-y-4">
          {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{formError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Registration *</label>
              <input className="input uppercase" value={form.registration} onChange={e => setForm(f => ({ ...f, registration: e.target.value }))} placeholder="MH12AB1234" />
            </div>
            <div>
              <label className="label">Fleet Number</label>
              <input className="input" value={form.fleet_number} onChange={e => setForm(f => ({ ...f, fleet_number: e.target.value }))} placeholder="BUS-001" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">Type *</label>
              <select className="input" value={form.vehicle_type} onChange={e => setForm(f => ({ ...f, vehicle_type: e.target.value as any }))}>
                <option value="bus">Bus</option>
                <option value="cab">Cab</option>
              </select>
            </div>
            <div>
              <label className="label">Capacity</label>
              <input type="number" className="input" value={form.capacity} onChange={e => setForm(f => ({ ...f, capacity: e.target.value }))} min={1} max={200} />
            </div>
            <div>
              <label className="label">Status</label>
              <select className="input" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value as any }))}>
                <option value="active">Active</option>
                <option value="maintenance">Maintenance</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="label">Make</label><input className="input" value={form.make} onChange={e => setForm(f => ({ ...f, make: e.target.value }))} placeholder="Tata" /></div>
            <div><label className="label">Model</label><input className="input" value={form.model} onChange={e => setForm(f => ({ ...f, model: e.target.value }))} placeholder="Starbus" /></div>
            <div><label className="label">Colour</label><input className="input" value={form.colour} onChange={e => setForm(f => ({ ...f, colour: e.target.value }))} placeholder="White" /></div>
          </div>
          <div>
            <label className="label">Notes</label>
            <textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={saving || !form.registration.trim()}>
              {saving ? <LoadingSpinner size="sm" /> : null}
              {editing ? 'Save Changes' : 'Create Vehicle'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Validated Assign Vehicle to Trip Modal */}
      <Modal open={Boolean(assignModalVehicle)} onClose={() => setAssignModalVehicle(null)} title="Assign Vehicle to Trip">
        {assignModalVehicle && (
          <div className="space-y-4">
            <div className="p-3 bg-gray-50 rounded-lg text-xs text-gray-700">
              <p className="font-mono font-bold text-gray-900">{assignModalVehicle.registration}</p>
              <p>
                {assignModalVehicle.vehicle_type.toUpperCase()}
                {assignModalVehicle.capacity != null ? ` · ${assignModalVehicle.capacity} seats` : ''}
              </p>
            </div>

            {assignError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                {assignError}
              </div>
            )}

            <div>
              <label className="label">Unassigned Trip *</label>
              <select className="input" value={selectedTripId} onChange={e => setSelectedTripId(e.target.value)}>
                <option value="">— Select scheduled/draft trip —</option>
                {unassignedTrips.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.routes?.name ?? 'Ad-hoc'} · {formatDateTimeInZone(t.scheduled_departure_at, tz)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="label">Active Driver *</label>
              <select className="input" value={selectedDriverId} onChange={e => setSelectedDriverId(e.target.value)}>
                <option value="">— Select active driver —</option>
                {activeDrivers.map(d => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button className="btn-secondary" onClick={() => setAssignModalVehicle(null)}>Cancel</button>
              <button
                className="btn-primary"
                onClick={submitVehicleAssignment}
                disabled={saving || !selectedTripId || !selectedDriverId}
              >
                {saving ? <LoadingSpinner size="sm" /> : <Wrench size={14} className="hidden" />}
                Validate &amp; Assign
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
