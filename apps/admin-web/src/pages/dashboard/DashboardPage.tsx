import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Truck, AlertTriangle, CheckCircle, Clock, Wifi, WifiOff,
  Calendar, ArrowRight, MapPin, RefreshCw, Bell, Plus, Route as RouteIcon,
  UserPlus, Navigation, ShieldAlert, Bus, Car,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { formatTimeInZone } from '@/lib/time'
import {
  useDashboardOperations,
  type AttentionItem,
  type TodayTripRow,
} from '@/hooks/useDashboardOperations'
import { FRESHNESS_META } from '@/features/live-tracking/types'
import { buildVehicleMarkerHtml, escapeHtml } from '@/features/live-tracking/markers'
import StatCard from '@/components/ui/StatCard'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { ErrorState } from '@/components/states/StateViews'
import type { GpsFreshnessState } from '@/lib/types'

const TRIP_STATUS_STYLE: Record<string, string> = {
  draft: 'badge-inactive',
  scheduled: 'badge-info',
  assigned: 'badge-info',
  awaiting_departure: 'badge-warning',
  in_progress: 'badge-active',
  arrived: 'badge-active',
  completed: 'badge-active',
  cancelled: 'badge-inactive',
}

const ATTENTION_CATEGORY_LABEL: Record<AttentionItem['category'], string> = {
  approaching_departure: 'Approaching departure',
  overdue_departure: 'Overdue departure',
  delayed_arrival: 'Delayed arrival',
  stale_gps: 'Stale GPS',
  unassigned_trip: 'Unassigned trip',
  assignment_conflict: 'Assignment conflict',
}

function getDelayStatus(
  trip: TodayTripRow,
  depGraceMin: number,
  arrOverdueMin: number,
): { label: string; toneClass: string } {
  if (trip.status === 'cancelled') {
    return { label: 'Cancelled', toneClass: 'badge-inactive' }
  }
  const nowMs = Date.now()
  const schedDepMs = trip.scheduledDepartureAt ? Date.parse(trip.scheduledDepartureAt) : null
  const actDepMs = trip.actualDepartureAt ? Date.parse(trip.actualDepartureAt) : null
  const schedArrMs = trip.scheduledArrivalAt ? Date.parse(trip.scheduledArrivalAt) : null
  const actArrMs = trip.actualArrivalAt ? Date.parse(trip.actualArrivalAt) : null

  if (actArrMs != null && schedArrMs != null) {
    const diffMin = Math.round((actArrMs - schedArrMs) / 60_000)
    if (diffMin > arrOverdueMin) return { label: `Arrived +${diffMin}m late`, toneClass: 'badge-danger' }
    if (diffMin > 0) return { label: `Arrived +${diffMin}m`, toneClass: 'badge-warning' }
    return { label: 'On time', toneClass: 'badge-active' }
  }

  if (trip.status === 'in_progress' && schedArrMs != null && nowMs > schedArrMs + arrOverdueMin * 60_000) {
    const overMin = Math.round((nowMs - schedArrMs) / 60_000)
    return { label: `Arrival overdue +${overMin}m`, toneClass: 'badge-danger' }
  }

  if (actDepMs != null && schedDepMs != null) {
    const diffMin = Math.round((actDepMs - schedDepMs) / 60_000)
    if (diffMin > depGraceMin) return { label: `Dep. +${diffMin}m late`, toneClass: 'badge-warning' }
    if (diffMin > 0) return { label: `Dep. +${diffMin}m`, toneClass: 'badge-info' }
    return { label: 'On schedule', toneClass: 'badge-active' }
  }

  if (!actDepMs && schedDepMs != null && ['scheduled', 'assigned', 'awaiting_departure'].includes(trip.status)) {
    if (nowMs > schedDepMs + depGraceMin * 60_000) {
      const overMin = Math.round((nowMs - schedDepMs) / 60_000)
      return { label: `Dep. overdue +${overMin}m`, toneClass: 'badge-danger' }
    }
  }

  if (trip.isDelayed) {
    return { label: 'Delayed', toneClass: 'badge-warning' }
  }

  return { label: 'Scheduled', toneClass: 'badge-inactive' }
}

