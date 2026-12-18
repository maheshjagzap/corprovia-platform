import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Alert, FleetFreshness, GpsFreshnessState } from '@/lib/types'
import { dateKeyInTimeZone, dayRangeUtcInTimeZone } from '@/lib/time'
import { computeFreshnessState } from '@/features/live-tracking/stopDetection'

export interface DashboardSummary {
  totalVehicles: number
  availableVehicles: number
  vehiclesOnTrips: number
  activeTrips: number
  completedTripsToday: number
  delayedTrips: number
  openCriticalAlerts: number
  openAlertsTotal: number
  liveGpsVehicles: number
  delayedGpsVehicles: number
  staleGpsVehicles: number
  unavailableGpsVehicles: number
}

export interface TodayTripRow {
  id: string
  routeName: string | null
  routeCode: string | null
  originLabel: string | null
  destinationLabel: string | null
  shiftName: string | null
  tripType: string
  status: string
  isDelayed: boolean
  scheduledDepartureAt: string | null
  scheduledArrivalAt: string | null
  actualDepartureAt: string | null
  actualArrivalAt: string | null
  vehicleId: string | null
  vehicleRegistration: string | null
  vehicleFleetNumber: string | null
  vehicleType: string | null
  driverName: string | null
  hasAssignment: boolean
}

export interface AttentionItem {
  id: string
  category:
    | 'approaching_departure'
    | 'overdue_departure'
    | 'delayed_arrival'
    | 'stale_gps'
    | 'unassigned_trip'
    | 'assignment_conflict'
  severity: 'critical' | 'warning' | 'info'
  title: string
  detail: string
  timestamp: string | null
  linkTo: string
}

export interface DashboardThresholds {
  liveToleranceSeconds: number
  delayedGraceSeconds: number
  staleThresholdSeconds: number
  departureOverdueGraceMinutes: number
  arrivalOverdueThresholdMinutes: number
}

export interface DashboardOperationsData {
  companyDate: string
  timezone: string
  thresholds: DashboardThresholds
  summary: DashboardSummary
  todayTrips: TodayTripRow[]
  fleetPositions: FleetFreshness[]
  attentionItems: AttentionItem[]
  setupState: {
    hasVehicles: boolean
    hasRoutes: boolean
    hasTripsToday: boolean
    routeCount: number
  }
  lastRefreshedAt: string | null
}

