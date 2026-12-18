import { useEffect, useState, useCallback, useMemo } from 'react'
import {
  Plus, Search, Calendar, ChevronRight, X, Edit2, Trash2, Users,
  UserPlus, MapPin, RotateCcw, RefreshCw, AlertTriangle, CheckCircle,
  Clock, ShieldAlert, Navigation,
} from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import {
  dateKeyInTimeZone,
  dayRangeUtcInTimeZone,
  formatDateTimeInZone,
  formatTimeInZone,
  fromDateTimeLocalValue,
  toDateTimeLocalValue,
} from '@/lib/time'
import {
  computeTripDelayBadge,
  parsePgRange,
  rangesOverlap,
  TRIP_STATUS_BADGE,
  TRIP_STATUS_LABELS,
  type ActiveAssignmentSlot,
  type Alert,
  type Driver,
  type Employee,
  type Route,
  type Stop,
  type TripBoardRow,
  type TripEmployeeItem,
  type TripEventItem,
  type TripGpsPointItem,
  type TripThresholds,
  type Vehicle,
} from '@/features/trips/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'

type TripForm = {
  route_id: string
  trip_type: 'one_way' | 'return' | 'ad_hoc'
  shift_name: string
  scheduled_departure_at: string
  scheduled_arrival_at: string
  origin_label: string
  destination_label: string
  notes: string
}

const blankForm: TripForm = {
  route_id: '',
  trip_type: 'one_way',
  shift_name: '',
  scheduled_departure_at: '',
  scheduled_arrival_at: '',
  origin_label: '',
  destination_label: '',
  notes: '',
}

type DetailTab = 'overview' | 'passengers' | 'timeline'