export default function DashboardPage() {
  const { profile, hasPermission } = useAuth()
  const navigate = useNavigate()
  const { data, loading, refreshing, error, refresh, retry } = useDashboardOperations()

  const [attentionFilter, setAttentionFilter] = useState<'all' | AttentionItem['category']>('all')
  const [tileError, setTileError] = useState(false)

  const mapContainerRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<any>(null)
  const markersRef = useRef<any[]>([])

  const canViewTracking = hasPermission('live_tracking', 'view')
  const canViewTrips = hasPermission('trips', 'view')
  const canManageVehicles = hasPermission('vehicles', 'manage')
  const canManageDrivers = hasPermission('drivers', 'manage')
  const canManageRoutes = hasPermission('routes_stops', 'manage')
  const canManageTrips = hasPermission('trips', 'manage')

  // Sync live fleet map preview
  const fleetPositions = data?.fleetPositions ?? []
  useEffect(() => {
    if (!canViewTracking || !mapContainerRef.current || loading) return
    let cancelled = false

    async function syncPreviewMap() {
      const L = (await import('leaflet')).default
      if (cancelled || !mapContainerRef.current) return

      if (!mapInstanceRef.current) {
        const map = L.map(mapContainerRef.current, { zoomControl: true, attributionControl: false })
          .setView([20.5937, 78.9629], 5)
        const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png')
        tiles.on('tileerror', () => setTileError(true))
        tiles.on('tileload', () => setTileError(false))
        tiles.addTo(map)
        mapInstanceRef.current = map
      }

      const map = mapInstanceRef.current
      for (const m of markersRef.current) m.remove()
      markersRef.current = []

      const coords: [number, number][] = []
      for (const f of fleetPositions) {
        if (f.latitude == null || f.longitude == null) continue
        coords.push([f.latitude, f.longitude])
        const state: GpsFreshnessState = f.freshness_state ?? 'unavailable'
        const meta = FRESHNESS_META[state]
        const markerHtml = buildVehicleMarkerHtml(
          {
            vehicle_id: f.vehicle_id ?? '',
            registration: f.registration ?? 'Vehicle',
            fleet_number: f.fleet_number,
            vehicle_type: f.vehicle_type ?? 'cab',
            capacity: null,
            vehicle_status: f.vehicle_status ?? 'active',
            latitude: f.latitude,
            longitude: f.longitude,
            accuracy_meters: null,
            speed_kmh: f.speed_kmh,
            heading_degrees: f.heading_degrees,
            captured_at: f.last_captured_at,
            received_at: f.last_received_at,
            is_backfilled: Boolean(f.is_backfilled),
            session_id: null,
            freshness: state,
            ageSeconds: f.age_seconds,
            trip_id: f.current_trip_id,
            route_id: null,
            route_name: null,
            route_code: null,
            trip_status: null,
            is_delayed: false,
            scheduled_departure_at: null,
            scheduled_arrival_at: null,
            actual_departure_at: null,
            actual_arrival_at: null,
            driver_id: null,
            driver_name: null,
            driver_phone: null,
            is_on_trip: Boolean(f.current_trip_id),
            is_stopped: false,
            current_stop_label: null,
            activity_label: '',
          },
          false,
        )

        const icon = L.divIcon({
          html: markerHtml,
          className: '',
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        })
        const marker = L.marker([f.latitude, f.longitude], { icon })
          .addTo(map)
          .bindPopup(
            `<div style="font-size:12px;"><strong>${escapeHtml(f.registration)}</strong><br/><span style="color:${meta.color};font-weight:600;">${escapeHtml(meta.label)}</span>${f.speed_kmh != null ? `<br/>${f.speed_kmh} km/h` : ''}</div>`,
          )
        markersRef.current.push(marker)
      }

      if (coords.length > 0) {
        map.fitBounds(coords, { padding: [32, 32], maxZoom: 13 })
      }
    }

    syncPreviewMap()
    return () => { cancelled = true }
  }, [canViewTracking, fleetPositions, loading])

  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove()
        mapInstanceRef.current = null
      }
      markersRef.current = []
    }
  }, [])

  const filteredAttention = useMemo(() => {
    if (!data) return []
    if (attentionFilter === 'all') return data.attentionItems
    return data.attentionItems.filter(i => i.category === attentionFilter)
  }, [data, attentionFilter])

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-3 text-gray-500">
        <LoadingSpinner size="lg" />
        <p className="text-sm">Loading today&apos;s transportation operations…</p>
      </div>
    )
  }

  if (error) {
    return <ErrorState title="Could not load operations dashboard" message={error} onRetry={retry} />
  }

  if (!data) return null

  const { summary, todayTrips, attentionItems, setupState, timezone, companyDate, thresholds, lastRefreshedAt } = data
  const positionedVehicles = fleetPositions.filter(f => f.latitude != null && f.longitude != null)

  return (
    <div className="space-y-6">
      {/* Header + 5. Quick Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Transportation Command Centre</h1>
          <p className="text-sm text-gray-500 mt-1">
            {profile?.company.name} · {companyDate} ({timezone})
            {lastRefreshedAt && ` · Updated ${formatTimeInZone(lastRefreshedAt, timezone)}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageVehicles && (
            <button onClick={() => navigate('/vehicles')} className="btn-secondary py-1.5 px-3 text-xs">
              <Plus size={14} /> Add vehicle
            </button>
          )}
          {canManageDrivers && (
            <button onClick={() => navigate('/drivers')} className="btn-secondary py-1.5 px-3 text-xs">
              <UserPlus size={14} /> Add driver
            </button>
          )}
          {canManageRoutes && (
            <button onClick={() => navigate('/routes')} className="btn-secondary py-1.5 px-3 text-xs">
              <RouteIcon size={14} /> Create route
            </button>
          )}
          {canManageTrips && (
            <button onClick={() => navigate('/trips')} className="btn-secondary py-1.5 px-3 text-xs">
              <Calendar size={14} /> Schedule trip
            </button>
          )}
          {canViewTracking && (
            <button onClick={() => navigate('/live-tracking')} className="btn-primary py-1.5 px-3 text-xs">
              <Navigation size={14} /> Open live tracking
            </button>
          )}
          <button
            onClick={refresh}
            disabled={refreshing}
            className="btn-secondary py-1.5 px-2.5 text-xs"
            title="Refresh live operations"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Onboarding empty state when vehicles or routes are not yet configured */}
      {(!setupState.hasVehicles || !setupState.hasRoutes) && (
        <div className="card p-5 bg-blue-50/70 border-blue-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-blue-950">Complete your transport setup</h2>
            <p className="text-xs text-blue-800 mt-1">
              {!setupState.hasVehicles && !setupState.hasRoutes
                ? 'No vehicles or routes are configured for this company yet. Add your fleet and routes to start scheduling and tracking trips.'
                : !setupState.hasVehicles
                ? 'No active vehicles configured yet. Add buses or cabs to assign trips and track GPS.'
                : 'No routes configured yet. Create routes and stops so daily trips can be scheduled.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {!setupState.hasVehicles && canManageVehicles && (
              <button onClick={() => navigate('/vehicles')} className="btn-primary py-1.5 px-3 text-xs">
                <Plus size={13} /> Add first vehicle
              </button>
            )}
            {!setupState.hasRoutes && canManageRoutes && (
              <button onClick={() => navigate('/routes')} className="btn-primary py-1.5 px-3 text-xs">
                <RouteIcon size={13} /> Create first route
              </button>
            )}
          </div>
        </div>
      )}

      {/* 1. Today's Operational Summary */}
      <section aria-label="Today's operational summary" className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard
            label="Total Vehicles"
            value={summary.totalVehicles}
            icon={<Truck size={22} />}
            color="blue"
            onClick={hasPermission('vehicles', 'view') ? () => navigate('/vehicles') : undefined}
          />
          <StatCard
            label="Available Vehicles"
            value={summary.availableVehicles}
            icon={<CheckCircle size={22} />}
            color="green"
            onClick={hasPermission('vehicles', 'view') ? () => navigate('/vehicles') : undefined}
          />
          <StatCard
            label="Vehicles On Trips"
            value={summary.vehiclesOnTrips}
            icon={<Navigation size={22} />}
            color={summary.vehiclesOnTrips > 0 ? 'green' : 'gray'}
            onClick={canViewTracking ? () => navigate('/live-tracking') : undefined}
          />
          <StatCard
            label="Open Critical Alerts"
            value={summary.openCriticalAlerts}
            icon={<Bell size={22} />}
            color={summary.openCriticalAlerts > 0 ? 'red' : 'gray'}
            onClick={hasPermission('alerts', 'view') ? () => navigate('/alerts') : undefined}
          />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard
            label="Active Trips"
            value={summary.activeTrips}
            icon={<Clock size={22} />}
            color={summary.activeTrips > 0 ? 'green' : 'gray'}
            onClick={canViewTrips ? () => navigate('/trips') : undefined}
          />
          <StatCard
            label="Completed Today"
            value={summary.completedTripsToday}
            icon={<CheckCircle size={22} />}
            color="blue"
            onClick={canViewTrips ? () => navigate('/trips') : undefined}
          />
          <StatCard
            label="Delayed Trips"
            value={summary.delayedTrips}
            icon={<AlertTriangle size={22} />}
            color={summary.delayedTrips > 0 ? 'yellow' : 'gray'}
            onClick={canViewTrips ? () => navigate('/trips') : undefined}
          />
          {/* GPS Freshness Summary Card */}
          <div
            className={`card p-4 ${canViewTracking ? 'cursor-pointer hover:shadow-md transition-shadow' : ''}`}
            onClick={canViewTracking ? () => navigate('/live-tracking') : undefined}
          >
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-gray-500">GPS Fleet State</p>
              <Wifi size={18} className="text-green-600" />
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-green-50 rounded-lg py-1.5 px-1">
                <p className="text-lg font-bold text-green-700 leading-tight">{summary.liveGpsVehicles}</p>
                <p className="text-[11px] text-green-700 font-medium">Live</p>
              </div>
              <div className="bg-amber-50 rounded-lg py-1.5 px-1">
                <p className="text-lg font-bold text-amber-700 leading-tight">{summary.delayedGpsVehicles}</p>
                <p className="text-[11px] text-amber-700 font-medium">Delayed</p>
              </div>
              <div className="bg-gray-100 rounded-lg py-1.5 px-1">
                <p className="text-lg font-bold text-gray-700 leading-tight">{summary.staleGpsVehicles}</p>
                <p className="text-[11px] text-gray-600 font-medium">Stale</p>
              </div>
            </div>
            {summary.unavailableGpsVehicles > 0 && (
              <p className="text-[11px] text-gray-400 mt-1.5 text-right">
                {summary.unavailableGpsVehicles} unavailable
              </p>
            )}
          </div>
        </div>
      </section>

      {/* 3. Live Fleet Preview + 4. Operational Attention */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* 3. Live Fleet Preview */}
        <section className="card lg:col-span-3 flex flex-col overflow-hidden" aria-label="Live fleet preview">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <MapPin size={16} className="text-brand-600" />
              <h2 className="text-sm font-semibold text-gray-800">Live Fleet Preview</h2>
              <span className="text-xs text-gray-400">
                ({summary.liveGpsVehicles} live · {summary.delayedGpsVehicles} delayed · {summary.staleGpsVehicles} stale)
              </span>
            </div>
            {canViewTracking && (
              <button
                onClick={() => navigate('/live-tracking')}
                className="text-xs text-brand-600 hover:text-brand-700 flex items-center gap-1 font-medium"
              >
                Live Fleet Operations <ArrowRight size={12} />
              </button>
            )}
          </div>

          {!canViewTracking ? (
            <div className="p-8 text-center text-sm text-gray-400 flex flex-col items-center gap-2">
              <ShieldAlert size={24} className="text-gray-300" />
              You do not have permission to view live GPS tracking.
            </div>
          ) : (
            <>
              {tileError && (
                <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-800">
                  Map tiles unavailable — live coordinates and GPS freshness list remain active below.
                </div>
              )}
              <div className="relative h-72 bg-gray-50">
                {positionedVehicles.length === 0 && (
                  <div className="absolute inset-0 z-10 pointer-events-none flex flex-col items-center justify-center bg-gray-50/80 text-center px-4">
                    <WifiOff size={28} className="text-gray-300 mb-2" />
                    <p className="text-sm font-medium text-gray-600">No vehicle GPS positions reported yet</p>
                    <p className="text-xs text-gray-400 mt-1 max-w-sm">
                      {setupState.hasVehicles
                        ? 'Vehicles will appear here as soon as an active driver tracking session transmits GPS updates.'
                        : 'Add vehicles first so driver tracking sessions can report live locations.'}
                    </p>
                  </div>
                )}
                <div ref={mapContainerRef} className="h-full w-full" />
              </div>

              {/* Compact vehicle positions strip */}
              {fleetPositions.length > 0 && (
                <div className="px-4 py-2.5 border-t border-gray-100 bg-gray-50/70 flex flex-wrap gap-2">
                  {fleetPositions.slice(0, 8).map(f => {
                    const state: GpsFreshnessState = f.freshness_state ?? 'unavailable'
                    const meta = FRESHNESS_META[state]
                    return (
                      <button
                        key={f.vehicle_id}
                        onClick={() => navigate('/live-tracking')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-gray-200 hover:border-brand-300 text-xs transition"
                      >
                        {f.vehicle_type === 'bus' ? <Bus size={12} className="text-gray-500" /> : <Car size={12} className="text-gray-500" />}
                        <span className="font-mono font-medium text-gray-800">{f.registration}</span>
                        <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${meta.bgClass}`}>
                          {meta.shortLabel}
                        </span>
                      </button>
                    )
                  })}
                  {fleetPositions.length > 8 && (
                    <button
                      onClick={() => navigate('/live-tracking')}
                      className="text-xs text-brand-600 hover:underline px-2 py-1"
                    >
                      +{fleetPositions.length - 8} more
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* 4. Operational Attention */}
        <section className="card lg:col-span-2 flex flex-col overflow-hidden" aria-label="Operational attention">
          <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} className={attentionItems.length > 0 ? 'text-amber-500' : 'text-gray-400'} />
              <h2 className="text-sm font-semibold text-gray-800">
                Operational Attention ({attentionItems.length})
              </h2>
            </div>
            <select
              className="input w-auto py-1 text-xs"
              value={attentionFilter}
              onChange={e => setAttentionFilter(e.target.value as any)}
              aria-label="Filter attention items"
            >
              <option value="all">All exceptions</option>
              {Object.entries(ATTENTION_CATEGORY_LABEL).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>

          <div className="flex-1 overflow-y-auto max-h-96 divide-y divide-gray-100">
            {filteredAttention.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-400">
                <CheckCircle size={28} className="mx-auto mb-2 text-green-400" />
                <p className="font-medium text-gray-600">All clear</p>
                <p className="text-xs mt-1">
                  No overdue departures, delayed arrivals, stale GPS, unassigned trips, or assignment conflicts.
                </p>
              </div>
            ) : (
              filteredAttention.map(item => (
                <button
                  key={item.id}
                  onClick={() => navigate(item.linkTo)}
                  className="w-full text-left px-4 py-3 hover:bg-gray-50 transition flex items-start gap-2.5"
                >
                  <span
                    className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                      item.severity === 'critical'
                        ? 'bg-red-500'
                        : item.severity === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-blue-500'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-gray-900 truncate">{item.title}</p>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 shrink-0">
                        {ATTENTION_CATEGORY_LABEL[item.category]}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5 truncate">{item.detail}</p>
                  </div>
                </button>
              ))
            )}
          </div>
        </section>
      </div>

      {/* 2. Today's Trip Operations */}
      <section className="card" aria-label="Today's trip operations">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <Calendar size={16} className="text-gray-400" />
            <h2 className="text-sm font-semibold text-gray-800">
              Today&apos;s Trip Operations ({todayTrips.length})
            </h2>
          </div>
          {canViewTrips && (
            <button
              onClick={() => navigate('/trips')}
              className="text-xs text-brand-600 hover:text-brand-700 flex items-center gap-1 font-medium"
            >
              Open trip board <ArrowRight size={12} />
            </button>
          )}
        </div>

        {todayTrips.length === 0 ? (
          <div className="px-5 py-12 text-center text-gray-500 text-sm space-y-2">
            <p className="font-medium text-gray-700">No trips scheduled for {companyDate}</p>
            <p className="text-xs text-gray-400 max-w-md mx-auto">
              {!setupState.hasVehicles || !setupState.hasRoutes
                ? 'Configure at least one vehicle and one route first, then schedule today’s trips.'
                : 'Schedule a trip and assign an active vehicle and driver to monitor departure and arrival times here.'}
            </p>
            {canManageTrips && (
              <div className="pt-2">
                <button onClick={() => navigate('/trips')} className="btn-primary py-1.5 px-3 text-xs">
                  <Calendar size={13} /> Schedule trip
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left">Route</th>
                  <th className="px-4 py-3 text-left">Vehicle</th>
                  <th className="px-4 py-3 text-left">Driver</th>
                  <th className="px-4 py-3 text-left">Sched. Dep.</th>
                  <th className="px-4 py-3 text-left">Actual Dep.</th>
                  <th className="px-4 py-3 text-left">Sched. Arr.</th>
                  <th className="px-4 py-3 text-left">Actual Arr.</th>
                  <th className="px-4 py-3 text-left">Trip Status</th>
                  <th className="px-4 py-3 text-left">Delay Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {todayTrips.map(trip => {
                  const delayInfo = getDelayStatus(
                    trip,
                    thresholds.departureOverdueGraceMinutes,
                    thresholds.arrivalOverdueThresholdMinutes,
                  )
                  return (
                    <tr
                      key={trip.id}
                      onClick={() => canViewTrips && navigate(`/trips?tripId=${trip.id}`)}
                      className={canViewTrips ? 'hover:bg-gray-50 cursor-pointer' : ''}
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">
                          {trip.routeName ?? trip.originLabel ?? 'Ad-hoc Trip'}
                          {trip.routeCode ? ` [${trip.routeCode}]` : ''}
                        </p>
                        {trip.shiftName && <p className="text-xs text-gray-400">{trip.shiftName}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {trip.vehicleRegistration ? (
                          <div>
                            <span className="font-mono font-medium text-gray-800">{trip.vehicleRegistration}</span>
                            {trip.vehicleFleetNumber && (
                              <p className="text-gray-400">{trip.vehicleFleetNumber}</p>
                            )}
                          </div>
                        ) : (
                          <span className="text-amber-600 font-medium">Unassigned</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-700">
                        {trip.driverName ?? <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {formatTimeInZone(trip.scheduledDepartureAt, timezone)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-gray-800">
                        {trip.actualDepartureAt
                          ? formatTimeInZone(trip.actualDepartureAt, timezone)
                          : <span className="font-normal text-gray-400">Not recorded</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {formatTimeInZone(trip.scheduledArrivalAt, timezone)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-gray-800">
                        {trip.actualArrivalAt
                          ? formatTimeInZone(trip.actualArrivalAt, timezone)
                          : <span className="font-normal text-gray-400">Not recorded</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={TRIP_STATUS_STYLE[trip.status] ?? 'badge-inactive'}>
                          {trip.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={delayInfo.toneClass}>{delayInfo.label}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
