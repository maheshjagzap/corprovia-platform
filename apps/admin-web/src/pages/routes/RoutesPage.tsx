import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import {
  Plus, Search, Route as RouteIcon, Edit2, MapPin, Trash2, ArrowUp, ArrowDown,
  Truck, Calendar, BarChart2, Shield, Move, Crosshair, ExternalLink, Info, CheckCircle,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Stop } from '@/lib/types'
import { formatDateTimeInZone, formatTimeInZone } from '@/lib/time'
import { escapeHtml } from '@/features/live-tracking/markers'
import { detectStationaryStopEvents, formatDurationSeconds } from '@/features/live-tracking/stopDetection'
import {
  computeRoutePerformance,
  DEFAULT_ROUTE_GEOFENCE_CONFIG,
  type RouteAssignedVehicle,
  type RouteDetectedStop,
  type RouteGeofenceConfig,
  type RouteTripSummary,
  type RouteWithDetails,
} from '@/features/routes/types'
import { applyStructuralStopChange } from '@/features/routes/versioning'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'

interface DraftRouteStop {
  tempId: string
  name: string
  latitude: number
  longitude: number
  plannedArrivalOffset: string
  plannedDepartureOffset: string
}

type DetailTab = 'stops' | 'trips' | 'performance'

const TRIP_STATUS_BADGE: Record<string, string> = {
  draft: 'badge-inactive',
  scheduled: 'badge-info',
  assigned: 'badge-info',
  awaiting_departure: 'badge-warning',
  in_progress: 'badge-active',
  arrived: 'badge-active',
  completed: 'badge-active',
  cancelled: 'badge-inactive',
}

