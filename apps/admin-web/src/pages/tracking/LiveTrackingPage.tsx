import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import {
  RefreshCw, Search, Maximize2, RotateCcw, AlertTriangle,
  Bus, Car, List, Map as MapIcon, Radio, PauseCircle, Truck, Navigation, Wifi, WifiOff,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { GpsFreshnessState, Route, Stop } from '@/lib/types'
import { formatTimeInZone } from '@/lib/time'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import {
  FRESHNESS_META,
  type FleetVehicleRecord,
  type FreshnessThresholds,
  type GpsHistoryRow,
  type LiveTripEventRow,
} from '@/features/live-tracking/types'
import { buildVehicleMarkerHtml, buildVehiclePopupHtml, escapeHtml } from '@/features/live-tracking/markers'
import { computeFreshnessState, detectStationaryStopEvents } from '@/features/live-tracking/stopDetection'
import VehicleActivityPanel from '@/features/live-tracking/VehicleActivityPanel'

const DEFAULT_THRESHOLDS: FreshnessThresholds = {
  liveToleranceSeconds: 90,
  delayedGraceSeconds: 120,
  staleThresholdSeconds: 300,
  stopGeofenceRadiusMeters: 150,
  stopDwellSeconds: 60,
}

const ACTIVE_TRIP_STATUSES = ['scheduled', 'assigned', 'awaiting_departure', 'in_progress', 'arrived']

export default function LiveTrackingPage() {
  const { profile, demoMode, hasPermission } = useAuth()
  const navigate = useNavigate()
  const online = useOnlineStatus()
  const tz = profile?.company.timezone ?? 'UTC'

  const canView = hasPermission('live_tracking', 'view')
  const canViewDriverContact = hasPermission('drivers', 'view')
  const canViewTrips = hasPermission('trips', 'view')

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<any>(null)
  const leafletRef = useRef<any>(null)
  const markersRef = useRef<Map<string, any>>(new Map())
  const routeLayerRef = useRef<any>(null)
  const stopEventsLayerRef = useRef<any>(null)
  const trailPolylineRef = useRef<any>(null)

  // Animation & deduplication refs
  const lastAcceptedPosRef = useRef<Map<string, { lat: number; lng: number; capturedAt: string | null }>>(new Map())
  const animFramesRef = useRef<Map<string, number>>(new Map())
  const wasDisconnectedRef = useRef(false)
  const selectVehicleRef = useRef<(id: string) => void>(() => {})

  // Data state
  const [thresholds, setThresholds] = useState<FreshnessThresholds>(DEFAULT_THRESHOLDS)
  const [fleet, setFleet] = useState<FleetVehicleRecord[]>([])
  const [routes, setRoutes] = useState<Route[]>([])
  const [stopsByRoute, setStopsByRoute] = useState<Map<string, Stop[]>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tileError, setTileError] = useState(false)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)
  const [realtimeState, setRealtimeState] = useState<'connecting' | 'live' | 'reconnecting' | 'demo'>('connecting')

  // Filters
  const [selectedRouteId, setSelectedRouteId] = useState('')
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState<'' | 'bus' | 'cab'>('')
  const [gpsStatusFilter, setGpsStatusFilter] = useState<'' | GpsFreshnessState>('')
  const [search, setSearch] = useState('')
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null)
  const [mobileView, setMobileView] = useState<'map' | 'list'>('map')

  // Selected vehicle detail state
  const [detailLoading, setDetailLoading] = useState(false)
  const [selectedTripEvents, setSelectedTripEvents] = useState<LiveTripEventRow[]>([])
  const [selectedGpsHistory, setSelectedGpsHistory] = useState<GpsHistoryRow[]>([])
  const [showTrail, setShowTrail] = useState(false)

  const cancelAnimation = useCallback((vehicleId: string) => {
    const raf = animFramesRef.current.get(vehicleId)
    if (raf != null) {
      cancelAnimationFrame(raf)
      animFramesRef.current.delete(vehicleId)
    }
  }, [])

  const cancelAllAnimations = useCallback(() => {
    for (const raf of animFramesRef.current.values()) cancelAnimationFrame(raf)
    animFramesRef.current.clear()
  }, [])

  // Batch load all tenant fleet, routes, stops, positions, active assignments, and recent stop evidence
  const loadFleetData = useCallback(async (isInitial = false) => {
    if (!profile || !canView) return
    if (isInitial) setLoading(true)
    setError(null)

    try {
      const companyId = profile.company.id
      const twoHoursAgoIso = new Date(Date.now() - 2 * 3_600_000).toISOString()

      const [
        settingsRes,
        freshRes,
        posRes,
        vehRes,
        routesRes,
        stopsRes,
        assignRes,
        recentGpsRes,
      ] = await Promise.all([
        supabase
          .from('company_settings')
          .select('gps_live_tolerance_seconds, gps_delayed_grace_seconds, gps_stale_threshold_seconds, stop_geofence_radius_meters, stop_dwell_seconds')
          .eq('company_id', companyId)
          .maybeSingle(),
        supabase.from('fleet_freshness').select('*').eq('company_id', companyId),
        supabase
          .from('vehicle_positions')
          .select('vehicle_id, accuracy_meters, session_id, latitude, longitude, captured_at, received_at, speed_kmh, heading_degrees, is_backfilled, trip_id')
          .eq('company_id', companyId),
        supabase
          .from('vehicles')
          .select('id, registration, fleet_number, vehicle_type, capacity, status')
          .eq('company_id', companyId)
          .neq('status', 'inactive')
          .order('registration'),
        supabase
          .from('routes')
          .select('*')
          .eq('company_id', companyId)
          .eq('status', 'active')
          .order('name'),
        supabase
          .from('stops')
          .select('*')
          .eq('company_id', companyId)
          .order('sequence_order'),
        supabase
          .from('trip_assignments')
          .select(`
            vehicle_id, driver_id, trip_id,
            drivers(id, name, phone),
            trips!inner(id, route_id, status, is_delayed, scheduled_departure_at, scheduled_arrival_at, routes(id, name, code))
          `)
          .eq('company_id', companyId)
          .eq('status', 'active'),
        supabase
          .from('gps_points')
          .select('id, vehicle_id, latitude, longitude, accuracy_meters, speed_kmh, captured_at')
          .eq('company_id', companyId)
          .gte('captured_at', twoHoursAgoIso)
          .order('captured_at', { ascending: false })
          .limit(1200),
      ])

      const firstErr =
        settingsRes.error || freshRes.error || posRes.error || vehRes.error ||
        routesRes.error || stopsRes.error || assignRes.error || recentGpsRes.error
      if (firstErr) throw new Error(firstErr.message)

      const resolvedThresholds: FreshnessThresholds = {
        liveToleranceSeconds: settingsRes.data?.gps_live_tolerance_seconds ?? 90,
        delayedGraceSeconds: settingsRes.data?.gps_delayed_grace_seconds ?? 120,
        staleThresholdSeconds: settingsRes.data?.gps_stale_threshold_seconds ?? 300,
        stopGeofenceRadiusMeters: settingsRes.data?.stop_geofence_radius_meters ?? 150,
        stopDwellSeconds: settingsRes.data?.stop_dwell_seconds ?? 60,
      }
      setThresholds(resolvedThresholds)

      const stopsMap = new Map<string, Stop[]>()
      for (const s of (stopsRes.data ?? []) as Stop[]) {
        const list = stopsMap.get(s.route_id) ?? []
        list.push(s)
        stopsMap.set(s.route_id, list)
      }
      setStopsByRoute(stopsMap)
      setRoutes((routesRes.data ?? []) as Route[])

      // Build active trip assignments map (prefer in_progress if multiple exist)
      const assignMap = new Map<string, any>()
      const activeTripIds: string[] = []
      for (const a of (assignRes.data ?? []) as any[]) {
        const tripObj = Array.isArray(a.trips) ? a.trips[0] : a.trips
        if (!tripObj || !ACTIVE_TRIP_STATUSES.includes(tripObj.status)) continue
        const existing = assignMap.get(a.vehicle_id)
        const existingStatus = existing ? (Array.isArray(existing.trips) ? existing.trips[0]?.status : existing.trips?.status) : null
        if (!existing || (tripObj.status === 'in_progress' && existingStatus !== 'in_progress')) {
          assignMap.set(a.vehicle_id, a)
        }
        activeTripIds.push(tripObj.id)
      }

      // Single batch query for trip events on active trips (no N+1)
      const eventsByTrip = new Map<string, LiveTripEventRow[]>()
      if (activeTripIds.length > 0) {
        const uniqueTripIds = Array.from(new Set(activeTripIds))
        const { data: evRows, error: evErr } = await supabase
          .from('trip_events')
          .select('id, trip_id, stop_id, event_type, event_source, occurred_at, latitude, longitude, notes, correction_reason')
          .eq('company_id', companyId)
          .in('trip_id', uniqueTripIds)
          .in('event_type', ['departure', 'arrival', 'stop_arrival', 'stop_departure'])
          .order('occurred_at', { ascending: true })
        if (evErr) throw new Error(evErr.message)
        for (const ev of (evRows ?? []) as LiveTripEventRow[]) {
          const list = eventsByTrip.get(ev.trip_id) ?? []
          list.push(ev)
          eventsByTrip.set(ev.trip_id, list)
        }
      }

      // Group recent GPS points by vehicle_id
      const gpsByVehicle = new Map<string, any[]>()
      for (const pt of recentGpsRes.data ?? []) {
        const list = gpsByVehicle.get(pt.vehicle_id) ?? []
        list.push(pt)
        gpsByVehicle.set(pt.vehicle_id, list)
      }

      const freshMap = new Map((freshRes.data ?? []).map(f => [f.vehicle_id, f]))
      const posMap = new Map((posRes.data ?? []).map(p => [p.vehicle_id, p]))
      const nowMs = Date.now()

      const records: FleetVehicleRecord[] = (vehRes.data ?? []).map(v => {
        const f = freshMap.get(v.id)
        const p = posMap.get(v.id)
        const a = assignMap.get(v.id)
        const tripObj = a ? (Array.isArray(a.trips) ? a.trips[0] : a.trips) : null
        const driverObj = a ? (Array.isArray(a.drivers) ? a.drivers[0] : a.drivers) : null
        const routeObj = tripObj?.routes ?? null

        const lat = f?.latitude ?? p?.latitude ?? null
        const lng = f?.longitude ?? p?.longitude ?? null
        const capturedAt = f?.last_captured_at ?? p?.captured_at ?? null
        const receivedAt = f?.last_received_at ?? p?.received_at ?? null
        const isBackfilled = Boolean(f?.is_backfilled ?? p?.is_backfilled)
        const speedKmh = f?.speed_kmh ?? p?.speed_kmh ?? null
        const headingDeg = f?.heading_degrees ?? p?.heading_degrees ?? null

        const hasCoords = lat != null && lng != null
        const computed = computeFreshnessState(capturedAt, isBackfilled, hasCoords, resolvedThresholds, nowMs)
        const freshness: GpsFreshnessState = hasCoords
          ? (f?.freshness_state ?? computed.freshness)
          : 'unavailable'

        const tripId = tripObj?.id ?? f?.current_trip_id ?? p?.trip_id ?? null
        const routeId = tripObj?.route_id ?? null
        const tripEvents = tripId ? (eventsByTrip.get(tripId) ?? []) : []
        const depEvent = tripEvents.find(e => e.event_type === 'departure')
        const arrEvent = tripEvents.find(e => e.event_type === 'arrival')

        const routeStops = routeId ? (stopsMap.get(routeId) ?? []) : []
        const vehPoints = gpsByVehicle.get(v.id) ?? []
        const stopAnalysis = detectStationaryStopEvents(
          vehPoints,
          routeStops,
          tripEvents,
          resolvedThresholds,
          nowMs,
        )

        const isOnTrip = tripObj?.status === 'in_progress'
        const isStopped = stopAnalysis.isCurrentlyStopped && freshness !== 'unavailable'

        let activityLabel = 'Idle · No active trip'
        if (freshness === 'unavailable') {
          activityLabel = isOnTrip ? 'On trip · GPS unavailable' : 'GPS unavailable'
        } else if (isStopped) {
          activityLabel = `Stopped · ${stopAnalysis.currentStopLabel ?? 'Confirmed stop'}`
        } else if (isOnTrip) {
          activityLabel = speedKmh != null && speedKmh > 2 ? `On trip · ${Math.round(speedKmh)} km/h` : 'On trip · Active'
        } else if (tripObj) {
          activityLabel = `Assigned · ${tripObj.status.replace(/_/g, ' ')}`
        } else if (freshness === 'stale') {
          activityLabel = 'Idle · Last known'
        }

        return {
          vehicle_id: v.id,
          registration: v.registration,
          fleet_number: v.fleet_number,
          vehicle_type: v.vehicle_type,
          capacity: v.capacity,
          vehicle_status: v.status,
          latitude: lat,
          longitude: lng,
          accuracy_meters: p?.accuracy_meters ?? null,
          speed_kmh: speedKmh,
          heading_degrees: headingDeg,
          captured_at: capturedAt,
          received_at: receivedAt,
          is_backfilled: isBackfilled,
          session_id: p?.session_id ?? null,
          freshness,
          ageSeconds: f?.age_seconds ?? computed.ageSeconds,
          trip_id: tripId,
          route_id: routeId,
          route_name: routeObj?.name ?? null,
          route_code: routeObj?.code ?? null,
          trip_status: tripObj?.status ?? null,
          is_delayed: Boolean(tripObj?.is_delayed),
          scheduled_departure_at: tripObj?.scheduled_departure_at ?? null,
          scheduled_arrival_at: tripObj?.scheduled_arrival_at ?? null,
          actual_departure_at: depEvent?.occurred_at ?? null,
          actual_arrival_at: arrEvent?.occurred_at ?? null,
          driver_id: driverObj?.id ?? null,
          driver_name: driverObj?.name ?? null,
          driver_phone: driverObj?.phone ?? null,
          is_on_trip: isOnTrip,
          is_stopped: isStopped,
          current_stop_label: stopAnalysis.currentStopLabel,
          activity_label: activityLabel,
        }
      })

      setFleet(records)
      setLastUpdatedAt(new Date().toISOString())
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load fleet tracking data')
    } finally {
      if (isInitial) setLoading(false)
    }
  }, [profile, canView])

  // Load selected vehicle's full history, trip events, and stop events
  const loadSelectedDetails = useCallback(async (vehicle: FleetVehicleRecord | null) => {
    if (!profile || !vehicle) {
      setSelectedTripEvents([])
      setSelectedGpsHistory([])
      return
    }
    setDetailLoading(true)
    try {
      const [histRes, evRes] = await Promise.all([
        supabase
          .from('gps_points')
          .select('id, vehicle_id, latitude, longitude, accuracy_meters, speed_kmh, heading_degrees, captured_at, received_at, is_backfilled')
          .eq('company_id', profile.company.id)
          .eq('vehicle_id', vehicle.vehicle_id)
          .order('captured_at', { ascending: false })
          .limit(150),
        vehicle.trip_id
          ? supabase
              .from('trip_events')
              .select('id, trip_id, stop_id, event_type, event_source, occurred_at, latitude, longitude, notes, correction_reason')
              .eq('company_id', profile.company.id)
              .eq('trip_id', vehicle.trip_id)
              .order('occurred_at', { ascending: false })
              .limit(50)
          : Promise.resolve({ data: [], error: null } as any),
      ])

      if (!histRes.error) setSelectedGpsHistory((histRes.data ?? []) as GpsHistoryRow[])
      if (!evRes.error) setSelectedTripEvents((evRes.data ?? []) as LiveTripEventRow[])
    } finally {
      setDetailLoading(false)
    }
  }, [profile])

  // Initial load
  useEffect(() => {
    if (profile && canView) {
      loadFleetData(true)
    }
  }, [profile, canView, loadFleetData])

  // Periodic wall-clock freshness re-evaluation (never fabricates coordinates/movement)
  useEffect(() => {
    if (!profile || !canView) return
    const timer = setInterval(() => {
      const nowMs = Date.now()
      setFleet(prev =>
        prev.map(v => {
          const hasCoords = v.latitude != null && v.longitude != null
          const next = computeFreshnessState(v.captured_at, v.is_backfilled, hasCoords, thresholds, nowMs)
          if (next.freshness === v.freshness && next.ageSeconds === v.ageSeconds) return v
          return { ...v, freshness: next.freshness, ageSeconds: next.ageSeconds }
        }),
      )
    }, 10_000)
    return () => clearInterval(timer)
  }, [profile, canView, thresholds])

  // Supabase Realtime subscription on vehicle_positions + reconnect reconciliation
  useEffect(() => {
    if (!profile || !canView) return
    if (demoMode) {
      setRealtimeState('demo')
      return
    }

    const companyId = profile.company.id
    const channel = supabase
      .channel(`live-fleet-positions-${companyId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'vehicle_positions',
          filter: `company_id=eq.${companyId}`,
        },
        (payload: any) => {
          const row = payload.new
          if (!row?.vehicle_id) {
            loadFleetData(false)
            return
          }
          // Apply incoming authoritative position immediately, then refresh details if selected
          const nowMs = Date.now()
          setFleet(prev =>
            prev.map(v => {
              if (v.vehicle_id !== row.vehicle_id) return v
              const hasCoords = row.latitude != null && row.longitude != null
              const nextFresh = computeFreshnessState(
                row.captured_at,
                Boolean(row.is_backfilled),
                hasCoords,
                thresholds,
                nowMs,
              )
              return {
                ...v,
                latitude: row.latitude ?? null,
                longitude: row.longitude ?? null,
                accuracy_meters: row.accuracy_meters ?? null,
                speed_kmh: row.speed_kmh ?? null,
                heading_degrees: row.heading_degrees ?? null,
                captured_at: row.captured_at ?? null,
                received_at: row.received_at ?? null,
                is_backfilled: Boolean(row.is_backfilled),
                session_id: row.session_id ?? null,
                freshness: nextFresh.freshness,
                ageSeconds: nextFresh.ageSeconds,
                activity_label:
                  nextFresh.freshness === 'unavailable'
                    ? 'GPS unavailable'
                    : v.is_on_trip && row.speed_kmh != null && row.speed_kmh > 2
                    ? `On trip · ${Math.round(row.speed_kmh)} km/h`
                    : v.activity_label,
              }
            }),
          )
          setLastUpdatedAt(new Date().toISOString())
        },
      )
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          setRealtimeState('live')
          if (wasDisconnectedRef.current) {
            wasDisconnectedRef.current = false
            loadFleetData(false)
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          wasDisconnectedRef.current = true
          setRealtimeState('reconnecting')
        }
      })

    return () => {
      supabase.removeChannel(channel)
    }
  }, [profile, canView, demoMode, thresholds, loadFleetData])

  // Reconcile when browser comes back online
  useEffect(() => {
    if (online && profile && canView && wasDisconnectedRef.current) {
      wasDisconnectedRef.current = false
      loadFleetData(false)
    } else if (!online) {
      wasDisconnectedRef.current = true
    }
  }, [online, profile, canView, loadFleetData])

  // Route-scoped vehicles (Requirement E)
  const routeScopedVehicles = useMemo(() => {
    if (!selectedRouteId) return fleet
    return fleet.filter(v => v.route_id === selectedRouteId)
  }, [fleet, selectedRouteId])

  // Fully filtered vehicles
  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase()
    return routeScopedVehicles.filter(v => {
      if (vehicleTypeFilter && v.vehicle_type !== vehicleTypeFilter) return false
      if (gpsStatusFilter && v.freshness !== gpsStatusFilter) return false
      if (!q) return true
      return (
        v.registration.toLowerCase().includes(q) ||
        (v.fleet_number ?? '').toLowerCase().includes(q) ||
        (v.driver_name ?? '').toLowerCase().includes(q) ||
        (v.route_name ?? '').toLowerCase().includes(q)
      )
    })
  }, [routeScopedVehicles, vehicleTypeFilter, gpsStatusFilter, search])

  const selectedVehicle = useMemo(
    () => fleet.find(v => v.vehicle_id === selectedVehicleId) ?? null,
    [fleet, selectedVehicleId],
  )

  const selectedRoute = useMemo(
    () => routes.find(r => r.id === selectedRouteId) ?? null,
    [routes, selectedRouteId],
  )

  const activeMapRouteId = selectedRouteId || selectedVehicle?.route_id || ''
  const activeRouteStops = useMemo(
    () => (activeMapRouteId ? stopsByRoute.get(activeMapRouteId) ?? [] : []),
    [activeMapRouteId, stopsByRoute],
  )

  const selectedStationaryResult = useMemo(() => {
    if (!selectedVehicle) return { events: [], isCurrentlyStopped: false, currentStopLabel: null }
    const vehStops = selectedVehicle.route_id ? stopsByRoute.get(selectedVehicle.route_id) ?? [] : []
    return detectStationaryStopEvents(selectedGpsHistory, vehStops, selectedTripEvents, thresholds)
  }, [selectedVehicle, stopsByRoute, selectedGpsHistory, selectedTripEvents, thresholds])

  // Keep selected vehicle details updated when selectedVehicleId or its captured_at changes
  useEffect(() => {
    loadSelectedDetails(selectedVehicle)
  }, [selectedVehicle?.vehicle_id, selectedVehicle?.captured_at, loadSelectedDetails])

  // Stable selection callback to prevent stale closures inside Leaflet markers
  const handleSelectVehicle = useCallback((vehicleId: string) => {
    setSelectedVehicleId(vehicleId)
    setShowTrail(false)
    setMobileView('map')
    const target = fleet.find(v => v.vehicle_id === vehicleId)
    if (mapInstanceRef.current && target?.latitude != null && target?.longitude != null) {
      mapInstanceRef.current.setView([target.latitude, target.longitude], Math.max(mapInstanceRef.current.getZoom(), 14), {
        animate: true,
      })
    }
  }, [fleet])

  useEffect(() => {
    selectVehicleRef.current = handleSelectVehicle
  }, [handleSelectVehicle])

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || !profile || !canView) return
    let mounted = true
    async function initMap() {
      const L = (await import('leaflet')).default
      if (!mounted || !mapContainerRef.current) return
      leafletRef.current = L
      if (!mapInstanceRef.current) {
        const map = L.map(mapContainerRef.current).setView([20.5937, 78.9629], 5)
        const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '© OpenStreetMap contributors',
        })
        tiles.on('tileerror', () => setTileError(true))
        tiles.on('tileload', () => setTileError(false))
        tiles.addTo(map)
        mapInstanceRef.current = map
      }
    }
    initMap()
    return () => {
      mounted = false
      cancelAllAnimations()
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove()
        mapInstanceRef.current = null
      }
      markersRef.current.clear()
      lastAcceptedPosRef.current.clear()
    }
  }, [profile, canView, cancelAllAnimations])

  // Sync vehicle markers + smooth interpolation on genuinely new coordinates
  useEffect(() => {
    const L = leafletRef.current
    const map = mapInstanceRef.current
    if (!L || !map) return

    const visibleIds = new Set<string>()

    for (const v of filteredVehicles) {
      if (v.latitude == null || v.longitude == null) continue
      visibleIds.add(v.vehicle_id)

      const isSelected = v.vehicle_id === selectedVehicleId
      const icon = L.divIcon({
        html: buildVehicleMarkerHtml(v, isSelected),
        className: '',
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      })
      const popupHtml = buildVehiclePopupHtml(v, canViewDriverContact)

      const existingMarker = markersRef.current.get(v.vehicle_id)
      const prevAccepted = lastAcceptedPosRef.current.get(v.vehicle_id)

      if (existingMarker) {
        existingMarker.setIcon(icon)
        existingMarker.setPopupContent(popupHtml)

        const isNewTimestamp =
          v.captured_at != null &&
          prevAccepted?.capturedAt != null &&
          Date.parse(v.captured_at) > Date.parse(prevAccepted.capturedAt)
        const coordsChanged =
          prevAccepted != null &&
          (Math.abs(prevAccepted.lat - v.latitude) > 1e-7 || Math.abs(prevAccepted.lng - v.longitude) > 1e-7)

        // Never animate stale or backfilled points; never re-animate duplicate timestamps
        if (isNewTimestamp && coordsChanged && v.freshness !== 'stale' && !v.is_backfilled) {
          cancelAnimation(v.vehicle_id)
          const startPos = existingMarker.getLatLng()
          const startLat = startPos.lat
          const startLng = startPos.lng
          const targetLat = v.latitude
          const targetLng = v.longitude
          const startTime = performance.now()
          const durationMs = 1100

          const step = (now: number) => {
            const t = Math.min(1, (now - startTime) / durationMs)
            const ease = 1 - Math.pow(1 - t, 3)
            existingMarker.setLatLng([
              startLat + (targetLat - startLat) * ease,
              startLng + (targetLng - startLng) * ease,
            ])
            if (t < 1) {
              animFramesRef.current.set(v.vehicle_id, requestAnimationFrame(step))
            } else {
              animFramesRef.current.delete(v.vehicle_id)
            }
          }
          animFramesRef.current.set(v.vehicle_id, requestAnimationFrame(step))
        } else if (!prevAccepted || coordsChanged || v.freshness === 'stale' || v.is_backfilled) {
          cancelAnimation(v.vehicle_id)
          existingMarker.setLatLng([v.latitude, v.longitude])
        }
      } else {
        const marker = L.marker([v.latitude, v.longitude], { icon })
          .bindPopup(popupHtml)
          .addTo(map)
          .on('click', () => {
            selectVehicleRef.current(v.vehicle_id)
          })
        markersRef.current.set(v.vehicle_id, marker)
      }

      lastAcceptedPosRef.current.set(v.vehicle_id, {
        lat: v.latitude,
        lng: v.longitude,
        capturedAt: v.captured_at,
      })
    }

    // Remove markers that are no longer visible (route switch / filter change / removed)
    for (const [vid, marker] of markersRef.current.entries()) {
      if (!visibleIds.has(vid)) {
        cancelAnimation(vid)
        marker.remove()
        markersRef.current.delete(vid)
        lastAcceptedPosRef.current.delete(vid)
      }
    }
  }, [filteredVehicles, selectedVehicleId, canViewDriverContact, cancelAnimation])

  // Render route geometry & stops when a route is selected (or selected vehicle has an active route)
  useEffect(() => {
    const L = leafletRef.current
    const map = mapInstanceRef.current
    if (!L || !map) return

    if (routeLayerRef.current) {
      routeLayerRef.current.remove()
      routeLayerRef.current = null
    }

    if (activeRouteStops.length === 0) return

    const stopCoords = activeRouteStops
      .filter(s => s.latitude != null && s.longitude != null)
      .map(s => [Number(s.latitude), Number(s.longitude)] as [number, number])

    if (stopCoords.length === 0) return

    const group = L.layerGroup()
    if (stopCoords.length > 1) {
      L.polyline(stopCoords, { color: '#4f46e5', weight: 4, opacity: 0.65 }).addTo(group)
    }

    for (const s of activeRouteStops) {
      if (s.latitude == null || s.longitude == null) continue
      const icon = L.divIcon({
        html: `<div style="background:#4f46e5;color:#ffffff;width:22px;height:22px;border-radius:9999px;border:2px solid #ffffff;box-shadow:0 2px 5px rgba(0,0,0,0.3);font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center">${s.sequence_order}</div>`,
        className: '',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      })
      L.marker([Number(s.latitude), Number(s.longitude)], { icon })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${s.sequence_order}. ${escapeHtml(s.name)}</strong>${s.address ? `<br/>${escapeHtml(s.address)}` : ''}</div>`,
        )
        .addTo(group)
    }

    group.addTo(map)
    routeLayerRef.current = group
  }, [activeRouteStops])

  // Render confirmed stationary stop event markers for selected vehicle
  useEffect(() => {
    const L = leafletRef.current
    const map = mapInstanceRef.current
    if (!L || !map) return

    if (stopEventsLayerRef.current) {
      stopEventsLayerRef.current.remove()
      stopEventsLayerRef.current = null
    }

    if (!selectedVehicle || selectedStationaryResult.events.length === 0) return

    const group = L.layerGroup()
    for (const ev of selectedStationaryResult.events) {
      const color = ev.classification === 'planned_stop' ? '#0284c7' : '#d97706'
      const icon = L.divIcon({
        html: `<div style="background:${color};color:#fff;width:18px;height:18px;border-radius:4px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.35);font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center">P</div>`,
        className: '',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      })
      L.marker([ev.latitude, ev.longitude], { icon })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${escapeHtml(ev.label)}</strong><br/>${ev.classification === 'planned_stop' ? 'Planned stop' : 'Detected stop'}<br/>Arr: ${escapeHtml(formatTimeInZone(ev.arrivalAt, tz))}</div>`,
        )
        .addTo(group)
    }
    group.addTo(map)
    stopEventsLayerRef.current = group
  }, [selectedVehicle, selectedStationaryResult.events, tz])

  // Render historical GPS trail polyline for selected vehicle
  useEffect(() => {
    const L = leafletRef.current
    const map = mapInstanceRef.current
    if (!L || !map) return

    if (trailPolylineRef.current) {
      trailPolylineRef.current.remove()
      trailPolylineRef.current = null
    }

    if (!showTrail || selectedGpsHistory.length < 2) return

    const coords = [...selectedGpsHistory]
      .sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at))
      .map(p => [p.latitude, p.longitude] as [number, number])

    trailPolylineRef.current = L.polyline(coords, {
      color: '#2563eb',
      weight: 3,
      opacity: 0.75,
      dashArray: '6 4',
    }).addTo(map)
  }, [showTrail, selectedGpsHistory])

  // Fit bounds when route changes or user clicks Fit Bounds
  const fitMapBounds = useCallback(() => {
    const map = mapInstanceRef.current
    if (!map) return
    const coords: [number, number][] = []

    if (selectedRouteId) {
      for (const s of activeRouteStops) {
        if (s.latitude != null && s.longitude != null) {
          coords.push([Number(s.latitude), Number(s.longitude)])
        }
      }
    }
    for (const v of filteredVehicles) {
      if (v.latitude != null && v.longitude != null) {
        coords.push([v.latitude, v.longitude])
      }
    }

    if (coords.length > 0) {
      map.fitBounds(coords, { padding: [44, 44], maxZoom: 14 })
    }
  }, [selectedRouteId, activeRouteStops, filteredVehicles])

  useEffect(() => {
    if (!loading) {
      fitMapBounds()
    }
  }, [selectedRouteId, loading])

  function focusMapPoint(lat: number, lng: number, zoom = 15) {
    setMobileView('map')
    if (mapInstanceRef.current) {
      mapInstanceRef.current.setView([lat, lng], zoom, { animate: true })
    }
  }

  function resetFilters() {
    setSelectedRouteId('')
    setVehicleTypeFilter('')
    setGpsStatusFilter('')
    setSearch('')
  }

  if (!canView) {
    return <PermissionDeniedState area="Live Fleet Operations" roleName={profile?.role.name} />
  }

  // Operational summary metrics (derived from real tenant data)
  const summaryTotal = routeScopedVehicles.length
  const summaryOnTrips = routeScopedVehicles.filter(v => v.is_on_trip).length
  const summaryLive = routeScopedVehicles.filter(v => v.freshness === 'live').length
  const summaryDelayed = routeScopedVehicles.filter(v => v.freshness === 'delayed_update').length
  const summaryStaleOrUnavailable = routeScopedVehicles.filter(
    v => v.freshness === 'stale' || v.freshness === 'unavailable',
  ).length
  const summaryStopped = routeScopedVehicles.filter(v => v.is_stopped).length

  const hasActiveFilters = Boolean(selectedRouteId || vehicleTypeFilter || gpsStatusFilter || search.trim())
  const visibleMapCoordsCount = filteredVehicles.filter(v => v.latitude != null && v.longitude != null).length

  return (
    <div className="flex flex-col h-full -m-4 sm:-m-6">
      {/* A. Top Control Bar */}
      <div className="bg-white border-b border-gray-200 px-4 sm:px-6 py-3 shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-bold text-gray-900">Live Fleet Operations</h1>
            <span
              className={`inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full font-medium ${
                realtimeState === 'live'
                  ? 'bg-green-50 text-green-700'
                  : realtimeState === 'reconnecting'
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-gray-100 text-gray-600'
              }`}
            >
              <Radio size={11} className={realtimeState === 'live' ? 'animate-pulse' : ''} />
              {realtimeState === 'live'
                ? 'Realtime connected'
                : realtimeState === 'reconnecting'
                ? 'Reconnecting…'
                : realtimeState === 'demo'
                ? 'Demo boundary'
                : 'Connecting…'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex lg:hidden border border-gray-200 rounded-lg overflow-hidden">
              <button
                onClick={() => setMobileView('map')}
                className={`px-2.5 py-1 text-xs flex items-center gap-1 ${
                  mobileView === 'map' ? 'bg-brand-600 text-white' : 'bg-white text-gray-600'
                }`}
              >
                <MapIcon size={13} /> Map
              </button>
              <button
                onClick={() => setMobileView('list')}
                className={`px-2.5 py-1 text-xs flex items-center gap-1 ${
                  mobileView === 'list' ? 'bg-brand-600 text-white' : 'bg-white text-gray-600'
                }`}
              >
                <List size={13} /> Fleet ({filteredVehicles.length})
              </button>
            </div>
            <button
              onClick={fitMapBounds}
              disabled={visibleMapCoordsCount === 0 && activeRouteStops.length === 0}
              className="btn-secondary py-1.5 px-2.5 text-xs"
            >
              <Maximize2 size={13} /> Fit Bounds
            </button>
            <span className="text-xs text-gray-500">
              Updated {lastUpdatedAt ? `${formatTimeInZone(lastUpdatedAt, tz)} (${tz})` : '—'}
            </span>
            <button onClick={() => loadFleetData(false)} className="btn-secondary py-1.5 px-3 text-xs">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>

        {/* Filter controls */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input w-auto py-1.5 text-xs min-w-[160px]"
            value={selectedRouteId}
            onChange={e => setSelectedRouteId(e.target.value)}
            aria-label="Route filter"
          >
            <option value="">All Routes</option>
            {routes.map(r => (
              <option key={r.id} value={r.id}>
                {r.name}{r.code ? ` (${r.code})` : ''}
              </option>
            ))}
          </select>

          <select
            className="input w-auto py-1.5 text-xs"
            value={vehicleTypeFilter}
            onChange={e => setVehicleTypeFilter(e.target.value as any)}
            aria-label="Vehicle type filter"
          >
            <option value="">All Types</option>
            <option value="bus">Bus</option>
            <option value="cab">Cab</option>
          </select>

          <select
            className="input w-auto py-1.5 text-xs min-w-[155px]"
            value={selectedVehicleId ?? ''}
            onChange={e => {
              if (e.target.value) handleSelectVehicle(e.target.value)
              else setSelectedVehicleId(null)
            }}
            aria-label="Vehicle selector"
          >
            <option value="">Select Vehicle…</option>
            {filteredVehicles.map(v => (
              <option key={v.vehicle_id} value={v.vehicle_id}>
                {v.registration}{v.fleet_number ? ` · ${v.fleet_number}` : ''}
              </option>
            ))}
          </select>

          <select
            className="input w-auto py-1.5 text-xs"
            value={gpsStatusFilter}
            onChange={e => setGpsStatusFilter(e.target.value as any)}
            aria-label="GPS status filter"
          >
            <option value="">All GPS States</option>
            <option value="live">Live</option>
            <option value="delayed_update">Delayed</option>
            <option value="stale">Stale</option>
            <option value="unavailable">Unavailable</option>
          </select>

          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              className="input pl-8 py-1.5 text-xs"
              placeholder="Search registration or fleet no…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>

          {hasActiveFilters && (
            <button onClick={resetFilters} className="btn-secondary py-1.5 px-2.5 text-xs">
              <RotateCcw size={12} /> Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* B. Operational Summary */}
      <div className="bg-gray-50 border-b border-gray-200 px-4 sm:px-6 py-2 shrink-0 flex flex-wrap items-center gap-3 text-xs">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-gray-200 text-gray-700">
          <Truck size={13} className="text-blue-600" /> Fleet: <strong className="text-gray-900">{summaryTotal}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-gray-200 text-gray-700">
          <Navigation size={13} className="text-indigo-600" /> On Trips: <strong className="text-gray-900">{summaryOnTrips}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-green-50 border border-green-200 text-green-800">
          <Wifi size={13} /> Live: <strong>{summaryLive}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
          <Wifi size={13} /> Delayed: <strong>{summaryDelayed}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gray-100 border border-gray-200 text-gray-700">
          <WifiOff size={13} /> Stale / Unavail: <strong>{summaryStaleOrUnavailable}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-800">
          <PauseCircle size={13} /> Stopped: <strong>{summaryStopped}</strong>
        </span>

        {selectedRoute && (
          <span className="ml-auto text-indigo-700 font-medium">
            Route: {selectedRoute.name} ({activeRouteStops.length} stops · {summaryTotal} assigned)
          </span>
        )}
      </div>

      {error && (
        <div className="p-4">
          <ErrorState message={error} onRetry={() => loadFleetData(true)} />
        </div>
      )}

      {tileError && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-800 flex items-center gap-2 shrink-0">
          <AlertTriangle size={14} />
          Map tiles failed to load. Live coordinates, route details, and fleet list remain active.
        </div>
      )}

      {/* C & H. Main Map + Synchronized Fleet List */}
      <div className="flex flex-1 min-h-0">
        <div className={`flex-1 relative ${mobileView === 'list' ? 'hidden lg:block' : 'block'}`}>
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/75">
              <LoadingSpinner size="lg" />
            </div>
          )}
          {!loading && visibleMapCoordsCount === 0 && activeRouteStops.length === 0 && (
            <div className="absolute inset-0 z-10 pointer-events-none flex flex-col items-center justify-center bg-gray-50/75 px-4 text-center">
              <AlertTriangle size={34} className="text-gray-300 mb-2" />
              <p className="text-sm font-medium text-gray-600">No vehicle GPS positions to display</p>
              <p className="text-xs text-gray-400 max-w-xs mt-1">
                {selectedRouteId
                  ? 'No vehicles with active GPS coordinates are currently assigned to this route.'
                  : 'Positions appear here when driver tracking sessions send GPS telemetry.'}
              </p>
            </div>
          )}
          <div ref={mapContainerRef} className="h-full w-full" />
        </div>

        {/* Synchronized Fleet List */}
        <div
          className={`w-full lg:w-96 border-l border-gray-200 bg-white flex flex-col shrink-0 ${
            mobileView === 'map' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="px-4 py-2.5 border-b border-gray-100 flex items-center justify-between">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Fleet List ({filteredVehicles.length})
            </p>
            <span className="text-[11px] text-gray-400">Click row to focus</span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
            {filteredVehicles.length === 0 ? (
              <p className="text-xs text-gray-400 p-6 text-center">
                No vehicles match the selected route or filters.
              </p>
            ) : (
              filteredVehicles.map(v => {
                const meta = FRESHNESS_META[v.freshness]
                const isSel = v.vehicle_id === selectedVehicleId
                return (
                  <button
                    key={v.vehicle_id}
                    onClick={() => handleSelectVehicle(v.vehicle_id)}
                    className={`w-full text-left px-3.5 py-2.5 hover:bg-gray-50 transition ${
                      isSel ? 'bg-blue-50 border-l-4 border-l-brand-600' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {v.vehicle_type === 'bus' ? (
                          <Bus size={14} className="text-gray-500 shrink-0" />
                        ) : (
                          <Car size={14} className="text-gray-500 shrink-0" />
                        )}
                        <span className="font-mono font-semibold text-sm text-gray-900 truncate">
                          {v.registration}
                        </span>
                        {v.fleet_number && (
                          <span className="text-xs text-gray-400 shrink-0">{v.fleet_number}</span>
                        )}
                      </div>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${meta.bgClass}`}>
                        {meta.shortLabel}
                      </span>
                    </div>

                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-gray-600">
                      <span className="truncate">{v.driver_name ?? 'Unassigned driver'}</span>
                      <span className="truncate text-gray-500 max-w-[140px]">
                        {v.route_name ?? 'No route'}
                      </span>
                    </div>

                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-gray-400">
                      <span className="truncate font-medium text-gray-500">{v.activity_label}</span>
                      <span className="shrink-0">
                        {v.captured_at ? formatTimeInZone(v.captured_at, tz) : 'No update'}
                      </span>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>
      </div>

      {/* F & G. Selected Vehicle Activity Panel */}
      {selectedVehicle && (
        <VehicleActivityPanel
          vehicle={selectedVehicle}
          timeZone={tz}
          canViewDriverContact={canViewDriverContact}
          canViewTrips={canViewTrips}
          routeStops={selectedVehicle.route_id ? stopsByRoute.get(selectedVehicle.route_id) ?? [] : []}
          stationaryEvents={selectedStationaryResult.events}
          tripEvents={selectedTripEvents}
          gpsHistory={selectedGpsHistory}
          detailLoading={detailLoading}
          showTrail={showTrail}
          onToggleTrail={() => setShowTrail(prev => !prev)}
          onFocusMap={focusMapPoint}
          onOpenTrip={tripId => navigate(`/trips?tripId=${tripId}`)}
          onClose={() => {
            setSelectedVehicleId(null)
            setShowTrail(false)
          }}
        />
      )}
    </div>
  )
}