export function useDashboardOperations() {
  const { profile, demoMode } = useAuth()
  const [data, setData] = useState<DashboardOperationsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchOperations = useCallback(async (isInitial = false) => {
    if (!profile) return
    if (isInitial) setLoading(true)
    else setRefreshing(true)
    setError(null)

    try {
      const companyId = profile.company.id
      const timezone = profile.company.timezone || 'UTC'
      const now = new Date()
      const nowMs = now.getTime()
      const companyDate = dateKeyInTimeZone(now, timezone)
      const { startIso, endIso } = dayRangeUtcInTimeZone(companyDate, timezone)

      const [
        settingsRes,
        vehiclesRes,
        routesCountRes,
        todayTripsRes,
        activeTripsRes,
        alertsRes,
        freshnessRes,
      ] = await Promise.all([
        supabase
          .from('company_settings')
          .select(
            'gps_live_tolerance_seconds, gps_delayed_grace_seconds, gps_stale_threshold_seconds, departure_overdue_grace_minutes, arrival_overdue_threshold_minutes',
          )
          .eq('company_id', companyId)
          .maybeSingle(),
        supabase
          .from('vehicles')
          .select('id, registration, fleet_number, vehicle_type, status')
          .eq('company_id', companyId),
        supabase
          .from('routes')
          .select('id', { count: 'exact', head: true })
          .eq('company_id', companyId),
        supabase
          .from('trips')
          .select(`
            id, status, trip_type, shift_name, is_delayed,
            origin_label, destination_label,
            scheduled_departure_at, scheduled_arrival_at,
            routes(name, code),
            trip_assignments(
              id, vehicle_id, driver_id, status,
              vehicles(id, registration, fleet_number, vehicle_type),
              drivers(id, name)
            ),
            trip_events(event_type, occurred_at)
          `)
          .eq('company_id', companyId)
          .gte('scheduled_departure_at', startIso)
          .lte('scheduled_departure_at', endIso)
          .order('scheduled_departure_at', { ascending: true })
          .limit(200),
        supabase
          .from('trips')
          .select(`
            id, status, is_delayed, scheduled_departure_at, scheduled_arrival_at,
            routes(name),
            trip_assignments(
              id, vehicle_id, driver_id, status,
              vehicles(id, registration)
            )
          `)
          .eq('company_id', companyId)
          .in('status', ['scheduled', 'assigned', 'awaiting_departure', 'in_progress', 'arrived']),
        supabase
          .from('alerts')
          .select('*')
          .eq('company_id', companyId)
          .eq('status', 'open')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('fleet_freshness')
          .select('*')
          .eq('company_id', companyId),
      ])

      const firstErr =
        settingsRes.error ||
        vehiclesRes.error ||
        routesCountRes.error ||
        todayTripsRes.error ||
        activeTripsRes.error ||
        alertsRes.error ||
        freshnessRes.error
      if (firstErr) throw new Error(firstErr.message)

      const thresholds: DashboardThresholds = {
        liveToleranceSeconds: settingsRes.data?.gps_live_tolerance_seconds ?? 90,
        delayedGraceSeconds: settingsRes.data?.gps_delayed_grace_seconds ?? 120,
        staleThresholdSeconds: settingsRes.data?.gps_stale_threshold_seconds ?? 300,
        departureOverdueGraceMinutes: settingsRes.data?.departure_overdue_grace_minutes ?? 10,
        arrivalOverdueThresholdMinutes: settingsRes.data?.arrival_overdue_threshold_minutes ?? 15,
      }

      const allVehicles = vehiclesRes.data ?? []
      const nonDeactivatedVehicles = allVehicles.filter(v => v.status !== 'inactive')
      const activeVehicles = allVehicles.filter(v => v.status === 'active')

      // Track vehicles currently on an in_progress trip
      const vehiclesOnTripIds = new Set<string>()
      const activeTripList = (activeTripsRes.data ?? []) as any[]
      for (const t of activeTripList) {
        if (t.status !== 'in_progress') continue
        const assign = Array.isArray(t.trip_assignments) ? t.trip_assignments[0] : t.trip_assignments
        if (assign && assign.status === 'active' && assign.vehicle_id) {
          vehiclesOnTripIds.add(assign.vehicle_id)
        }
      }

      const availableVehicles = activeVehicles.filter(v => !vehiclesOnTripIds.has(v.id)).length

      // GPS Freshness counts aligned with company_settings
      const freshnessRows = ((freshnessRes.data ?? []) as FleetFreshness[]).map(row => {
        const hasCoords = row.latitude != null && row.longitude != null
        const computed = computeFreshnessState(
          row.last_captured_at,
          Boolean(row.is_backfilled),
          hasCoords,
          {
            liveToleranceSeconds: thresholds.liveToleranceSeconds,
            delayedGraceSeconds: thresholds.delayedGraceSeconds,
            staleThresholdSeconds: thresholds.staleThresholdSeconds,
            stopGeofenceRadiusMeters: 150,
            stopDwellSeconds: 60,
          },
          nowMs,
        )
        const state: GpsFreshnessState = hasCoords ? (row.freshness_state ?? computed.freshness) : 'unavailable'
        return { ...row, freshness_state: state, age_seconds: row.age_seconds ?? computed.ageSeconds }
      })

      const positionedVehicleIds = new Set<string>()
      let liveGps = 0
      let delayedGps = 0
      let staleGps = 0
      let unavailableGps = 0

      for (const f of freshnessRows) {
        if (f.vehicle_id) positionedVehicleIds.add(f.vehicle_id)
        if (f.freshness_state === 'live') liveGps++
        else if (f.freshness_state === 'delayed_update') delayedGps++
        else if (f.freshness_state === 'stale') staleGps++
        else unavailableGps++
      }
      for (const v of nonDeactivatedVehicles) {
        if (!positionedVehicleIds.has(v.id)) unavailableGps++
      }

      // Normalize today's trips
      const todayTrips: TodayTripRow[] = ((todayTripsRes.data ?? []) as any[]).map(t => {
        const assign = Array.isArray(t.trip_assignments) ? t.trip_assignments[0] : t.trip_assignments
        const activeAssign = assign && assign.status === 'active' ? assign : null
        const events = Array.isArray(t.trip_events) ? t.trip_events : []
        const depEvent = events.find((e: any) => e.event_type === 'departure')
        const arrEvent = events.find((e: any) => e.event_type === 'arrival')

        return {
          id: t.id,
          routeName: t.routes?.name ?? null,
          routeCode: t.routes?.code ?? null,
          originLabel: t.origin_label ?? null,
          destinationLabel: t.destination_label ?? null,
          shiftName: t.shift_name ?? null,
          tripType: t.trip_type,
          status: t.status,
          isDelayed: Boolean(t.is_delayed),
          scheduledDepartureAt: t.scheduled_departure_at ?? null,
          scheduledArrivalAt: t.scheduled_arrival_at ?? null,
          actualDepartureAt: depEvent?.occurred_at ?? null,
          actualArrivalAt: arrEvent?.occurred_at ?? null,
          vehicleId: activeAssign?.vehicles?.id ?? activeAssign?.vehicle_id ?? null,
          vehicleRegistration: activeAssign?.vehicles?.registration ?? null,
          vehicleFleetNumber: activeAssign?.vehicles?.fleet_number ?? null,
          vehicleType: activeAssign?.vehicles?.vehicle_type ?? null,
          driverName: activeAssign?.drivers?.name ?? null,
          hasAssignment: Boolean(activeAssign),
        }
      })

      const openAlerts = (alertsRes.data ?? []) as Alert[]
      const openCriticalAlerts = openAlerts.filter(a => a.severity === 'critical').length

      // Build Operational Attention items from live trips, GPS freshness, and open alerts
      const attentionItems: AttentionItem[] = []
      const seenKeys = new Set<string>()
      const pushAttention = (item: AttentionItem) => {
        if (seenKeys.has(item.id)) return
        seenKeys.add(item.id)
        attentionItems.push(item)
      }

      const depGraceMs = thresholds.departureOverdueGraceMinutes * 60_000
      const arrOverdueMs = thresholds.arrivalOverdueThresholdMinutes * 60_000
      const approachingWindowMs = 30 * 60_000

      // Open alerts for assignment conflicts, overdue departures/arrivals, stale GPS, unassigned trips
      for (const a of openAlerts) {
        if (a.alert_type === 'assignment_conflict') {
          pushAttention({
            id: `alert-${a.id}`,
            category: 'assignment_conflict',
            severity: 'critical',
            title: a.title || 'Assignment Conflict',
            detail: a.description ?? 'Vehicle or driver has overlapping trip assignments.',
            timestamp: a.created_at,
            linkTo: a.trip_id ? `/trips?tripId=${a.trip_id}` : '/alerts',
          })
        } else if (a.alert_type === 'departure_overdue') {
          pushAttention({
            id: `dep-overdue-${a.trip_id ?? a.id}`,
            category: 'overdue_departure',
            severity: 'critical',
            title: a.title || 'Overdue Departure',
            detail: a.description ?? 'Scheduled departure has passed without a departure event.',
            timestamp: a.created_at,
            linkTo: a.trip_id ? `/trips?tripId=${a.trip_id}` : '/alerts',
          })
        } else if (a.alert_type === 'arrival_overdue') {
          pushAttention({
            id: `arr-overdue-${a.trip_id ?? a.id}`,
            category: 'delayed_arrival',
            severity: 'critical',
            title: a.title || 'Delayed Arrival',
            detail: a.description ?? 'Trip has exceeded expected arrival threshold.',
            timestamp: a.created_at,
            linkTo: a.trip_id ? `/trips?tripId=${a.trip_id}` : '/alerts',
          })
        } else if (a.alert_type === 'gps_stale') {
          pushAttention({
            id: `gps-stale-${a.vehicle_id ?? a.id}`,
            category: 'stale_gps',
            severity: 'warning',
            title: a.title || 'Stale GPS',
            detail: a.description ?? 'No recent GPS update within company threshold.',
            timestamp: a.created_at,
            linkTo: '/live-tracking',
          })
        } else if (a.alert_type === 'unassigned_trip') {
          pushAttention({
            id: `unassigned-${a.trip_id ?? a.id}`,
            category: 'unassigned_trip',
            severity: 'warning',
            title: a.title || 'Unassigned Trip',
            detail: a.description ?? 'Trip has no vehicle or driver assigned.',
            timestamp: a.created_at,
            linkTo: a.trip_id ? `/trips?tripId=${a.trip_id}` : '/trips',
          })
        }
      }

      // Live trip-derived checks (supplements alert-engine between cron runs)
      for (const t of todayTrips) {
        if (t.status === 'cancelled' || t.status === 'completed') continue
        const routeTitle = t.routeName ?? t.originLabel ?? 'Scheduled trip'
        const depMs = t.scheduledDepartureAt ? Date.parse(t.scheduledDepartureAt) : null
        const arrMs = t.scheduledArrivalAt ? Date.parse(t.scheduledArrivalAt) : null

        if (!t.hasAssignment && ['draft', 'scheduled', 'awaiting_departure'].includes(t.status)) {
          pushAttention({
            id: `unassigned-${t.id}`,
            category: 'unassigned_trip',
            severity: depMs != null && depMs - nowMs <= approachingWindowMs ? 'critical' : 'warning',
            title: `Unassigned: ${routeTitle}`,
            detail: t.shiftName ? `${t.shiftName} · Needs vehicle & driver` : 'Needs vehicle & driver assignment',
            timestamp: t.scheduledDepartureAt,
            linkTo: `/trips?tripId=${t.id}`,
          })
        }

        if (depMs != null && !t.actualDepartureAt && ['scheduled', 'assigned', 'awaiting_departure'].includes(t.status)) {
          if (nowMs > depMs + depGraceMs) {
            pushAttention({
              id: `dep-overdue-${t.id}`,
              category: 'overdue_departure',
              severity: 'critical',
              title: `Overdue departure: ${routeTitle}`,
              detail: `${t.vehicleRegistration ?? 'Unassigned'} · ${Math.round((nowMs - depMs) / 60_000)}m past scheduled departure`,
              timestamp: t.scheduledDepartureAt,
              linkTo: `/trips?tripId=${t.id}`,
            })
          } else if (depMs >= nowMs && depMs - nowMs <= approachingWindowMs) {
            pushAttention({
              id: `approaching-${t.id}`,
              category: 'approaching_departure',
              severity: 'info',
              title: `Approaching departure: ${routeTitle}`,
              detail: `${t.vehicleRegistration ?? 'Unassigned'} · Departs in ${Math.max(1, Math.round((depMs - nowMs) / 60_000))}m`,
              timestamp: t.scheduledDepartureAt,
              linkTo: `/trips?tripId=${t.id}`,
            })
          }
        }

        if (t.status === 'in_progress' && arrMs != null && !t.actualArrivalAt && nowMs > arrMs + arrOverdueMs) {
          pushAttention({
            id: `arr-overdue-${t.id}`,
            category: 'delayed_arrival',
            severity: 'critical',
            title: `Delayed arrival: ${routeTitle}`,
            detail: `${t.vehicleRegistration ?? 'Vehicle'} · ${Math.round((nowMs - arrMs) / 60_000)}m past scheduled arrival`,
            timestamp: t.scheduledArrivalAt,
            linkTo: `/trips?tripId=${t.id}`,
          })
        }
      }

      for (const f of freshnessRows) {
        if (f.freshness_state === 'stale' && f.vehicle_id) {
          pushAttention({
            id: `gps-stale-${f.vehicle_id}`,
            category: 'stale_gps',
            severity: vehiclesOnTripIds.has(f.vehicle_id) ? 'critical' : 'warning',
            title: `Stale GPS: ${f.registration ?? 'Vehicle'}`,
            detail:
              f.age_seconds != null
                ? `Last fix ${Math.round(f.age_seconds / 60)}m ago${vehiclesOnTripIds.has(f.vehicle_id) ? ' (on active trip)' : ''}`
                : 'Last fix exceeded stale threshold',
            timestamp: f.last_captured_at,
            linkTo: '/live-tracking',
          })
        }
      }

      const severityRank: Record<AttentionItem['severity'], number> = {
        critical: 0,
        warning: 1,
        info: 2,
      }
      attentionItems.sort((a, b) => severityRank[a.severity] - severityRank[b.severity])

      const delayedTripsCount = todayTrips.filter(t => {
        if (t.isDelayed) return true
        if (t.status === 'cancelled' || t.status === 'completed') return false
        const depMs = t.scheduledDepartureAt ? Date.parse(t.scheduledDepartureAt) : null
        const arrMs = t.scheduledArrivalAt ? Date.parse(t.scheduledArrivalAt) : null
        if (depMs != null && !t.actualDepartureAt && nowMs > depMs + depGraceMs) return true
        if (t.actualDepartureAt && depMs != null && Date.parse(t.actualDepartureAt) > depMs + depGraceMs) return true
        if (arrMs != null && !t.actualArrivalAt && t.status === 'in_progress' && nowMs > arrMs + arrOverdueMs) return true
        return false
      }).length

      setData({
        companyDate,
        timezone,
        thresholds,
        summary: {
          totalVehicles: nonDeactivatedVehicles.length,
          availableVehicles,
          vehiclesOnTrips: vehiclesOnTripIds.size,
          activeTrips: activeTripList.filter(t => t.status === 'in_progress').length,
          completedTripsToday: todayTrips.filter(t => t.status === 'completed').length,
          delayedTrips: delayedTripsCount,
          openCriticalAlerts,
          openAlertsTotal: openAlerts.length,
          liveGpsVehicles: liveGps,
          delayedGpsVehicles: delayedGps,
          staleGpsVehicles: staleGps,
          unavailableGpsVehicles: unavailableGps,
        },
        todayTrips,
        fleetPositions: freshnessRows,
        attentionItems,
        setupState: {
          hasVehicles: nonDeactivatedVehicles.length > 0,
          hasRoutes: (routesCountRes.count ?? 0) > 0,
          hasTripsToday: todayTrips.length > 0,
          routeCount: routesCountRes.count ?? 0,
        },
        lastRefreshedAt: now.toISOString(),
      })
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load operations dashboard')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [profile])

  useEffect(() => {
    if (!profile) return
    fetchOperations(true)
    const pollTimer = setInterval(() => fetchOperations(false), 30_000)

    if (demoMode) {
      return () => clearInterval(pollTimer)
    }

    const companyId = profile.company.id
    const channel = supabase
      .channel(`dashboard-ops-${companyId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vehicle_positions', filter: `company_id=eq.${companyId}` },
        () => fetchOperations(false),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'alerts', filter: `company_id=eq.${companyId}` },
        () => fetchOperations(false),
      )
      .subscribe()

    return () => {
      clearInterval(pollTimer)
      supabase.removeChannel(channel)
    }
  }, [profile, demoMode, fetchOperations])

  return {
    data,
    loading,
    refreshing,
    error,
    refresh: () => fetchOperations(false),
    retry: () => fetchOperations(true),
  }
}