export default function TripsPage() {
  const { profile, hasPermission } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tz = profile?.company.timezone ?? 'UTC'

  const canView = hasPermission('trips', 'view')
  const canManage = hasPermission('trips', 'manage')
  const canViewEmployees = hasPermission('employees', 'view')
  const canViewDriverContact = hasPermission('drivers', 'view')
  const canViewTracking = hasPermission('live_tracking', 'view')

  const [trips, setTrips] = useState<TripBoardRow[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [routes, setRoutes] = useState<Route[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [activeSlots, setActiveSlots] = useState<ActiveAssignmentSlot[]>([])
  const [thresholds, setThresholds] = useState<TripThresholds>({
    departureOverdueGraceMinutes: 10,
    arrivalOverdueThresholdMinutes: 15,
  })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // 1-8. Required filters
  const [dateFilter, setDateFilter] = useState<string>(() => dateKeyInTimeZone(new Date(), tz))
  const [shiftFilter, setShiftFilter] = useState('')
  const [routeFilter, setRouteFilter] = useState('')
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState<'' | 'bus' | 'cab'>('')
  const [vehicleFilter, setVehicleFilter] = useState('')
  const [driverFilter, setDriverFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')

  // Create / Edit modal
  const [showModal, setShowModal] = useState(false)
  const [editingTrip, setEditingTrip] = useState<TripBoardRow | null>(null)
  const [form, setForm] = useState<TripForm>(blankForm)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Assign modal
  const [showAssignModal, setShowAssignModal] = useState(false)
  const [assigningTrip, setAssigningTrip] = useState<TripBoardRow | null>(null)
  const [assignVehicle, setAssignVehicle] = useState('')
  const [assignDriver, setAssignDriver] = useState('')
  const [assignError, setAssignError] = useState<string | null>(null)

  // Cancel modal
  const [cancellingTrip, setCancellingTrip] = useState<TripBoardRow | null>(null)
  const [cancelReason, setCancelReason] = useState('')

  // Trip Detail Panel
  const [selectedTrip, setSelectedTrip] = useState<TripBoardRow | null>(null)
  const [detailTab, setDetailTab] = useState<DetailTab>('overview')
  const [tripStops, setTripStops] = useState<Stop[]>([])
  const [tripEvents, setTripEvents] = useState<TripEventItem[]>([])
  const [tripEmployees, setTripEmployees] = useState<TripEmployeeItem[]>([])
  const [tripGpsPoints, setTripGpsPoints] = useState<TripGpsPointItem[]>([])
  const [tripAlerts, setTripAlerts] = useState<Alert[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [showDetailPanel, setShowDetailPanel] = useState(false)

  // Event recording / Admin correction
  const [recordingEvent, setRecordingEvent] = useState<'departure' | 'arrival' | 'admin_correction' | null>(null)
  const [eventOccurredAt, setEventOccurredAt] = useState('')
  const [eventNotes, setEventNotes] = useState('')
  const [correctionReason, setCorrectionReason] = useState('')
  const [addEmployeeId, setAddEmployeeId] = useState('')

  const load = useCallback(async () => {
    if (!profile || !canView) return
    setLoading(true)
    setError(null)
    try {
      const companyId = profile.company.id
      let q = supabase
        .from('trips')
        .select(`
          *,
          routes(id, name, code, version),
          trip_assignments(
            id, vehicle_id, driver_id, during, status,
            vehicles(id, registration, fleet_number, vehicle_type, capacity),
            drivers(id, name, phone)
          ),
          trip_events(event_type, occurred_at, event_source),
          trip_employees(id, status)
        `)
        .eq('company_id', companyId)
        .order('scheduled_departure_at', { ascending: true, nullsFirst: false })
        .limit(250)

      if (dateFilter) {
        const { startIso, endIso } = dayRangeUtcInTimeZone(dateFilter, tz)
        q = q.gte('scheduled_departure_at', startIso).lte('scheduled_departure_at', endIso)
      }

      if (routeFilter) q = q.eq('route_id', routeFilter)
      if (statusFilter && statusFilter !== 'delayed') q = q.eq('status', statusFilter)

      const [settingsRes, tripsRes, vehRes, drvRes, routeRes, empRes, slotsRes] = await Promise.all([
        supabase
          .from('company_settings')
          .select('departure_overdue_grace_minutes, arrival_overdue_threshold_minutes')
          .eq('company_id', companyId)
          .maybeSingle(),
        q,
        supabase.from('vehicles').select('*').eq('company_id', companyId).order('registration'),
        supabase.from('drivers').select('*').eq('company_id', companyId).order('name'),
        supabase.from('routes').select('*').eq('company_id', companyId).order('name'),
        supabase.from('employees').select('*').eq('company_id', companyId).eq('status', 'active').order('name'),
        supabase
          .from('trip_assignments')
          .select('trip_id, vehicle_id, driver_id, during, trips(routes(name))')
          .eq('company_id', companyId)
          .eq('status', 'active'),
      ])

      const firstErr =
        settingsRes.error || tripsRes.error || vehRes.error || drvRes.error ||
        routeRes.error || empRes.error || slotsRes.error
      if (firstErr) throw new Error(firstErr.message)

      setThresholds({
        departureOverdueGraceMinutes: settingsRes.data?.departure_overdue_grace_minutes ?? 10,
        arrivalOverdueThresholdMinutes: settingsRes.data?.arrival_overdue_threshold_minutes ?? 15,
      })

      const normalizedTrips = ((tripsRes.data ?? []) as any[]).map(t => ({
        ...t,
        trip_assignments: Array.isArray(t.trip_assignments) ? t.trip_assignments[0] ?? null : t.trip_assignments,
        trip_events: Array.isArray(t.trip_events) ? t.trip_events : [],
        trip_employees: Array.isArray(t.trip_employees) ? t.trip_employees : [],
      })) as TripBoardRow[]

      setTrips(normalizedTrips)
      setVehicles((vehRes.data ?? []) as Vehicle[])
      setDrivers((drvRes.data ?? []) as Driver[])
      setRoutes((routeRes.data ?? []) as Route[])
      setEmployees((empRes.data ?? []) as Employee[])
      setActiveSlots(
        ((slotsRes.data ?? []) as any[]).map(s => ({
          trip_id: s.trip_id,
          vehicle_id: s.vehicle_id,
          driver_id: s.driver_id,
          during: String(s.during ?? ''),
          trip_route_name: s.trips?.routes?.name ?? null,
        })),
      )
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load trip operations board')
    } finally {
      setLoading(false)
    }
  }, [profile, canView, dateFilter, routeFilter, statusFilter, tz])

  useEffect(() => {
    if (profile && canView) load()
  }, [profile, canView, load])

  const openTripDetail = useCallback(async (tripId: string) => {
    if (!profile) return
    setDetailLoading(true)
    setShowDetailPanel(true)

    const [tripRes, eventsRes, empRes, gpsRes, alertsRes] = await Promise.all([
      supabase
        .from('trips')
        .select(`
          *,
          routes(id, name, code, version),
          trip_assignments(
            id, vehicle_id, driver_id, during, status,
            vehicles(id, registration, fleet_number, vehicle_type, capacity),
            drivers(id, name, phone)
          ),
          trip_employees(id, status)
        `)
        .eq('company_id', profile.company.id)
        .eq('id', tripId)
        .single(),
      supabase
        .from('trip_events')
        .select('id, event_type, event_source, occurred_at, notes, previous_value, correction_reason, actor, stop_id')
        .eq('company_id', profile.company.id)
        .eq('trip_id', tripId)
        .order('occurred_at', { ascending: true }),
      canViewEmployees
        ? supabase
            .from('trip_employees')
            .select('id, employee_id, status, pickup_stop_id, dropoff_stop_id, employees(name, employee_ref, phone)')
            .eq('company_id', profile.company.id)
            .eq('trip_id', tripId)
        : Promise.resolve({ data: [], error: null } as any),
      supabase
        .from('gps_points')
        .select('id, latitude, longitude, speed_kmh, accuracy_meters, captured_at, is_backfilled')
        .eq('company_id', profile.company.id)
        .eq('trip_id', tripId)
        .order('captured_at', { ascending: false })
        .limit(100),
      supabase
        .from('alerts')
        .select('*')
        .eq('company_id', profile.company.id)
        .eq('trip_id', tripId)
        .order('created_at', { ascending: false })
        .limit(25),
    ])

    if (tripRes.error) {
      toast.error(tripRes.error.message)
      setDetailLoading(false)
      return
    }

    const raw = tripRes.data as any
    const detail: TripBoardRow = {
      ...raw,
      trip_assignments: Array.isArray(raw.trip_assignments) ? raw.trip_assignments[0] ?? null : raw.trip_assignments,
      trip_events: eventsRes.data ?? [],
      trip_employees: Array.isArray(raw.trip_employees) ? raw.trip_employees : [],
    }
    setSelectedTrip(detail)
    setTripEvents((eventsRes.data ?? []) as TripEventItem[])
    setTripEmployees((empRes.data ?? []) as TripEmployeeItem[])
    setTripGpsPoints((gpsRes.data ?? []) as TripGpsPointItem[])
    setTripAlerts((alertsRes.data ?? []) as Alert[])

    if (detail.route_id) {
      const { data: stopsData } = await supabase
        .from('stops')
        .select('*')
        .eq('company_id', profile.company.id)
        .eq('route_id', detail.route_id)
        .order('sequence_order')
      setTripStops((stopsData ?? []) as Stop[])
    } else {
      setTripStops([])
    }
    setDetailLoading(false)
  }, [profile, canViewEmployees])

  useEffect(() => {
    const tripId = searchParams.get('tripId')
    if (tripId && profile && canView) {
      openTripDetail(tripId)
    }
  }, [searchParams, profile, canView, openTripDetail])

  // Distinct shifts from loaded trips
  const availableShifts = useMemo(
    () => Array.from(new Set(trips.map(t => t.shift_name).filter(Boolean) as string[])).sort(),
    [trips],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return trips.filter(t => {
      if (shiftFilter && (t.shift_name ?? '') !== shiftFilter) return false
      if (vehicleTypeFilter && t.trip_assignments?.vehicles?.vehicle_type !== vehicleTypeFilter) return false
      if (vehicleFilter && t.trip_assignments?.vehicle_id !== vehicleFilter) return false
      if (driverFilter && t.trip_assignments?.driver_id !== driverFilter) return false
      if (statusFilter === 'delayed') {
        const d = computeTripDelayBadge(t, thresholds)
        if (!d.isDelayedOrOverdue && !t.is_delayed) return false
      }
      if (!q) return true
      return (
        (t.routes?.name ?? '').toLowerCase().includes(q) ||
        (t.routes?.code ?? '').toLowerCase().includes(q) ||
        (t.shift_name ?? '').toLowerCase().includes(q) ||
        (t.origin_label ?? '').toLowerCase().includes(q) ||
        (t.destination_label ?? '').toLowerCase().includes(q) ||
        (t.trip_assignments?.vehicles?.registration ?? '').toLowerCase().includes(q) ||
        (t.trip_assignments?.vehicles?.fleet_number ?? '').toLowerCase().includes(q) ||
        (t.trip_assignments?.drivers?.name ?? '').toLowerCase().includes(q)
      )
    })
  }, [trips, shiftFilter, vehicleTypeFilter, vehicleFilter, driverFilter, statusFilter, search, thresholds])

  // Eligibility & real-time overlap check for the Assign modal
  const assignWindow = useMemo(() => {
    if (!assigningTrip) return null
    const start = assigningTrip.scheduled_departure_at ?? new Date().toISOString()
    const end =
      assigningTrip.scheduled_arrival_at ??
      new Date(Date.parse(start) + 3_600_000).toISOString()
    return {
      startIso: start,
      endIso: end,
      startMs: Date.parse(start),
      endMs: Date.parse(end),
    }
  }, [assigningTrip])

  const conflictingVehicleIds = useMemo(() => {
    const map = new Map<string, string>()
    if (!assigningTrip || !assignWindow) return map
    for (const slot of activeSlots) {
      if (slot.trip_id === assigningTrip.id) continue
      const r = parsePgRange(slot.during)
      if (r && rangesOverlap(assignWindow.startMs, assignWindow.endMs, r.startMs, r.endMs)) {
        map.set(slot.vehicle_id, slot.trip_route_name ?? 'another trip')
      }
    }
    return map
  }, [assigningTrip, assignWindow, activeSlots])

  const conflictingDriverIds = useMemo(() => {
    const map = new Map<string, string>()
    if (!assigningTrip || !assignWindow) return map
    for (const slot of activeSlots) {
      if (slot.trip_id === assigningTrip.id) continue
      const r = parsePgRange(slot.during)
      if (r && rangesOverlap(assignWindow.startMs, assignWindow.endMs, r.startMs, r.endMs)) {
        map.set(slot.driver_id, slot.trip_route_name ?? 'another trip')
      }
    }
    return map
  }, [assigningTrip, assignWindow, activeSlots])

  const eligibleVehicles = useMemo(() => vehicles.filter(v => v.status === 'active'), [vehicles])
  const eligibleDrivers = useMemo(() => drivers.filter(d => d.status === 'active'), [drivers])

  function openCreateModal() {
    setEditingTrip(null)
    setForm(blankForm)
    setFormError(null)
    setShowModal(true)
  }

  function openEditModal(t: TripBoardRow) {
    setEditingTrip(t)
    setForm({
      route_id: t.route_id ?? '',
      trip_type: t.trip_type as any,
      shift_name: t.shift_name ?? '',
      scheduled_departure_at: toDateTimeLocalValue(t.scheduled_departure_at),
      scheduled_arrival_at: toDateTimeLocalValue(t.scheduled_arrival_at),
      origin_label: t.origin_label ?? '',
      destination_label: t.destination_label ?? '',
      notes: t.notes ?? '',
    })
    setFormError(null)
    setShowModal(true)
  }

  async function saveTrip() {
    if (!profile) return
    setFormError(null)
    const depIso = fromDateTimeLocalValue(form.scheduled_departure_at)
    const arrIso = fromDateTimeLocalValue(form.scheduled_arrival_at)
    if (!depIso) {
      setFormError('Scheduled departure time is required.')
      return
    }
    if (arrIso && Date.parse(arrIso) <= Date.parse(depIso)) {
      setFormError('Scheduled arrival must be after scheduled departure.')
      return
    }

    setSaving(true)
    const payload = {
      company_id: profile.company.id,
      route_id: form.route_id || null,
      trip_type: form.trip_type,
      shift_name: form.shift_name.trim() || null,
      scheduled_departure_at: depIso,
      scheduled_arrival_at: arrIso,
      origin_label: form.origin_label.trim() || null,
      destination_label: form.destination_label.trim() || null,
      notes: form.notes.trim() || null,
    }

    const { error: saveErr } = editingTrip
      ? await supabase.from('trips').update(payload).eq('id', editingTrip.id)
      : await supabase.from('trips').insert({ ...payload, status: 'scheduled' })

    setSaving(false)
    if (saveErr) setFormError(saveErr.message)
    else {
      toast.success(editingTrip ? 'Trip updated' : 'Trip scheduled')
      setShowModal(false)
      load()
      if (editingTrip && selectedTrip?.id === editingTrip.id) openTripDetail(editingTrip.id)
    }
  }

  function openAssignModal(t: TripBoardRow) {
    setAssigningTrip(t)
    setAssignVehicle(t.trip_assignments?.vehicle_id ?? '')
    setAssignDriver(t.trip_assignments?.driver_id ?? '')
    setAssignError(null)
    setShowAssignModal(true)
  }

  async function assignVehicleDriver() {
    if (!assigningTrip || !assignVehicle || !assignDriver || !profile || !assignWindow) return
    setAssignError(null)

    if (assignWindow.endMs <= assignWindow.startMs) {
      setAssignError('Scheduled arrival must be after scheduled departure before assigning resources.')
      return
    }

    // Capacity validation against assigned trip_employees
    const chosenVehicle = vehicles.find(v => v.id === assignVehicle)
    const passengerCount = assigningTrip.trip_employees.filter(e => e.status !== 'cancelled').length
    if (chosenVehicle?.capacity != null && passengerCount > chosenVehicle.capacity) {
      setAssignError(
        `Capacity conflict: ${chosenVehicle.registration} has ${chosenVehicle.capacity} seats, but ${passengerCount} employees are assigned to this trip.`,
      )
      return
    }

    setSaving(true)
    const checkRes = await supabase.functions.invoke('assignment-checks', {
      body: {
        company_id: profile.company.id,
        vehicle_id: assignVehicle,
        driver_id: assignDriver,
        start_time: assignWindow.startIso,
        end_time: assignWindow.endIso,
        exclude_trip_id: assigningTrip.id,
      },
    })

    if (checkRes.error || checkRes.data?.error) {
      setAssignError(
        checkRes.data?.message ??
          checkRes.data?.error ??
          checkRes.error?.message ??
          'Assignment conflict detected',
      )
      setSaving(false)
      return
    }

    const { error: upErr } = await supabase.from('trip_assignments').upsert(
      {
        company_id: assigningTrip.company_id,
        trip_id: assigningTrip.id,
        vehicle_id: assignVehicle,
        driver_id: assignDriver,
        during: `[${assignWindow.startIso},${assignWindow.endIso})`,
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

    if (['draft', 'scheduled'].includes(assigningTrip.status)) {
      await supabase.from('trips').update({ status: 'assigned' }).eq('id', assigningTrip.id)
    }

    setSaving(false)
    toast.success('Vehicle and driver assigned')
    setShowAssignModal(false)
    load()
    if (selectedTrip?.id === assigningTrip.id) openTripDetail(assigningTrip.id)
  }

  async function transitionStatus(trip: TripBoardRow, nextStatus: 'scheduled' | 'awaiting_departure' | 'completed') {
    if (nextStatus === 'awaiting_departure') {
      // Log audited acknowledgement event via trip-events Edge Function
      const evRes = await supabase.functions.invoke('trip-events', {
        body: {
          trip_id: trip.id,
          event_type: 'note',
          event_source: 'admin_correction',
          occurred_at: new Date().toISOString(),
          notes: 'Trip assignment acknowledged and marked ready for departure',
        },
      })
      if (evRes.error || evRes.data?.error) {
        toast.error(evRes.data?.message ?? evRes.data?.error ?? evRes.error?.message ?? 'Failed to record acknowledgement')
        return
      }
    }

    const { error: updErr } = await supabase.from('trips').update({ status: nextStatus }).eq('id', trip.id)
    if (updErr) toast.error(updErr.message)
    else {
      toast.success(`Trip status → ${TRIP_STATUS_LABELS[nextStatus] ?? nextStatus}`)
      load()
      if (selectedTrip?.id === trip.id) openTripDetail(trip.id)
    }
  }

  function startRecordingEvent(type: 'departure' | 'arrival' | 'admin_correction') {
    setRecordingEvent(type)
    setEventOccurredAt(toDateTimeLocalValue(new Date().toISOString()))
    setEventNotes('')
    setCorrectionReason('')
  }

  async function submitEvent() {
    if (!selectedTrip) return
    if (recordingEvent === 'admin_correction' && !correctionReason.trim()) {
      toast.error('Please enter a correction reason (required for audit log).')
      return
    }
    const occurredIso = fromDateTimeLocalValue(eventOccurredAt) ?? new Date().toISOString()
    setSaving(true)
    const res = await supabase.functions.invoke('trip-events', {
      body: {
        trip_id: selectedTrip.id,
        event_type: recordingEvent,
        event_source: 'admin_correction',
        occurred_at: occurredIso,
        notes: eventNotes.trim() || null,
        correction_reason: correctionReason.trim() || null,
      },
    })
    setSaving(false)
    if (res.error || res.data?.error) {
      toast.error(res.data?.message ?? res.data?.error ?? res.error?.message ?? 'Failed to record event')
      return
    }
    toast.success(
      recordingEvent === 'departure'
        ? 'Actual departure recorded (scheduled time preserved)'
        : recordingEvent === 'arrival'
        ? 'Actual arrival recorded (scheduled time preserved)'
        : 'Admin correction logged',
    )
    setRecordingEvent(null)
    setEventNotes('')
    setCorrectionReason('')
    openTripDetail(selectedTrip.id)
    load()
  }

  async function confirmCancelTrip() {
    if (!cancellingTrip || !profile) return
    if (!cancelReason.trim()) {
      toast.error('A cancellation reason is required.')
      return
    }
    setSaving(true)
    const { error: tripErr } = await supabase
      .from('trips')
      .update({
        status: 'cancelled',
        cancellation_reason: cancelReason.trim(),
        cancelled_by: profile.member.user_id,
        cancelled_at: new Date().toISOString(),
      })
      .eq('id', cancellingTrip.id)

    if (tripErr) {
      toast.error(tripErr.message)
      setSaving(false)
      return
    }

    await supabase
      .from('trip_assignments')
      .update({ status: 'cancelled' })
      .eq('trip_id', cancellingTrip.id)
      .eq('status', 'active')

    setSaving(false)
    toast.success('Trip cancelled and vehicle/driver assignment released')
    const id = cancellingTrip.id
    setCancellingTrip(null)
    setCancelReason('')
    load()
    if (selectedTrip?.id === id) openTripDetail(id)
  }

  async function deleteDraftTrip(t: TripBoardRow) {
    if (t.status !== 'draft' || !confirm('Delete this draft trip?')) return
    const { error: delErr } = await supabase.from('trips').delete().eq('id', t.id)
    if (delErr) toast.error(delErr.message)
    else {
      toast.success('Draft trip deleted')
      if (selectedTrip?.id === t.id) {
        setShowDetailPanel(false)
        setSelectedTrip(null)
      }
      load()
    }
  }

  async function addEmployeeToTrip() {
    if (!selectedTrip || !profile || !addEmployeeId) return
    const cap = selectedTrip.trip_assignments?.vehicles?.capacity ?? null
    const activePassengers = tripEmployees.filter(te => te.status !== 'cancelled').length
    if (cap !== null && activePassengers >= cap) {
      toast.error(`Vehicle capacity (${cap} seats) reached. Cannot assign additional employees.`)
      return
    }
    setSaving(true)
    const { error: addErr } = await supabase.from('trip_employees').insert({
      company_id: profile.company.id,
      trip_id: selectedTrip.id,
      employee_id: addEmployeeId,
      status: 'assigned',
    })
    setSaving(false)
    if (addErr) toast.error(addErr.message)
    else {
      toast.success('Employee added to passenger manifest')
      setAddEmployeeId('')
      openTripDetail(selectedTrip.id)
      load()
    }
  }

  async function removeEmployeeFromTrip(rowId: string) {
    if (!selectedTrip) return
    const { error: delErr } = await supabase.from('trip_employees').delete().eq('id', rowId)
    if (delErr) toast.error(delErr.message)
    else {
      toast.success('Employee removed from trip')
      openTripDetail(selectedTrip.id)
      load()
    }
  }

  function resetFilters() {
    setDateFilter(dateKeyInTimeZone(new Date(), tz))
    setShiftFilter('')
    setRouteFilter('')
    setVehicleTypeFilter('')
    setVehicleFilter('')
    setDriverFilter('')
    setStatusFilter('')
    setSearch('')
  }

  if (!canView) {
    return <PermissionDeniedState area="Trips & Schedules" roleName={profile?.role.name} />
  }

  const assignedEmpIds = new Set(tripEmployees.map(te => te.employee_id))
  const availableEmployees = employees.filter(e => !assignedEmpIds.has(e.id))
  const selectedCap = selectedTrip?.trip_assignments?.vehicles?.capacity ?? null
  const activePassengerCount = tripEmployees.filter(te => te.status !== 'cancelled').length

  return (
    <div className="flex flex-col xl:flex-row gap-4 h-full">
      <div className={`flex flex-col ${showDetailPanel ? 'flex-1 min-w-0' : 'w-full'}`}>
        <PageHeader
          title="Trips Operations Board"
          subtitle={`${filtered.length} trips${dateFilter ? ` on ${dateFilter}` : ' (all dates)'} · ${tz}`}
          actions={(
            <div className="flex items-center gap-2">
              <button onClick={load} className="btn-secondary py-2 px-3 text-xs">
                <RefreshCw size={13} /> Refresh
              </button>
              {canManage && (
                <button className="btn-primary" onClick={openCreateModal}>
                  <Plus size={16} /> Schedule Trip
                </button>
              )}
            </div>
          )}
        />

        {error ? (
          <ErrorState message={error} onRetry={load} />
        ) : (
          <div className="card flex-1 flex flex-col">
            {/* 1-8. Full Operations Filters */}
            <div className="p-4 border-b border-gray-100 flex flex-wrap gap-2.5 items-center">
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  className="input w-auto py-1.5 text-xs"
                  value={dateFilter}
                  onChange={e => setDateFilter(e.target.value)}
                  aria-label="Filter by date"
                />
                {dateFilter ? (
                  <button className="btn-secondary py-1.5 px-2 text-xs" onClick={() => setDateFilter('')}>
                    All dates
                  </button>
                ) : (
                  <button
                    className="btn-secondary py-1.5 px-2 text-xs"
                    onClick={() => setDateFilter(dateKeyInTimeZone(new Date(), tz))}
                  >
                    Today
                  </button>
                )}
              </div>

              <select className="input w-auto py-1.5 text-xs" value={shiftFilter} onChange={e => setShiftFilter(e.target.value)} aria-label="Shift filter">
                <option value="">All shifts</option>
                {availableShifts.map(s => <option key={s} value={s}>{s}</option>)}
              </select>

              <select className="input w-auto py-1.5 text-xs" value={routeFilter} onChange={e => setRouteFilter(e.target.value)} aria-label="Route filter">
                <option value="">All routes</option>
                {routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>

              <select className="input w-auto py-1.5 text-xs" value={vehicleTypeFilter} onChange={e => setVehicleTypeFilter(e.target.value as any)} aria-label="Vehicle type filter">
                <option value="">All types</option>
                <option value="bus">Bus</option>
                <option value="cab">Cab</option>
              </select>

              <select className="input w-auto py-1.5 text-xs" value={vehicleFilter} onChange={e => setVehicleFilter(e.target.value)} aria-label="Vehicle filter">
                <option value="">All vehicles</option>
                {vehicles.map(v => <option key={v.id} value={v.id}>{v.registration}</option>)}
              </select>

              <select className="input w-auto py-1.5 text-xs" value={driverFilter} onChange={e => setDriverFilter(e.target.value)} aria-label="Driver filter">
                <option value="">All drivers</option>
                {drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>

              <select className="input w-auto py-1.5 text-xs" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Trip status filter">
                <option value="">All statuses</option>
                <option value="delayed">Delayed / Overdue</option>
                {Object.entries(TRIP_STATUS_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>

              <div className="relative flex-1 min-w-[170px] max-w-xs">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  className="input pl-8 py-1.5 text-xs"
                  placeholder="Search route, vehicle, driver…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>

              <button onClick={resetFilters} className="btn-secondary py-1.5 px-2.5 text-xs">
                <RotateCcw size={12} /> Reset
              </button>
            </div>

            {loading ? (
              <div className="flex justify-center py-16"><LoadingSpinner /></div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<Calendar size={48} />}
                title="No trips found"
                description={dateFilter ? `No trips scheduled for ${dateFilter} matching your filters.` : 'Create a trip to begin scheduling operations.'}
                action={canManage ? <button className="btn-primary" onClick={openCreateModal}><Plus size={16} /> Schedule Trip</button> : undefined}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-3 py-3 text-left">Type</th>
                      <th className="px-3 py-3 text-left">Route</th>
                      <th className="px-3 py-3 text-left">Sched. Dep.</th>
                      <th className="px-3 py-3 text-left">Actual Dep.</th>
                      <th className="px-3 py-3 text-left">Sched. Arr.</th>
                      <th className="px-3 py-3 text-left">Actual Arr.</th>
                      <th className="px-3 py-3 text-left">Vehicle</th>
                      <th className="px-3 py-3 text-left">Driver</th>
                      <th className="px-3 py-3 text-left">Pax</th>
                      <th className="px-3 py-3 text-left">Status</th>
                      <th className="px-3 py-3 text-left">Delay</th>
                      <th className="px-3 py-3 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filtered.map(t => {
                      const depEv = t.trip_events.find(e => e.event_type === 'departure')
                      const arrEv = t.trip_events.find(e => e.event_type === 'arrival')
                      const veh = t.trip_assignments?.vehicles
                      const drv = t.trip_assignments?.drivers
                      const pax = t.trip_employees.filter(e => e.status !== 'cancelled').length
                      const delay = computeTripDelayBadge(t, thresholds)

                      return (
                        <tr
                          key={t.id}
                          onClick={() => openTripDetail(t.id)}
                          className={`hover:bg-gray-50 cursor-pointer ${
                            selectedTrip?.id === t.id ? 'bg-blue-50' : ''
                          }`}
                        >
                          <td className="px-3 py-3 capitalize text-gray-600 whitespace-nowrap">
                            {t.trip_type.replace('_', ' ')}
                          </td>
                          <td className="px-3 py-3">
                            <p className="font-medium text-gray-900 text-sm">
                              {t.routes?.name ?? t.origin_label ?? 'Ad-hoc Trip'}
                            </p>
                            <p className="text-[11px] text-gray-400">
                              {t.shift_name ?? '—'}{t.routes?.code ? ` · ${t.routes.code}` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-gray-700 whitespace-nowrap">
                            {formatDateTimeInZone(t.scheduled_departure_at, tz)}
                          </td>
                          <td className="px-3 py-3 font-medium text-gray-900 whitespace-nowrap">
                            {depEv ? formatTimeInZone(depEv.occurred_at, tz) : <span className="text-gray-400 font-normal">—</span>}
                          </td>
                          <td className="px-3 py-3 text-gray-700 whitespace-nowrap">
                            {formatDateTimeInZone(t.scheduled_arrival_at, tz)}
                          </td>
                          <td className="px-3 py-3 font-medium text-gray-900 whitespace-nowrap">
                            {arrEv ? formatTimeInZone(arrEv.occurred_at, tz) : <span className="text-gray-400 font-normal">—</span>}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {veh ? (
                              <div>
                                <span className="font-mono font-medium text-gray-900">{veh.registration}</span>
                                <p className="text-[10px] uppercase text-gray-400">{veh.vehicle_type}</p>
                              </div>
                            ) : (
                              <span className="text-amber-600 font-medium">Unassigned</span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-gray-700 whitespace-nowrap">
                            {drv?.name ?? <span className="text-gray-400">—</span>}
                          </td>
                          <td className="px-3 py-3 text-gray-700 whitespace-nowrap">
                            {pax}{veh?.capacity ? `/${veh.capacity}` : ''}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={TRIP_STATUS_BADGE[t.status] ?? 'badge-inactive'}>
                              {TRIP_STATUS_LABELS[t.status] ?? t.status.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={delay.badgeClass}>{delay.label}</span>
                          </td>
                          <td className="px-3 py-3" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center gap-1 flex-wrap">
                              {canManage && t.status === 'draft' && (
                                <button className="btn-secondary py-1 px-2 text-[11px]" onClick={() => transitionStatus(t, 'scheduled')}>
                                  Schedule
                                </button>
                              )}
                              {canManage && ['draft', 'scheduled', 'assigned'].includes(t.status) && (
                                <button className="btn-secondary py-1 px-2 text-[11px]" onClick={() => openAssignModal(t)}>
                                  {t.trip_assignments ? 'Reassign' : 'Assign'}
                                </button>
                              )}
                              {canManage && t.status === 'assigned' && (
                                <button className="btn-secondary py-1 px-2 text-[11px]" onClick={() => transitionStatus(t, 'awaiting_departure')}>
                                  Acknowledge
                                </button>
                              )}
                              {canManage && t.status === 'arrived' && (
                                <button className="btn-primary py-1 px-2 text-[11px]" onClick={() => transitionStatus(t, 'completed')}>
                                  Complete
                                </button>
                              )}
                              {canManage && ['draft', 'scheduled', 'assigned'].includes(t.status) && (
                                <button className="p-1 rounded text-gray-400 hover:text-gray-700" onClick={() => openEditModal(t)} title="Edit trip">
                                  <Edit2 size={13} />
                                </button>
                              )}
                              {canManage && t.status === 'draft' && (
                                <button className="p-1 rounded text-gray-400 hover:text-red-600" onClick={() => deleteDraftTrip(t)} title="Delete draft">
                                  <Trash2 size={13} />
                                </button>
                              )}
                              {canManage && !['completed', 'cancelled'].includes(t.status) && (
                                <button
                                  className="btn-secondary py-1 px-2 text-[11px] text-red-600"
                                  onClick={() => { setCancellingTrip(t); setCancelReason('') }}
                                >
                                  Cancel
                                </button>
                              )}
                              <button className="p-1 rounded text-gray-400 hover:text-brand-600" onClick={() => openTripDetail(t.id)} title="Open details">
                                <ChevronRight size={14} />
                              </button>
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
        )}
      </div>

      {/* Trip Details Side Panel */}
      {showDetailPanel && (
        <div className="w-full xl:w-[440px] shrink-0 flex flex-col card overflow-hidden max-h-[820px]">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-gray-50">
            <h2 className="text-sm font-semibold text-gray-800">Trip Operations Detail</h2>
            <button
              onClick={() => {
                setShowDetailPanel(false)
                setSelectedTrip(null)
                if (searchParams.has('tripId')) {
                  searchParams.delete('tripId')
                  setSearchParams(searchParams)
                }
              }}
              className="text-gray-400 hover:text-gray-600"
            >
              <X size={18} />
            </button>
          </div>

          {detailLoading ? (
            <div className="flex justify-center py-12"><LoadingSpinner /></div>
          ) : selectedTrip ? (
            <>
              {/* Header & Tabs */}
              <div className="px-4 py-3 border-b border-gray-100 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-gray-900">
                      {selectedTrip.routes?.name ?? selectedTrip.origin_label ?? 'Ad-hoc Trip'}
                    </p>
                    <p className="text-xs text-gray-500">
                      {selectedTrip.shift_name ? `${selectedTrip.shift_name} · ` : ''}
                      {selectedTrip.trip_type.replace('_', ' ')}
                    </p>
                  </div>
                  <span className={TRIP_STATUS_BADGE[selectedTrip.status] ?? 'badge-inactive'}>
                    {TRIP_STATUS_LABELS[selectedTrip.status] ?? selectedTrip.status.replace(/_/g, ' ')}
                  </span>
                </div>

                {selectedTrip.status === 'cancelled' && selectedTrip.cancellation_reason && (
                  <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                    <strong>Cancelled:</strong> {selectedTrip.cancellation_reason}
                  </div>
                )}

                <div className="flex gap-4 border-t border-gray-100 pt-2 text-xs font-medium">
                  {([
                    { id: 'overview', label: 'Assignment & Route' },
                    { id: 'passengers', label: `Passengers (${activePassengerCount})` },
                    { id: 'timeline', label: `Events, GPS & Alerts (${tripEvents.length})` },
                  ] as const).map(tab => (
                    <button
                      key={tab.id}
                      onClick={() => setDetailTab(tab.id)}
                      className={`pb-1 border-b-2 transition ${
                        detailTab === tab.id
                          ? 'border-brand-600 text-brand-600'
                          : 'border-transparent text-gray-500 hover:text-gray-800'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                {detailTab === 'overview' && (
                  <>
                    {/* Assigned Driver & Vehicle */}
                    <div className="p-3 bg-gray-50 rounded-lg space-y-1.5">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px]">
                          Assigned Vehicle &amp; Driver
                        </p>
                        {selectedTrip.status === 'in_progress' && canViewTracking && (
                          <button onClick={() => navigate('/live-tracking')} className="text-brand-600 hover:underline inline-flex items-center gap-1">
                            <Navigation size={11} /> Live Map
                          </button>
                        )}
                      </div>
                      {selectedTrip.trip_assignments ? (
                        <div className="space-y-1">
                          <p className="text-gray-900 font-mono font-semibold">
                            🚌 {selectedTrip.trip_assignments.vehicles?.registration ?? '—'}
                            {selectedTrip.trip_assignments.vehicles?.capacity != null && (
                              <span className="font-sans font-normal text-gray-500 ml-1.5">
                                ({selectedTrip.trip_assignments.vehicles.capacity} seats)
                              </span>
                            )}
                          </p>
                          <p className="text-gray-800">
                            👤 {selectedTrip.trip_assignments.drivers?.name ?? '—'}
                            {canViewDriverContact && selectedTrip.trip_assignments.drivers?.phone && (
                              <span className="text-gray-500 ml-1.5">· {selectedTrip.trip_assignments.drivers.phone}</span>
                            )}
                          </p>
                        </div>
                      ) : (
                        <p className="text-amber-700">No vehicle or driver assigned yet.</p>
                      )}
                    </div>

                    {/* Scheduled vs Actual Event Times */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-3 bg-blue-50 rounded-lg space-y-1">
                        <p className="text-blue-700 font-semibold">Scheduled ({tz})</p>
                        <p className="text-gray-800">Dep: {formatDateTimeInZone(selectedTrip.scheduled_departure_at, tz)}</p>
                        <p className="text-gray-800">Arr: {formatDateTimeInZone(selectedTrip.scheduled_arrival_at, tz)}</p>
                      </div>
                      <div className="p-3 bg-green-50 rounded-lg space-y-1">
                        <p className="text-green-700 font-semibold">Actual Events</p>
                        {(() => {
                          const dep = tripEvents.find(e => e.event_type === 'departure')
                          const arr = tripEvents.find(e => e.event_type === 'arrival')
                          return (
                            <>
                              <p className="text-gray-800">Dep: {dep ? formatDateTimeInZone(dep.occurred_at, tz) : 'Not recorded'}</p>
                              <p className="text-gray-800">Arr: {arr ? formatDateTimeInZone(arr.occurred_at, tz) : 'Not recorded'}</p>
                            </>
                          )
                        })()}
                      </div>
                    </div>

                    {/* Secure Backend Event & Correction Controls */}
                    {canManage && selectedTrip.status !== 'cancelled' && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-2">
                          {selectedTrip.status !== 'completed' && !tripEvents.find(e => e.event_type === 'departure') && (
                            <button className="btn-secondary py-1.5 px-3 text-xs flex-1" onClick={() => startRecordingEvent('departure')}>
                              Record Departure
                            </button>
                          )}
                          {selectedTrip.status !== 'completed' && tripEvents.find(e => e.event_type === 'departure') && !tripEvents.find(e => e.event_type === 'arrival') && (
                            <button className="btn-primary py-1.5 px-3 text-xs flex-1" onClick={() => startRecordingEvent('arrival')}>
                              Record Arrival
                            </button>
                          )}
                          {selectedTrip.status === 'arrived' && (
                            <button className="btn-primary py-1.5 px-3 text-xs" onClick={() => transitionStatus(selectedTrip, 'completed')}>
                              <CheckCircle size={12} /> Complete
                            </button>
                          )}
                          <button className="btn-secondary py-1.5 px-3 text-xs" onClick={() => startRecordingEvent('admin_correction')}>
                            Admin Correction
                          </button>
                        </div>

                        {recordingEvent && (
                          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                            <p className="font-semibold text-amber-900 capitalize">
                              {recordingEvent.replace('_', ' ')} (Audited via trip-events)
                            </p>
                            <div>
                              <label className="text-[11px] font-medium text-amber-800 block mb-0.5">Event Timestamp</label>
                              <input type="datetime-local" className="input text-xs py-1" value={eventOccurredAt} onChange={e => setEventOccurredAt(e.target.value)} />
                            </div>
                            {recordingEvent === 'admin_correction' && (
                              <div>
                                <label className="text-[11px] font-medium text-amber-800 block mb-0.5">Correction Reason *</label>
                                <input className="input text-xs py-1" placeholder="Mandatory audit reason…" value={correctionReason} onChange={e => setCorrectionReason(e.target.value)} />
                              </div>
                            )}
                            <textarea className="input text-xs" rows={2} placeholder="Optional note…" value={eventNotes} onChange={e => setEventNotes(e.target.value)} />
                            <div className="flex gap-2">
                              <button className="btn-secondary py-1 px-3 text-xs" onClick={() => setRecordingEvent(null)}>Cancel</button>
                              <button className="btn-primary py-1 px-3 text-xs" disabled={saving} onClick={submitEvent}>
                                {saving ? <LoadingSpinner size="sm" /> : null} Confirm
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Route & Stops */}
                    <div className="space-y-2">
                      <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] flex items-center gap-1">
                        <MapPin size={12} /> Route &amp; Ordered Stops
                      </p>
                      {!selectedTrip.routes ? (
                        <p className="text-gray-400">No route attached to this trip.</p>
                      ) : tripStops.length === 0 ? (
                        <p className="text-gray-400">Route {selectedTrip.routes.name} has no stops configured.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {tripStops.map(s => (
                            <div key={s.id} className="flex items-center gap-2 p-2 bg-gray-50 rounded">
                              <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0">
                                {s.sequence_order}
                              </span>
                              <div className="flex-1 min-w-0">
                                <p className="font-medium text-gray-800 truncate">{s.name}</p>
                                {s.address && <p className="text-gray-400 truncate">{s.address}</p>}
                              </div>
                              {s.planned_arrival_offset_minutes != null && (
                                <span className="text-gray-500 shrink-0">+{s.planned_arrival_offset_minutes}m</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}

                {detailTab === 'passengers' && (
                  !canViewEmployees ? (
                    <div className="p-6 text-center text-gray-400 space-y-2">
                      <ShieldAlert size={24} className="mx-auto text-gray-300" />
                      <p>You do not have permission to view employee passenger details.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold text-gray-600 uppercase tracking-wider text-[11px] flex items-center gap-1">
                          <Users size={12} />
                          Passenger Manifest ({activePassengerCount}{selectedCap != null ? ` / ${selectedCap} seats` : ''})
                        </p>
                      </div>

                      {canManage && !['completed', 'cancelled'].includes(selectedTrip.status) && availableEmployees.length > 0 && (
                        <div className="flex gap-1.5">
                          <select className="input text-xs py-1 flex-1" value={addEmployeeId} onChange={e => setAddEmployeeId(e.target.value)}>
                            <option value="">— Add employee to trip —</option>
                            {availableEmployees.map(emp => (
                              <option key={emp.id} value={emp.id}>
                                {emp.name}{emp.employee_ref ? ` (${emp.employee_ref})` : ''}
                              </option>
                            ))}
                          </select>
                          <button className="btn-secondary py-1 px-2 text-xs shrink-0" disabled={!addEmployeeId || saving} onClick={addEmployeeToTrip}>
                            <UserPlus size={13} /> Add
                          </button>
                        </div>
                      )}

                      {tripEmployees.length === 0 ? (
                        <p className="text-gray-400 py-4 text-center">No employees assigned to this trip.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {tripEmployees.map(te => (
                            <div key={te.id} className="flex items-center justify-between p-2 bg-gray-50 rounded">
                              <div>
                                <p className="font-medium text-gray-900">
                                  {te.employees?.name ?? 'Employee'}
                                  {te.employees?.employee_ref && <span className="text-gray-400 ml-1">({te.employees.employee_ref})</span>}
                                </p>
                                {te.employees?.phone && <p className="text-gray-400">{te.employees.phone}</p>}
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="badge-inactive">{te.status}</span>
                                {canManage && !['completed', 'cancelled'].includes(selectedTrip.status) && (
                                  <button onClick={() => removeEmployeeFromTrip(te.id)} className="text-gray-400 hover:text-red-600" title="Remove">
                                    <X size={13} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                )}

                {detailTab === 'timeline' && (
                  <div className="space-y-4">
                    {/* Related Alerts */}
                    <div>
                      <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-2 flex items-center gap-1">
                        <AlertTriangle size={12} /> Related Alerts ({tripAlerts.length})
                      </p>
                      {tripAlerts.length === 0 ? (
                        <p className="text-gray-400">No alerts associated with this trip.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {tripAlerts.map(a => (
                            <div key={a.id} className="p-2.5 rounded bg-gray-50 border border-gray-100 flex items-center justify-between gap-2">
                              <div>
                                <p className="font-semibold text-gray-900">{a.title}</p>
                                <p className="text-gray-500">{a.description ?? a.alert_type.replace(/_/g, ' ')}</p>
                              </div>
                              <span className={a.status === 'open' ? 'badge-danger' : 'badge-inactive'}>
                                {a.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Trip Events Timeline */}
                    <div>
                      <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-2 flex items-center gap-1">
                        <Clock size={12} /> Trip Event Timeline ({tripEvents.length})
                      </p>
                      {tripEvents.length === 0 ? (
                        <p className="text-gray-400">No events recorded yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {tripEvents.map(ev => (
                            <div key={ev.id} className="p-2.5 rounded bg-gray-50">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-gray-900 capitalize">{ev.event_type.replace(/_/g, ' ')}</span>
                                <span className="text-gray-400">{formatDateTimeInZone(ev.occurred_at, tz)}</span>
                              </div>
                              <p className="text-gray-500 capitalize">Source: {ev.event_source.replace(/_/g, ' ')}</p>
                              {ev.notes && <p className="text-gray-700 italic mt-0.5">"{ev.notes}"</p>}
                              {ev.correction_reason && <p className="text-orange-700 mt-0.5">Reason: {ev.correction_reason}</p>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* GPS History */}
                    <div>
                      <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-2">
                        Trip GPS History ({tripGpsPoints.length})
                      </p>
                      {tripGpsPoints.length === 0 ? (
                        <p className="text-gray-400">No historical GPS points recorded for this trip.</p>
                      ) : (
                        <div className="max-h-56 overflow-y-auto border border-gray-100 rounded">
                          <table className="w-full text-[11px]">
                            <thead className="bg-gray-50 text-gray-400 sticky top-0">
                              <tr>
                                <th className="px-2 py-1.5 text-left">Captured</th>
                                <th className="px-2 py-1.5 text-left">Coords</th>
                                <th className="px-2 py-1.5 text-left">Speed</th>
                                <th className="px-2 py-1.5 text-left">Type</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                              {tripGpsPoints.map(pt => (
                                <tr key={pt.id}>
                                  <td className="px-2 py-1 text-gray-700">{formatTimeInZone(pt.captured_at, tz)}</td>
                                  <td className="px-2 py-1 font-mono text-gray-600">{pt.latitude.toFixed(4)}, {pt.longitude.toFixed(4)}</td>
                                  <td className="px-2 py-1 text-gray-500">{pt.speed_kmh != null ? `${pt.speed_kmh} km/h` : '—'}</td>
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
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* Schedule / Edit Trip Modal */}
      <Modal open={showModal} onClose={() => setShowModal(false)} title={editingTrip ? 'Edit Trip' : 'Schedule Trip'} size="lg">
        <div className="space-y-4">
          {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{formError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Route</label>
              <select className="input" value={form.route_id} onChange={e => setForm(f => ({ ...f, route_id: e.target.value }))}>
                <option value="">— No route —</option>
                {routes.filter(r => r.status === 'active').map(r => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Trip Type</label>
              <select className="input" value={form.trip_type} onChange={e => setForm(f => ({ ...f, trip_type: e.target.value as any }))}>
                <option value="one_way">One Way</option>
                <option value="return">Return</option>
                <option value="ad_hoc">Ad Hoc</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label">Shift Name</label>
            <input className="input" value={form.shift_name} onChange={e => setForm(f => ({ ...f, shift_name: e.target.value }))} placeholder="Morning, Evening…" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Scheduled Departure *</label>
              <input type="datetime-local" className="input" value={form.scheduled_departure_at} onChange={e => setForm(f => ({ ...f, scheduled_departure_at: e.target.value }))} />
            </div>
            <div>
              <label className="label">Scheduled Arrival</label>
              <input type="datetime-local" className="input" value={form.scheduled_arrival_at} onChange={e => setForm(f => ({ ...f, scheduled_arrival_at: e.target.value }))} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label">Origin</label><input className="input" value={form.origin_label} onChange={e => setForm(f => ({ ...f, origin_label: e.target.value }))} /></div>
            <div><label className="label">Destination</label><input className="input" value={form.destination_label} onChange={e => setForm(f => ({ ...f, destination_label: e.target.value }))} /></div>
          </div>
          <div><label className="label">Notes</label><textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={saveTrip} disabled={saving}>
              {saving ? <LoadingSpinner size="sm" /> : null} {editingTrip ? 'Save Changes' : 'Schedule Trip'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Assignment Modal with Availability, Capacity & Overlap Checking */}
      <Modal open={showAssignModal} onClose={() => setShowAssignModal(false)} title="Assign Vehicle & Driver">
        {assigningTrip && (
          <div className="space-y-4">
            <div className="p-3 bg-gray-50 rounded-lg text-xs text-gray-600 space-y-0.5">
              <p className="font-semibold text-gray-900">{assigningTrip.routes?.name ?? 'Ad-hoc Trip'}</p>
              <p>
                Window: {formatDateTimeInZone(assigningTrip.scheduled_departure_at, tz)} →{' '}
                {formatTimeInZone(assigningTrip.scheduled_arrival_at, tz)}
              </p>
              <p>
                Assigned passengers: <strong>{assigningTrip.trip_employees.filter(e => e.status !== 'cancelled').length}</strong>
              </p>
            </div>

            {assignError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                {assignError}
              </div>
            )}

            <div>
              <label className="label">Eligible Vehicle *</label>
              <select className="input" value={assignVehicle} onChange={e => setAssignVehicle(e.target.value)}>
                <option value="">— Select active vehicle —</option>
                {eligibleVehicles.map(v => {
                  const conflictRoute = conflictingVehicleIds.get(v.id)
                  return (
                    <option key={v.id} value={v.id}>
                      {v.registration}
                      {v.fleet_number ? ` (${v.fleet_number})` : ''}
                      {v.capacity != null ? ` · ${v.capacity} seats` : ''}
                      {conflictRoute ? ` [Conflict: ${conflictRoute}]` : ''}
                    </option>
                  )
                })}
              </select>
              {assignVehicle && conflictingVehicleIds.has(assignVehicle) && (
                <p className="text-xs text-red-600 mt-1">
                  This vehicle overlaps with {conflictingVehicleIds.get(assignVehicle)} in this window.
                </p>
              )}
            </div>

            <div>
              <label className="label">Eligible Driver *</label>
              <select className="input" value={assignDriver} onChange={e => setAssignDriver(e.target.value)}>
                <option value="">— Select active driver —</option>
                {eligibleDrivers.map(d => {
                  const conflictRoute = conflictingDriverIds.get(d.id)
                  return (
                    <option key={d.id} value={d.id}>
                      {d.name}{conflictRoute ? ` [Conflict: ${conflictRoute}]` : ''}
                    </option>
                  )
                })}
              </select>
              {assignDriver && conflictingDriverIds.has(assignDriver) && (
                <p className="text-xs text-red-600 mt-1">
                  This driver overlaps with {conflictingDriverIds.get(assignDriver)} in this window.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button className="btn-secondary" onClick={() => setShowAssignModal(false)}>Cancel</button>
              <button
                className="btn-primary"
                onClick={assignVehicleDriver}
                disabled={saving || !assignVehicle || !assignDriver}
              >
                {saving ? <LoadingSpinner size="sm" /> : null} Validate &amp; Assign
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Cancel Trip Modal */}
      <Modal open={Boolean(cancellingTrip)} onClose={() => setCancellingTrip(null)} title="Cancel Trip">
        {cancellingTrip && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              Cancelling <strong>{cancellingTrip.routes?.name ?? cancellingTrip.origin_label ?? 'this trip'}</strong> will release its vehicle and driver assignment window.
            </p>
            <div>
              <label className="label">Cancellation Reason *</label>
              <textarea
                className="input"
                rows={3}
                placeholder="Mandatory reason for audit log…"
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button className="btn-secondary" onClick={() => setCancellingTrip(null)}>Keep Trip</button>
              <button className="btn-danger" onClick={confirmCancelTrip} disabled={saving || !cancelReason.trim()}>
                {saving ? <LoadingSpinner size="sm" /> : null} Confirm Cancellation
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