export default function RoutesPage() {
  const { profile, hasPermission } = useAuth()
  const navigate = useNavigate()
  const tz = profile?.company.timezone ?? 'UTC'
  const canView = hasPermission('routes_stops', 'view')
  const canManage = hasPermission('routes_stops', 'manage')
  const canViewTrips = hasPermission('trips', 'view')

  const [routes, setRoutes] = useState<RouteWithDetails[]>([])
  const [geofenceConfig, setGeofenceConfig] = useState<RouteGeofenceConfig>(DEFAULT_ROUTE_GEOFENCE_CONFIG)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tileError, setTileError] = useState(false)

  // Selection & filters
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null)
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'inactive'>('')
  const [showArchivedVersions, setShowArchivedVersions] = useState(false)
  const [detailTab, setDetailTab] = useState<DetailTab>('stops')

  // Map controls
  const [showGeofences, setShowGeofences] = useState(true)
  const [showDetectedStops, setShowDetectedStops] = useState(true)
  const [editGeometryMode, setEditGeometryMode] = useState(false)
  const [detectedStops, setDetectedStops] = useState<RouteDetectedStop[]>([])
  const [telemetryLoading, setTelemetryLoading] = useState(false)

  // Create / Edit route modal
  const [showRouteModal, setShowRouteModal] = useState(false)
  const [editingRoute, setEditingRoute] = useState<RouteWithDetails | null>(null)
  const [routeForm, setRouteForm] = useState({
    name: '',
    code: '',
    direction: 'inbound',
    status: 'active',
    notes: '',
  })
  const [draftStops, setDraftStops] = useState<DraftRouteStop[]>([])
  const [draftStopName, setDraftStopName] = useState('')

  // Add / Edit stop modal
  const [showStopModal, setShowStopModal] = useState(false)
  const [editingStop, setEditingStop] = useState<Stop | null>(null)
  const [activeRouteForStop, setActiveRouteForStop] = useState<RouteWithDetails | null>(null)
  const [stopForm, setStopForm] = useState({
    name: '',
    sequence_order: '',
    latitude: '',
    longitude: '',
    address: '',
    planned_arrival_offset_minutes: '',
    planned_departure_offset_minutes: '',
  })

  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Main Route Map refs
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<any>(null)
  const leafletRef = useRef<any>(null)
  const routeLayerRef = useRef<any>(null)
  const detectedLayerRef = useRef<any>(null)

  // Modal Geometry Map refs (for creating route geometry on map)
  const modalMapRef = useRef<HTMLDivElement>(null)
  const modalMapInstanceRef = useRef<any>(null)
  const modalLayerRef = useRef<any>(null)

  // Stable refs for Leaflet event callbacks
  const showStopModalRef = useRef(false)
  showStopModalRef.current = showStopModal
  const moveStopHandlerRef = useRef<(stopId: string, lat: number, lng: number) => void>(() => {})

  const load = useCallback(async (preserveRouteId?: string) => {
    if (!profile || !canView) return
    setLoading(true)
    setError(null)

    try {
      const companyId = profile.company.id
      const [settingsRes, routesRes, stopsRes, tripsRes] = await Promise.all([
        supabase
          .from('company_settings')
          .select(
            'stop_geofence_radius_meters, stop_dwell_seconds, route_corridor_meters, gps_live_tolerance_seconds, gps_delayed_grace_seconds, gps_stale_threshold_seconds',
          )
          .eq('company_id', companyId)
          .maybeSingle(),
        supabase.from('routes').select('*').eq('company_id', companyId).order('name'),
        supabase.from('stops').select('*').eq('company_id', companyId).order('sequence_order'),
        supabase
          .from('trips')
          .select(`
            id, route_id, status, shift_name, trip_type, is_delayed,
            scheduled_departure_at, scheduled_arrival_at,
            trip_assignments(
              status, vehicle_id,
              vehicles(id, registration, fleet_number, vehicle_type),
              drivers(id, name)
            ),
            trip_events(event_type, occurred_at)
          `)
          .eq('company_id', companyId)
          .not('route_id', 'is', null)
          .order('scheduled_departure_at', { ascending: false })
          .limit(400),
      ])

      const firstErr = settingsRes.error || routesRes.error || stopsRes.error || tripsRes.error
      if (firstErr) throw new Error(firstErr.message)

      setGeofenceConfig({
        stopGeofenceRadiusMeters: settingsRes.data?.stop_geofence_radius_meters ?? 150,
        stopDwellSeconds: settingsRes.data?.stop_dwell_seconds ?? 60,
        routeCorridorMeters: settingsRes.data?.route_corridor_meters ?? 250,
        gpsLiveToleranceSeconds: settingsRes.data?.gps_live_tolerance_seconds ?? 90,
        gpsDelayedGraceSeconds: settingsRes.data?.gps_delayed_grace_seconds ?? 120,
        gpsStaleThresholdSeconds: settingsRes.data?.gps_stale_threshold_seconds ?? 300,
      })

      const stopsByRoute = new Map<string, Stop[]>()
      for (const s of (stopsRes.data ?? []) as Stop[]) {
        const list = stopsByRoute.get(s.route_id) ?? []
        list.push(s)
        stopsByRoute.set(s.route_id, list)
      }

      const tripsByRoute = new Map<string, RouteTripSummary[]>()
      const assignedByRoute = new Map<string, Map<string, RouteAssignedVehicle>>()

      for (const raw of (tripsRes.data ?? []) as any[]) {
        if (!raw.route_id) continue
        const assign = Array.isArray(raw.trip_assignments) ? raw.trip_assignments[0] : raw.trip_assignments
        const activeAssign = assign && assign.status === 'active' ? assign : null
        const events = Array.isArray(raw.trip_events) ? raw.trip_events : []
        const depEvent = events.find((e: any) => e.event_type === 'departure')
        const arrEvent = events.find((e: any) => e.event_type === 'arrival')

        const tripRow: RouteTripSummary = {
          id: raw.id,
          status: raw.status,
          shift_name: raw.shift_name,
          trip_type: raw.trip_type,
          is_delayed: Boolean(raw.is_delayed),
          scheduled_departure_at: raw.scheduled_departure_at,
          scheduled_arrival_at: raw.scheduled_arrival_at,
          actual_departure_at: depEvent?.occurred_at ?? null,
          actual_arrival_at: arrEvent?.occurred_at ?? null,
          vehicle_id: activeAssign?.vehicles?.id ?? activeAssign?.vehicle_id ?? null,
          vehicle_registration: activeAssign?.vehicles?.registration ?? null,
          vehicle_fleet_number: activeAssign?.vehicles?.fleet_number ?? null,
          vehicle_type: activeAssign?.vehicles?.vehicle_type ?? null,
          driver_name: activeAssign?.drivers?.name ?? null,
        }

        const tList = tripsByRoute.get(raw.route_id) ?? []
        tList.push(tripRow)
        tripsByRoute.set(raw.route_id, tList)

        if (
          activeAssign?.vehicles &&
          ['scheduled', 'assigned', 'awaiting_departure', 'in_progress'].includes(raw.status)
        ) {
          const vehMap = assignedByRoute.get(raw.route_id) ?? new Map<string, RouteAssignedVehicle>()
          if (!vehMap.has(activeAssign.vehicles.id) || raw.status === 'in_progress') {
            vehMap.set(activeAssign.vehicles.id, {
              vehicle_id: activeAssign.vehicles.id,
              registration: activeAssign.vehicles.registration,
              fleet_number: activeAssign.vehicles.fleet_number,
              vehicle_type: activeAssign.vehicles.vehicle_type,
              driver_name: activeAssign.drivers?.name ?? null,
              trip_id: raw.id,
              trip_status: raw.status,
            })
          }
          assignedByRoute.set(raw.route_id, vehMap)
        }
      }

      const combined: RouteWithDetails[] = (routesRes.data ?? []).map(r => {
        const routeTrips = tripsByRoute.get(r.id) ?? []
        const assignedVehicles = Array.from((assignedByRoute.get(r.id) ?? new Map()).values())
        const historicalTripCount = routeTrips.filter(t =>
          ['in_progress', 'arrived', 'completed'].includes(t.status),
        ).length
        const scheduledTripCount = routeTrips.filter(t => t.status !== 'cancelled').length

        return {
          ...r,
          stops: stopsByRoute.get(r.id) ?? [],
          trips: routeTrips,
          assignedVehicles,
          historicalTripCount,
          scheduledTripCount,
        }
      })

      setRoutes(combined)
      const targetId = preserveRouteId ?? selectedRouteId
      if (targetId && combined.some(r => r.id === targetId)) {
        setSelectedRouteId(targetId)
      } else if (combined.length > 0) {
        const firstActive = combined.find(r => r.status === 'active') ?? combined[0]
        setSelectedRouteId(firstActive.id)
      } else {
        setSelectedRouteId(null)
      }
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load routes')
    } finally {
      setLoading(false)
    }
  }, [profile, canView])

  useEffect(() => {
    if (profile && canView) load()
  }, [profile, canView, load])

  const selectedRoute = useMemo(
    () => routes.find(r => r.id === selectedRouteId) ?? null,
    [routes, selectedRouteId],
  )

  const existingRouteNames = useMemo(
    () => new Set(routes.map(r => r.name.toLowerCase())),
    [routes],
  )

  // Load real detected vehicle stops for trips on the selected route
  useEffect(() => {
    if (!profile || !selectedRoute) {
      setDetectedStops([])
      return
    }
    const routeTrips = selectedRoute.trips.filter(t =>
      ['in_progress', 'arrived', 'completed'].includes(t.status),
    )
    if (routeTrips.length === 0) {
      setDetectedStops([])
      return
    }

    let cancelled = false
    setTelemetryLoading(true)

    const tripIds = routeTrips.slice(0, 15).map(t => t.id)
    const tripById = new Map(routeTrips.map(t => [t.id, t]))

    Promise.all([
      supabase
        .from('gps_points')
        .select('id, vehicle_id, trip_id, latitude, longitude, accuracy_meters, speed_kmh, heading_degrees, captured_at, received_at, is_backfilled')
        .eq('company_id', profile.company.id)
        .in('trip_id', tripIds)
        .order('captured_at', { ascending: false })
        .limit(500),
      supabase
        .from('trip_events')
        .select('id, trip_id, stop_id, event_type, event_source, occurred_at, latitude, longitude, notes, correction_reason')
        .eq('company_id', profile.company.id)
        .in('trip_id', tripIds)
        .in('event_type', ['stop_arrival', 'stop_departure']),
    ])
      .then(([gpsRes, evRes]) => {
        if (cancelled) return
        const pointsByTrip = new Map<string, any[]>()
        for (const p of gpsRes.data ?? []) {
          if (!p.trip_id) continue
          const list = pointsByTrip.get(p.trip_id) ?? []
          list.push(p)
          pointsByTrip.set(p.trip_id, list)
        }
        const eventsByTrip = new Map<string, any[]>()
        for (const e of evRes.data ?? []) {
          const list = eventsByTrip.get(e.trip_id) ?? []
          list.push(e)
          eventsByTrip.set(e.trip_id, list)
        }

        const allDetected: RouteDetectedStop[] = []
        for (const tid of tripIds) {
          const pts = pointsByTrip.get(tid) ?? []
          const evs = eventsByTrip.get(tid) ?? []
          if (pts.length === 0 && evs.length === 0) continue
          const res = detectStationaryStopEvents(pts, selectedRoute.stops, evs, {
            liveToleranceSeconds: geofenceConfig.gpsLiveToleranceSeconds,
            delayedGraceSeconds: geofenceConfig.gpsDelayedGraceSeconds,
            staleThresholdSeconds: geofenceConfig.gpsStaleThresholdSeconds,
            stopGeofenceRadiusMeters: geofenceConfig.stopGeofenceRadiusMeters,
            stopDwellSeconds: geofenceConfig.stopDwellSeconds,
          })
          const tripMeta = tripById.get(tid)
          for (const ev of res.events) {
            allDetected.push({
              ...ev,
              vehicleRegistration: tripMeta?.vehicle_registration ?? null,
              tripId: tid,
            })
          }
        }
        allDetected.sort((a, b) => Date.parse(b.arrivalAt) - Date.parse(a.arrivalAt))
        setDetectedStops(allDetected.slice(0, 30))
      })
      .finally(() => {
        if (!cancelled) setTelemetryLoading(false)
      })

    return () => { cancelled = true }
  }, [profile, selectedRoute, geofenceConfig])

  // Structural stop coordinate move handler (via drag in Edit Geometry mode)
  const handleDragMoveStop = useCallback(async (stopId: string, lat: number, lng: number) => {
    if (!profile || !selectedRoute || !canManage) return
    const roundedLat = Number(lat.toFixed(6))
    const roundedLng = Number(lng.toFixed(6))
    const res = await applyStructuralStopChange(profile.company.id, selectedRoute, existingRouteNames, {
      kind: 'move_coords',
      stopId,
      latitude: roundedLat,
      longitude: roundedLng,
    })
    if (res.error) {
      toast.error(res.error)
      load(selectedRoute.id)
      return
    }
    toast.success(
      res.versioned
        ? `Stop updated on new route v${selectedRoute.version + 1} (historical v${selectedRoute.version} preserved)`
        : 'Stop coordinates updated',
    )
    load(res.routeId)
  }, [profile, selectedRoute, canManage, existingRouteNames, load])

  useEffect(() => {
    moveStopHandlerRef.current = handleDragMoveStop
  }, [handleDragMoveStop])

  // Initialize Main Route Map
  useEffect(() => {
    if (!mapRef.current || !canView || loading) return
    let mounted = true
    async function initMap() {
      const L = (await import('leaflet')).default
      if (!mounted || !mapRef.current) return
      leafletRef.current = L
      if (!mapInstanceRef.current) {
        const map = L.map(mapRef.current).setView([20.5937, 78.9629], 5)
        const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '© OpenStreetMap contributors',
        })
        tiles.on('tileerror', () => setTileError(true))
        tiles.on('tileload', () => setTileError(false))
        tiles.addTo(map)
        map.on('click', (e: any) => {
          if (showStopModalRef.current) {
            setStopForm(f => ({
              ...f,
              latitude: e.latlng.lat.toFixed(6),
              longitude: e.latlng.lng.toFixed(6),
            }))
            toast.success('Stop coordinates selected from map')
          }
        })
        mapInstanceRef.current = map
      }
    }
    initMap()
    return () => {
      mounted = false
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove()
        mapInstanceRef.current = null
      }
      routeLayerRef.current = null
      detectedLayerRef.current = null
    }
  }, [canView, loading])

  // Sync planned route geometry, geofences, and ordered stop markers
  useEffect(() => {
    const L = leafletRef.current
    const map = mapInstanceRef.current
    if (!L || !map) return

    if (routeLayerRef.current) {
      routeLayerRef.current.remove()
      routeLayerRef.current = null
    }

    const stops = selectedRoute?.stops ?? []
    const geocodedStops = stops.filter(s => s.latitude != null && s.longitude != null)
    const coords = geocodedStops.map(s => [Number(s.latitude), Number(s.longitude)] as [number, number])

    if (coords.length === 0) return

    const group = L.layerGroup()

    // Draw actual stop-to-stop geometry when >= 2 geocoded stops exist
    if (coords.length >= 2) {
      L.polyline(coords, { color: '#2563eb', weight: 4, opacity: 0.78 }).addTo(group)
    }

    for (const s of geocodedStops) {
      const lat = Number(s.latitude)
      const lng = Number(s.longitude)
      const isSelected = s.id === selectedStopId

      if (showGeofences) {
        L.circle([lat, lng], {
          radius: geofenceConfig.stopGeofenceRadiusMeters,
          color: '#4f46e5',
          weight: 1,
          fillColor: '#6366f1',
          fillOpacity: 0.1,
        }).addTo(group)
      }

      const ring = isSelected ? 'box-shadow:0 0 0 4px rgba(37,99,235,0.4),0 2px 8px rgba(0,0,0,0.35);' : 'box-shadow:0 2px 6px rgba(0,0,0,0.3);'
      const icon = L.divIcon({
        html: `<div style="background:${isSelected ? '#1d4ed8' : '#4f46e5'};color:#ffffff;width:26px;height:26px;border-radius:9999px;border:2.5px solid #ffffff;${ring}font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center">${s.sequence_order}</div>`,
        className: '',
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      })

      const marker = L.marker([lat, lng], {
        icon,
        draggable: Boolean(canManage && editGeometryMode),
      })
        .bindPopup(
          `<div style="font-size:12px;">
            <strong>Planned Stop #${s.sequence_order}: ${escapeHtml(s.name)}</strong>
            ${s.address ? `<br/>${escapeHtml(s.address)}` : ''}
            <br/><span style="color:#4f46e5;">Geofence radius: ${geofenceConfig.stopGeofenceRadiusMeters}m</span>
          </div>`,
        )
        .on('click', () => setSelectedStopId(s.id))
        .addTo(group)

      if (canManage && editGeometryMode) {
        marker.on('dragend', (ev: any) => {
          const pos = ev.target.getLatLng()
          moveStopHandlerRef.current(s.id, pos.lat, pos.lng)
        })
      }
    }

    group.addTo(map)
    routeLayerRef.current = group
    map.fitBounds(coords, { padding: [40, 40], maxZoom: 14 })
  }, [selectedRoute, selectedStopId, showGeofences, geofenceConfig.stopGeofenceRadiusMeters, editGeometryMode, canManage])

  // Sync detected vehicle stops layer (clearly distinguished from planned stops)
  useEffect(() => {
    const L = leafletRef.current
    const map = mapInstanceRef.current
    if (!L || !map) return

    if (detectedLayerRef.current) {
      detectedLayerRef.current.remove()
      detectedLayerRef.current = null
    }

    if (!showDetectedStops || detectedStops.length === 0) return

    const group = L.layerGroup()
    for (const ds of detectedStops) {
      const bg = ds.classification === 'planned_stop' ? '#0ea5e9' : '#d97706'
      const icon = L.divIcon({
        html: `<div style="background:${bg};color:#ffffff;width:18px;height:18px;border-radius:4px;transform:rotate(45deg);border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;"><span style="transform:rotate(-45deg);font-size:9px;font-weight:800;">S</span></div>`,
        className: '',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      })
      L.marker([ds.latitude, ds.longitude], { icon })
        .bindPopup(
          `<div style="font-size:12px;">
            <strong>${ds.classification === 'planned_stop' ? 'Vehicle Stop at Planned Stop' : 'Detected Unplanned Stop'}</strong>
            <br/>${escapeHtml(ds.label)}${ds.vehicleRegistration ? ` · ${escapeHtml(ds.vehicleRegistration)}` : ''}
            <br/>Arr: ${escapeHtml(formatDateTimeInZone(ds.arrivalAt, tz))}
            <br/>Duration: ${escapeHtml(formatDurationSeconds(ds.durationSeconds))}
          </div>`,
        )
        .addTo(group)
    }
    group.addTo(map)
    detectedLayerRef.current = group
  }, [showDetectedStops, detectedStops, tz])

  // Modal Map for Create Route Geometry builder
  useEffect(() => {
    if (!showRouteModal || editingRoute || !modalMapRef.current) {
      if (modalMapInstanceRef.current) {
        modalMapInstanceRef.current.remove()
        modalMapInstanceRef.current = null
        modalLayerRef.current = null
      }
      return
    }

    let mounted = true
    async function initModalMap() {
      const L = (await import('leaflet')).default
      if (!mounted || !modalMapRef.current) return
      if (!modalMapInstanceRef.current) {
        const map = L.map(modalMapRef.current).setView([20.5937, 78.9629], 5)
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '© OpenStreetMap',
        }).addTo(map)
        map.on('click', (e: any) => {
          setDraftStops(prev => {
            const idx = prev.length + 1
            const customName = draftStopName.trim()
            return [
              ...prev,
              {
                tempId: `draft-${Date.now()}-${idx}`,
                name: customName || `Stop ${idx}`,
                latitude: Number(e.latlng.lat.toFixed(6)),
                longitude: Number(e.latlng.lng.toFixed(6)),
                plannedArrivalOffset: String((idx - 1) * 10),
                plannedDepartureOffset: String((idx - 1) * 10),
              },
            ]
          })
          setDraftStopName('')
        })
        modalMapInstanceRef.current = map
        setTimeout(() => map.invalidateSize(), 150)
      }

      const map = modalMapInstanceRef.current
      if (modalLayerRef.current) modalLayerRef.current.remove()
      const group = L.layerGroup()
      const coords = draftStops.map(s => [s.latitude, s.longitude] as [number, number])
      if (coords.length >= 2) {
        L.polyline(coords, { color: '#2563eb', weight: 3.5 }).addTo(group)
      }
      draftStops.forEach((s, i) => {
        const icon = L.divIcon({
          html: `<div style="background:#2563eb;color:#fff;width:22px;height:22px;border-radius:9999px;border:2px solid #fff;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center">${i + 1}</div>`,
          className: '',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        })
        L.marker([s.latitude, s.longitude], { icon }).bindPopup(escapeHtml(s.name)).addTo(group)
      })
      group.addTo(map)
      modalLayerRef.current = group
    }
    initModalMap()
    return () => { mounted = false }
  }, [showRouteModal, editingRoute, draftStops, draftStopName])

  async function saveRoute() {
    if (!profile) return
    setFormError(null)
    if (!routeForm.name.trim()) {
      setFormError('Route name is required.')
      return
    }
    setSaving(true)

    if (editingRoute) {
      const { error: saveErr } = await supabase
        .from('routes')
        .update({
          name: routeForm.name.trim(),
          code: routeForm.code.trim() || null,
          direction: routeForm.direction as any,
          status: routeForm.status,
          notes: routeForm.notes.trim() || null,
          version: editingRoute.version + 1,
        })
        .eq('id', editingRoute.id)

      setSaving(false)
      if (saveErr) {
        setFormError(saveErr.code === '23505' ? 'A route with this name already exists.' : saveErr.message)
      } else {
        toast.success('Route updated')
        setShowRouteModal(false)
        load(editingRoute.id)
      }
      return
    }

    // Creating new route (+ optional map-plotted initial stops)
    const { data: created, error: createErr } = await supabase
      .from('routes')
      .insert({
        company_id: profile.company.id,
        name: routeForm.name.trim(),
        code: routeForm.code.trim() || null,
        direction: routeForm.direction as any,
        status: routeForm.status,
        notes: routeForm.notes.trim() || null,
      })
      .select('id')
      .single()

    if (createErr || !created) {
      setSaving(false)
      setFormError(createErr?.code === '23505' ? 'A route with this name already exists.' : (createErr?.message ?? 'Failed to create route'))
      return
    }

    if (draftStops.length > 0) {
      const stopPayloads = draftStops.map((s, idx) => ({
        company_id: profile.company.id,
        route_id: created.id,
        name: s.name.trim() || `Stop ${idx + 1}`,
        sequence_order: idx + 1,
        latitude: s.latitude,
        longitude: s.longitude,
        planned_arrival_offset_minutes: s.plannedArrivalOffset ? parseInt(s.plannedArrivalOffset, 10) : null,
        planned_departure_offset_minutes: s.plannedDepartureOffset ? parseInt(s.plannedDepartureOffset, 10) : null,
      }))
      const { error: stopsErr } = await supabase.from('stops').insert(stopPayloads)
      if (stopsErr) {
        toast.error(`Route created, but stops failed: ${stopsErr.message}`)
      }
    }

    setSaving(false)
    toast.success('Route created')
    setShowRouteModal(false)
    setDraftStops([])
    load(created.id)
  }

  async function toggleRouteStatus(route: RouteWithDetails) {
    const nextStatus = route.status === 'active' ? 'inactive' : 'active'
    const { error: updErr } = await supabase.from('routes').update({ status: nextStatus }).eq('id', route.id)
    if (updErr) toast.error(updErr.message)
    else {
      toast.success(`Route marked ${nextStatus}`)
      load(route.id)
    }
  }

  async function saveStop() {
    if (!activeRouteForStop || !profile) return
    setFormError(null)
    const seq = parseInt(stopForm.sequence_order, 10)
    if (!stopForm.name.trim() || !Number.isFinite(seq) || seq < 1) {
      setFormError('Stop name and a positive sequence number are required.')
      return
    }
    const lat = stopForm.latitude.trim() ? parseFloat(stopForm.latitude) : null
    const lng = stopForm.longitude.trim() ? parseFloat(stopForm.longitude) : null
    if (lat !== null && (Number.isNaN(lat) || lat < -90 || lat > 90)) {
      setFormError('Latitude must be between -90 and 90.')
      return
    }
    if (lng !== null && (Number.isNaN(lng) || lng < -180 || lng > 180)) {
      setFormError('Longitude must be between -180 and 180.')
      return
    }

    const arrOff = stopForm.planned_arrival_offset_minutes.trim()
      ? parseInt(stopForm.planned_arrival_offset_minutes, 10)
      : null
    const depOff = stopForm.planned_departure_offset_minutes.trim()
      ? parseInt(stopForm.planned_departure_offset_minutes, 10)
      : null

    setSaving(true)
    const payload = {
      name: stopForm.name.trim(),
      sequence_order: seq,
      latitude: lat,
      longitude: lng,
      address: stopForm.address.trim() || null,
      planned_arrival_offset_minutes: arrOff,
      planned_departure_offset_minutes: depOff,
    }

    const res = await applyStructuralStopChange(
      profile.company.id,
      activeRouteForStop,
      existingRouteNames,
      editingStop ? { kind: 'edit', stopId: editingStop.id, payload } : { kind: 'add', payload },
    )
    setSaving(false)

    if (res.error) {
      setFormError(res.error.includes('unique') ? `Sequence #${seq} already exists on this route.` : res.error)
      return
    }

    toast.success(
      res.versioned
        ? `${editingStop ? 'Stop updated' : 'Stop added'} on new route v${activeRouteForStop.version + 1} (v${activeRouteForStop.version} preserved for historical trips)`
        : editingStop
        ? 'Stop updated'
        : 'Stop added',
    )
    setShowStopModal(false)
    load(res.routeId)
  }

  async function reorderStop(route: RouteWithDetails, index: number, direction: -1 | 1) {
    if (!profile) return
    const targetIdx = index + direction
    if (targetIdx < 0 || targetIdx >= route.stops.length) return
    const current = route.stops[index]
    const target = route.stops[targetIdx]

    const res = await applyStructuralStopChange(profile.company.id, route, existingRouteNames, {
      kind: 'reorder',
      stopIdA: current.id,
      seqA: current.sequence_order,
      stopIdB: target.id,
      seqB: target.sequence_order,
    })
    if (res.error) toast.error(res.error)
    else {
      toast.success(
        res.versioned
          ? `Stops reordered on new route v${route.version + 1}`
          : 'Stop order updated',
      )
      load(res.routeId)
    }
  }

  async function deleteStop(route: RouteWithDetails, stopId: string) {
    if (!profile || !confirm('Remove this stop from the route?')) return
    const res = await applyStructuralStopChange(profile.company.id, route, existingRouteNames, {
      kind: 'delete',
      stopId,
    })
    if (res.error) toast.error(res.error)
    else {
      toast.success(
        res.versioned
          ? `Stop removed on new route v${route.version + 1} (v${route.version} preserved)`
          : 'Stop removed',
      )
      load(res.routeId)
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return routes.filter(r => {
      const isArchived = /\(v\d+(?:-\d+)?\)$/.test(r.name) && r.status === 'inactive'
      if (!showArchivedVersions && isArchived) return false
      if (statusFilter && r.status !== statusFilter) return false
      if (!q) return true
      return (
        r.name.toLowerCase().includes(q) ||
        (r.code ?? '').toLowerCase().includes(q) ||
        (r.notes ?? '').toLowerCase().includes(q)
      )
    })
  }, [routes, search, statusFilter, showArchivedVersions])

  if (!canView) {
    return <PermissionDeniedState area="Routes & Stops" roleName={profile?.role.name} />
  }

  const selectedGeocodedCount = selectedRoute
    ? selectedRoute.stops.filter(s => s.latitude != null && s.longitude != null).length
    : 0
  const hasRouteGeometry = selectedGeocodedCount >= 2

  const performance = selectedRoute
    ? computeRoutePerformance(selectedRoute.trips)
    : null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Routes & Stops"
        subtitle={`${filtered.length} routes · Geofence radius ${geofenceConfig.stopGeofenceRadiusMeters}m · Stationary threshold ${geofenceConfig.stopDwellSeconds}s`}
        actions={canManage ? (
          <button
            className="btn-primary"
            onClick={() => {
              setEditingRoute(null)
              setFormError(null)
              setDraftStops([])
              setDraftStopName('')
              setRouteForm({ name: '', code: '', direction: 'inbound', status: 'active', notes: '' })
              setShowRouteModal(true)
            }}
          >
            <Plus size={16} /> Add Route
          </button>
        ) : undefined}
      />

      {error ? (
        <ErrorState message={error} onRetry={() => load()} />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* 1. Route Listing (Left column) */}
          <div className="card xl:col-span-5 flex flex-col max-h-[780px]">
            <div className="p-4 border-b border-gray-100 space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    className="input pl-9 py-1.5 text-sm"
                    placeholder="Search name, code, description…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </div>
                <select
                  className="input w-auto py-1.5 text-sm"
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value as any)}
                >
                  <option value="">All statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showArchivedVersions}
                  onChange={e => setShowArchivedVersions(e.target.checked)}
                />
                Show archived historical route versions
              </label>
            </div>

            {loading ? (
              <div className="flex justify-center py-16"><LoadingSpinner /></div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<RouteIcon size={44} />}
                title="No routes configured"
                description="Create routes and ordered stops to assign trips and monitor route adherence."
                action={canManage ? (
                  <button
                    className="btn-primary"
                    onClick={() => {
                      setEditingRoute(null)
                      setFormError(null)
                      setDraftStops([])
                      setRouteForm({ name: '', code: '', direction: 'inbound', status: 'active', notes: '' })
                      setShowRouteModal(true)
                    }}
                  >
                    <Plus size={15} /> Create Route
                  </button>
                ) : undefined}
              />
            ) : (
              <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
                {filtered.map(route => {
                  const isSelected = route.id === selectedRouteId
                  return (
                    <div
                      key={route.id}
                      onClick={() => {
                        setSelectedRouteId(route.id)
                        setSelectedStopId(null)
                        setEditGeometryMode(false)
                      }}
                      className={`p-4 cursor-pointer transition hover:bg-gray-50 ${
                        isSelected ? 'bg-blue-50/70 border-l-4 border-l-brand-600' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-gray-900">{route.name}</span>
                            {route.code && (
                              <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-mono">
                                {route.code}
                              </span>
                            )}
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                              v{route.version}
                            </span>
                          </div>
                          {route.notes && (
                            <p className="text-xs text-gray-500 mt-1 line-clamp-2">{route.notes}</p>
                          )}
                        </div>
                        <span className={route.status === 'active' ? 'badge-active shrink-0' : 'badge-inactive shrink-0'}>
                          {route.status}
                        </span>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={12} className="text-indigo-500" />
                            <strong>{route.stops.length}</strong> stops
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Truck size={12} className="text-blue-500" />
                            <strong>{route.assignedVehicles.length}</strong> vehicles
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Calendar size={12} className="text-green-600" />
                            <strong>{route.scheduledTripCount}</strong> trips
                          </span>
                        </div>

                        {canManage && (
                          <div className="flex items-center gap-1.5" onClick={e => e.stopPropagation()}>
                            <button
                              className="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-200/70"
                              title="Edit route"
                              onClick={() => {
                                setEditingRoute(route)
                                setFormError(null)
                                setRouteForm({
                                  name: route.name,
                                  code: route.code ?? '',
                                  direction: route.direction ?? 'inbound',
                                  status: route.status,
                                  notes: route.notes ?? '',
                                })
                                setShowRouteModal(true)
                              }}
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              className="btn-secondary py-0.5 px-2 text-[11px]"
                              onClick={() => toggleRouteStatus(route)}
                            >
                              {route.status === 'active' ? 'Deactivate' : 'Activate'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* 3, 4 & 5. Route Map + Route Detail Panel (Right column) */}
          <div className="xl:col-span-7 space-y-6">
            {/* Map card */}
            <div className="card overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-gray-900">
                    {selectedRoute ? `${selectedRoute.name} (v${selectedRoute.version})` : 'Route Geometry & Stops Map'}
                  </h2>
                  <p className="text-xs text-gray-500">
                    {showStopModal
                      ? 'Click anywhere on the map to set the stop latitude & longitude.'
                      : editGeometryMode
                      ? 'Drag any numbered stop marker to reposition coordinates.'
                      : 'Click a stop marker to inspect or select it.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-gray-600 cursor-pointer">
                    <input type="checkbox" checked={showGeofences} onChange={e => setShowGeofences(e.target.checked)} />
                    Geofences ({geofenceConfig.stopGeofenceRadiusMeters}m)
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-gray-600 cursor-pointer">
                    <input type="checkbox" checked={showDetectedStops} onChange={e => setShowDetectedStops(e.target.checked)} />
                    Detected vehicle stops
                  </label>
                  {canManage && selectedRoute && selectedGeocodedCount > 0 && (
                    <button
                      onClick={() => setEditGeometryMode(m => !m)}
                      className={`py-1 px-2.5 rounded-lg border font-medium transition inline-flex items-center gap-1 ${
                        editGeometryMode
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      <Move size={12} /> {editGeometryMode ? 'Done Editing' : 'Edit Geometry'}
                    </button>
                  )}
                </div>
              </div>

              {tileError && (
                <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-800">
                  Map tiles failed to load. Stop coordinates and route tables remain available below.
                </div>
              )}

              <div className="relative h-80 bg-gray-50">
                {selectedRoute && !hasRouteGeometry && (
                  <div className="absolute inset-0 z-10 pointer-events-none flex flex-col items-center justify-center bg-gray-50/80 px-4 text-center">
                    <MapPin size={30} className="text-gray-300 mb-2" />
                    <p className="text-sm font-medium text-gray-600">Route geometry has not been configured</p>
                    <p className="text-xs text-gray-400 max-w-sm mt-1">
                      {selectedGeocodedCount === 1
                        ? 'Only 1 stop has coordinates. Add coordinates to at least 2 ordered stops to draw the route path.'
                        : 'Add stops with latitude and longitude coordinates (or click the map while adding a stop) to define route geometry.'}
                    </p>
                  </div>
                )}
                <div ref={mapRef} className="h-full w-full" />
              </div>

              {/* Legend */}
              <div className="px-4 py-2 bg-gray-50 border-t border-gray-100 flex flex-wrap items-center gap-4 text-[11px] text-gray-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full bg-indigo-600 inline-block" /> Planned stop (numbered)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full border border-indigo-500 bg-indigo-500/15 inline-block" /> Stop geofence ({geofenceConfig.stopGeofenceRadiusMeters}m)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rotate-45 bg-sky-500 inline-block" /> Vehicle stop at planned stop
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rotate-45 bg-amber-600 inline-block" /> Detected unplanned vehicle stop
                </span>
              </div>
            </div>

            {/* Selected Route Detail Card */}
            {selectedRoute ? (
              <div className="card">
                <div className="px-5 py-3.5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-semibold text-gray-900">{selectedRoute.name}</h3>
                      {selectedRoute.direction && (
                        <span className="text-xs capitalize px-2 py-0.5 rounded bg-gray-100 text-gray-600">
                          {selectedRoute.direction.replace('_', ' ')}
                        </span>
                      )}
                      {selectedRoute.historicalTripCount > 0 && (
                        <span className="text-xs px-2 py-0.5 rounded bg-amber-50 text-amber-800 inline-flex items-center gap-1">
                          <Info size={11} /> Versioned ({selectedRoute.historicalTripCount} historical trips preserved on v{selectedRoute.version})
                        </span>
                      )}
                    </div>
                  </div>
                  {canManage && (
                    <button
                      className="btn-primary py-1.5 px-3 text-xs"
                      onClick={() => {
                        setActiveRouteForStop(selectedRoute)
                        setEditingStop(null)
                        setFormError(null)
                        const maxSeq = selectedRoute.stops.reduce((m, s) => Math.max(m, s.sequence_order), 0)
                        setStopForm({
                          name: '',
                          sequence_order: String(maxSeq + 1),
                          latitude: '',
                          longitude: '',
                          address: '',
                          planned_arrival_offset_minutes: '',
                          planned_departure_offset_minutes: '',
                        })
                        setShowStopModal(true)
                      }}
                    >
                      <Plus size={13} /> Add Stop
                    </button>
                  )}
                </div>

                {/* Detail Tabs */}
                <div className="px-5 border-b border-gray-100 flex gap-5 text-xs font-medium overflow-x-auto">
                  {([
                    { id: 'stops', label: `Stops & Geofence (${selectedRoute.stops.length})` },
                    { id: 'trips', label: `Trips & Vehicles (${selectedRoute.trips.length} trips · ${selectedRoute.assignedVehicles.length} vehicles)` },
                    { id: 'performance', label: `Performance & Detected Stops (${detectedStops.length})` },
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

                {/* Tab 1: Stops & Geofence */}
                {detailTab === 'stops' && (
                  <div className="p-4 space-y-3">
                    <div className="p-3 bg-indigo-50/60 border border-indigo-100 rounded-lg text-xs text-indigo-900 flex flex-wrap items-center gap-4">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Shield size={13} /> Company Geofence Policy:
                      </span>
                      <span>Stop radius: <strong>{geofenceConfig.stopGeofenceRadiusMeters}m</strong></span>
                      <span>Min dwell: <strong>{geofenceConfig.stopDwellSeconds}s</strong></span>
                      <span>Route corridor: <strong>{geofenceConfig.routeCorridorMeters}m</strong></span>
                    </div>

                    {selectedRoute.stops.length === 0 ? (
                      <p className="text-sm text-gray-400 py-6 text-center">
                        No stops configured for this route yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {selectedRoute.stops.map((stop, idx) => (
                          <div
                            key={stop.id}
                            onClick={() => {
                              setSelectedStopId(stop.id)
                              if (mapInstanceRef.current && stop.latitude != null && stop.longitude != null) {
                                mapInstanceRef.current.setView([Number(stop.latitude), Number(stop.longitude)], 15)
                              }
                            }}
                            className={`flex items-center gap-3 py-2.5 px-2 rounded cursor-pointer hover:bg-gray-50 ${
                              selectedStopId === stop.id ? 'bg-blue-50' : ''
                            }`}
                          >
                            <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                              {stop.sequence_order}
                            </span>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-gray-900">{stop.name}</p>
                              <div className="flex flex-wrap gap-3 text-xs text-gray-500 mt-0.5">
                                {stop.address && <span>{stop.address}</span>}
                                {(stop.planned_arrival_offset_minutes != null || stop.planned_departure_offset_minutes != null) && (
                                  <span>
                                    Offset: Arr +{stop.planned_arrival_offset_minutes ?? '—'}m / Dep +{stop.planned_departure_offset_minutes ?? '—'}m
                                  </span>
                                )}
                                {stop.latitude != null && stop.longitude != null ? (
                                  <span className="font-mono">
                                    {Number(stop.latitude).toFixed(5)}, {Number(stop.longitude).toFixed(5)}
                                  </span>
                                ) : (
                                  <span className="text-amber-600">No coordinates</span>
                                )}
                              </div>
                            </div>

                            {canManage && (
                              <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                                <button
                                  disabled={idx === 0}
                                  onClick={() => reorderStop(selectedRoute, idx, -1)}
                                  className="p-1 rounded text-gray-400 hover:text-gray-700 disabled:opacity-30"
                                  title="Move up"
                                >
                                  <ArrowUp size={13} />
                                </button>
                                <button
                                  disabled={idx === selectedRoute.stops.length - 1}
                                  onClick={() => reorderStop(selectedRoute, idx, 1)}
                                  className="p-1 rounded text-gray-400 hover:text-gray-700 disabled:opacity-30"
                                  title="Move down"
                                >
                                  <ArrowDown size={13} />
                                </button>
                                <button
                                  onClick={() => {
                                    setActiveRouteForStop(selectedRoute)
                                    setEditingStop(stop)
                                    setFormError(null)
                                    setStopForm({
                                      name: stop.name,
                                      sequence_order: String(stop.sequence_order),
                                      latitude: stop.latitude?.toString() ?? '',
                                      longitude: stop.longitude?.toString() ?? '',
                                      address: stop.address ?? '',
                                      planned_arrival_offset_minutes: stop.planned_arrival_offset_minutes?.toString() ?? '',
                                      planned_departure_offset_minutes: stop.planned_departure_offset_minutes?.toString() ?? '',
                                    })
                                    setShowStopModal(true)
                                  }}
                                  className="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-200"
                                  title="Edit stop"
                                >
                                  <Edit2 size={13} />
                                </button>
                                <button
                                  onClick={() => deleteStop(selectedRoute, stop.id)}
                                  className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50"
                                  title="Remove stop"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 2: Trips & Assigned Vehicles */}
                {detailTab === 'trips' && (
                  <div className="p-4 space-y-4">
                    <div>
                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
                        Vehicles Currently Assigned ({selectedRoute.assignedVehicles.length})
                      </p>
                      {selectedRoute.assignedVehicles.length === 0 ? (
                        <p className="text-xs text-gray-400">No vehicles currently assigned to active or upcoming trips on this route.</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {selectedRoute.assignedVehicles.map(av => (
                            <div
                              key={av.vehicle_id}
                              className="px-3 py-2 rounded-lg border border-gray-200 bg-gray-50 text-xs flex items-center gap-2"
                            >
                              <Truck size={14} className="text-brand-600" />
                              <div>
                                <span className="font-mono font-semibold text-gray-900">{av.registration}</span>
                                {av.fleet_number && <span className="text-gray-400 ml-1">({av.fleet_number})</span>}
                                <p className="text-gray-500">
                                  {av.driver_name ?? 'No driver'} · <span className="capitalize">{av.trip_status.replace(/_/g, ' ')}</span>
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
                        Trips Using This Route ({selectedRoute.trips.length})
                      </p>
                      {selectedRoute.trips.length === 0 ? (
                        <p className="text-xs text-gray-400 py-4 text-center">No trips scheduled on this route yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead className="bg-gray-50 text-gray-500 uppercase">
                              <tr>
                                <th className="px-3 py-2 text-left">Shift</th>
                                <th className="px-3 py-2 text-left">Vehicle · Driver</th>
                                <th className="px-3 py-2 text-left">Sched. Dep.</th>
                                <th className="px-3 py-2 text-left">Actual Dep.</th>
                                <th className="px-3 py-2 text-left">Status</th>
                                <th className="px-3 py-2 text-left"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {selectedRoute.trips.map(t => (
                                <tr key={t.id} className="hover:bg-gray-50">
                                  <td className="px-3 py-2 text-gray-800 font-medium">{t.shift_name ?? t.trip_type.replace('_', ' ')}</td>
                                  <td className="px-3 py-2 text-gray-600">
                                    {t.vehicle_registration ? `${t.vehicle_registration} · ${t.driver_name ?? '—'}` : 'Unassigned'}
                                  </td>
                                  <td className="px-3 py-2 text-gray-600">{formatDateTimeInZone(t.scheduled_departure_at, tz)}</td>
                                  <td className="px-3 py-2 text-gray-700">{formatTimeInZone(t.actual_departure_at, tz)}</td>
                                  <td className="px-3 py-2">
                                    <span className={TRIP_STATUS_BADGE[t.status] ?? 'badge-inactive'}>
                                      {t.status.replace(/_/g, ' ')}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    {canViewTrips && (
                                      <button
                                        onClick={() => navigate(`/trips?tripId=${t.id}`)}
                                        className="text-brand-600 hover:underline inline-flex items-center gap-0.5"
                                      >
                                        Open <ExternalLink size={11} />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Tab 3: Performance & Detected Stops */}
                {detailTab === 'performance' && performance && (
                  <div className="p-4 space-y-5">
                    <div>
                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        <BarChart2 size={13} /> Route Performance (Real Trip Events)
                      </p>
                      {performance.tripsWithDepartureData === 0 && performance.completedCount === 0 ? (
                        <p className="text-xs text-gray-400 py-3">
                          No completed trips or recorded departure/arrival events exist for this route yet.
                        </p>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          <div className="p-3 rounded-lg bg-gray-50">
                            <p className="text-gray-500">Completed / Arrived</p>
                            <p className="text-lg font-bold text-gray-900 mt-0.5">{performance.completedCount}</p>
                          </div>
                          <div className="p-3 rounded-lg bg-gray-50">
                            <p className="text-gray-500">On-Time Departures</p>
                            <p className="text-lg font-bold text-green-700 mt-0.5">
                              {performance.tripsWithDepartureData > 0
                                ? `${Math.round((performance.onTimeDepartures / performance.tripsWithDepartureData) * 100)}%`
                                : '—'}
                            </p>
                          </div>
                          <div className="p-3 rounded-lg bg-gray-50">
                            <p className="text-gray-500">Avg. Dep. Variance</p>
                            <p className="text-lg font-bold text-gray-900 mt-0.5">
                              {performance.avgDepartureVarianceMin != null
                                ? `${performance.avgDepartureVarianceMin > 0 ? '+' : ''}${performance.avgDepartureVarianceMin}m`
                                : '—'}
                            </p>
                          </div>
                          <div className="p-3 rounded-lg bg-gray-50">
                            <p className="text-gray-500">Avg. Arr. Variance</p>
                            <p className="text-lg font-bold text-gray-900 mt-0.5">
                              {performance.avgArrivalVarianceMin != null
                                ? `${performance.avgArrivalVarianceMin > 0 ? '+' : ''}${performance.avgArrivalVarianceMin}m`
                                : '—'}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
                        Confirmed Vehicle Stops Detected on Route ({detectedStops.length})
                      </p>
                      {telemetryLoading ? (
                        <div className="flex justify-center py-4"><LoadingSpinner size="sm" /></div>
                      ) : detectedStops.length === 0 ? (
                        <p className="text-xs text-gray-400">
                          No stationary vehicle stop events detected yet for trips on this route.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-60 overflow-y-auto">
                          {detectedStops.map(ds => (
                            <div key={ds.id} className="p-2.5 rounded-lg bg-gray-50 border border-gray-100 text-xs flex items-center justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold text-gray-900">{ds.label}</span>
                                  <span className={ds.classification === 'planned_stop' ? 'badge-info' : 'badge-warning'}>
                                    {ds.classification === 'planned_stop' ? 'Planned stop' : 'Detected stop'}
                                  </span>
                                  {ds.vehicleRegistration && <span className="font-mono text-gray-600">{ds.vehicleRegistration}</span>}
                                </div>
                                <p className="text-gray-500 mt-0.5">
                                  Arr: {formatDateTimeInZone(ds.arrivalAt, tz)} · Duration: <strong>{formatDurationSeconds(ds.durationSeconds)}</strong>
                                </p>
                              </div>
                              <button
                                onClick={() => {
                                  if (mapInstanceRef.current) {
                                    mapInstanceRef.current.setView([ds.latitude, ds.longitude], 16)
                                  }
                                }}
                                className="btn-secondary py-1 px-2 text-[11px] shrink-0"
                              >
                                <Crosshair size={11} /> Map
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Create / Edit Route Modal (with interactive map geometry builder on create) */}
      <Modal
        open={showRouteModal}
        onClose={() => setShowRouteModal(false)}
        title={editingRoute ? `Edit Route (v${editingRoute.version})` : 'Create Route'}
        size="xl"
      >
        <div className="space-y-4">
          {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{formError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Route Name *</label>
              <input className="input" value={routeForm.name} onChange={e => setRouteForm(f => ({ ...f, name: e.target.value }))} />
            </div>
            <div>
              <label className="label">Route Code</label>
              <input className="input" value={routeForm.code} onChange={e => setRouteForm(f => ({ ...f, code: e.target.value }))} placeholder="e.g. R-101" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Direction</label>
              <select className="input" value={routeForm.direction} onChange={e => setRouteForm(f => ({ ...f, direction: e.target.value }))}>
                <option value="inbound">Inbound</option>
                <option value="outbound">Outbound</option>
                <option value="circular">Circular</option>
                <option value="ad_hoc">Ad Hoc</option>
              </select>
            </div>
            <div>
              <label className="label">Status</label>
              <select className="input" value={routeForm.status} onChange={e => setRouteForm(f => ({ ...f, status: e.target.value }))}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label">Description / Notes</label>
            <textarea className="input" rows={2} value={routeForm.notes} onChange={e => setRouteForm(f => ({ ...f, notes: e.target.value }))} placeholder="Corridor description or operational notes…" />
          </div>

          {!editingRoute && (
            <div className="border border-gray-200 rounded-xl p-3 space-y-2.5 bg-gray-50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-gray-800">Map-based Route Geometry (Optional)</p>
                  <p className="text-[11px] text-gray-500">Click points on the map in order to define planned stops and route path.</p>
                </div>
                <input
                  className="input py-1 text-xs w-44"
                  placeholder="Next stop name (optional)"
                  value={draftStopName}
                  onChange={e => setDraftStopName(e.target.value)}
                />
              </div>
              <div className="h-52 rounded-lg overflow-hidden border border-gray-200 bg-white">
                <div ref={modalMapRef} className="h-full w-full" />
              </div>
              {draftStops.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {draftStops.map((s, idx) => (
                    <span key={s.tempId} className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white border border-gray-200 text-xs">
                      <span className="font-bold text-indigo-600">{idx + 1}.</span>
                      <span>{s.name}</span>
                      <button
                        type="button"
                        onClick={() => setDraftStops(prev => prev.filter(item => item.tempId !== s.tempId))}
                        className="text-gray-400 hover:text-red-600"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowRouteModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={saveRoute} disabled={saving || !routeForm.name.trim()}>
              {saving ? <LoadingSpinner size="sm" /> : null}
              {editingRoute ? 'Save Changes' : 'Create Route'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Add / Edit Stop Modal */}
      <Modal
        open={showStopModal}
        onClose={() => setShowStopModal(false)}
        title={editingStop ? 'Edit Stop' : 'Add Stop'}
      >
        <div className="space-y-4">
          {activeRouteForStop && activeRouteForStop.historicalTripCount > 0 && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-start gap-2">
              <CheckCircle size={14} className="shrink-0 mt-0.5" />
              <span>
                This route has {activeRouteForStop.historicalTripCount} historical trip(s). Saving will preserve v{activeRouteForStop.version} intact and create v{activeRouteForStop.version + 1}.
              </span>
            </div>
          )}
          {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{formError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Stop Name *</label>
              <input className="input" value={stopForm.name} onChange={e => setStopForm(f => ({ ...f, name: e.target.value }))} />
            </div>
            <div>
              <label className="label">Sequence *</label>
              <input type="number" className="input" value={stopForm.sequence_order} onChange={e => setStopForm(f => ({ ...f, sequence_order: e.target.value }))} min={1} />
            </div>
          </div>
          <div>
            <label className="label">Address</label>
            <input className="input" value={stopForm.address} onChange={e => setStopForm(f => ({ ...f, address: e.target.value }))} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Latitude (-90 to 90)</label>
              <input type="number" step="any" className="input" value={stopForm.latitude} onChange={e => setStopForm(f => ({ ...f, latitude: e.target.value }))} />
            </div>
            <div>
              <label className="label">Longitude (-180 to 180)</label>
              <input type="number" step="any" className="input" value={stopForm.longitude} onChange={e => setStopForm(f => ({ ...f, longitude: e.target.value }))} />
            </div>
          </div>
          <p className="text-[11px] text-gray-500">
            Tip: You can also click anywhere on the Route Map behind this dialog to auto-fill latitude and longitude.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Planned Arrival Offset (min)</label>
              <input type="number" min={0} className="input" value={stopForm.planned_arrival_offset_minutes} onChange={e => setStopForm(f => ({ ...f, planned_arrival_offset_minutes: e.target.value }))} />
            </div>
            <div>
              <label className="label">Planned Departure Offset (min)</label>
              <input type="number" min={0} className="input" value={stopForm.planned_departure_offset_minutes} onChange={e => setStopForm(f => ({ ...f, planned_departure_offset_minutes: e.target.value }))} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowStopModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={saveStop} disabled={saving || !stopForm.name.trim() || !stopForm.sequence_order}>
              {saving ? <LoadingSpinner size="sm" /> : null}
              {editingStop ? 'Save Stop' : 'Add Stop'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
