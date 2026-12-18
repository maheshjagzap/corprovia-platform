import { useEffect, useRef, useState, useCallback } from 'react'
import { RefreshCw, Wifi, WifiOff, AlertTriangle, X, Clock, MapPin, Navigation } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { formatDistanceToNow, format } from 'date-fns'

interface VehicleOnMap {
  vehicle_id: string
  registration: string
  fleet_number: string | null
  vehicle_type: string
  latitude: number
  longitude: number
  speed_kmh: number | null
  heading_degrees: number | null
  captured_at: string
  received_at: string
  is_backfilled: boolean
  trip_id: string | null
  freshness: 'live' | 'delayed_update' | 'stale' | 'unavailable'
  ageSeconds: number
  // enriched
  driverName?: string
  driverPhone?: string
  tripStatus?: string
  routeName?: string
  scheduledDeparture?: string | null
  scheduledArrival?: string | null
}

interface GpsHistoryPoint {
  id: string
  latitude: number
  longitude: number
  speed_kmh: number | null
  captured_at: string
  is_backfilled: boolean
}

const FRESHNESS_COLOR = {
  live: '#16a34a',
  delayed_update: '#d97706',
  stale: '#6b7280',
  unavailable: '#dc2626',
}

const FRESHNESS_LABEL = {
  live: 'Live',
  delayed_update: 'Delayed',
  stale: 'Stale',
  unavailable: 'No GPS',
}

export default function LiveTrackingPage() {
  const { profile, demoMode } = useAuth()
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<any>(null)
  const markersRef = useRef<Map<string, any>>(new Map())
  const polylineRef = useRef<any>(null)
  const [vehicles, setVehicles] = useState<VehicleOnMap[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<VehicleOnMap | null>(null)
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date())
  const [gpsHistory, setGpsHistory] = useState<GpsHistoryPoint[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  const loadVehicles = useCallback(async (L?: any, map?: any) => {
    if (!profile) return
    const { data: settings } = await supabase
      .from('company_settings')
      .select('gps_live_tolerance_seconds, gps_delayed_grace_seconds')
      .eq('company_id', profile.company.id)
      .single()

    const liveThreshold = settings?.gps_live_tolerance_seconds ?? 90
    const delayedThreshold = liveThreshold + (settings?.gps_delayed_grace_seconds ?? 120)

    const [posRes, vehRes, assignRes] = await Promise.all([
      supabase.from('vehicle_positions').select('*'),
      supabase.from('vehicles').select('id, registration, fleet_number, vehicle_type'),
      supabase.from('trip_assignments')
        .select('vehicle_id, trip_id, drivers(name, phone), trips(status, scheduled_departure_at, scheduled_arrival_at, routes(name))')
        .eq('status', 'active'),
    ])

    const vMap = new Map((vehRes.data ?? []).map(v => [v.id, v]))
    const aMap = new Map((assignRes.data ?? []).map((a: any) => [a.vehicle_id, a]))
    const now = Date.now()

    const enriched: VehicleOnMap[] = (posRes.data ?? []).map(p => {
      const v = vMap.get(p.vehicle_id)
      const a = aMap.get(p.vehicle_id) as any
      const ageSeconds = (now - new Date(p.captured_at).getTime()) / 1000
      let freshness: VehicleOnMap['freshness'] = 'stale'
      if (!p.is_backfilled) {
        if (ageSeconds <= liveThreshold) freshness = 'live'
        else if (ageSeconds <= delayedThreshold) freshness = 'delayed_update'
      }
      if (!p.latitude || !p.longitude) freshness = 'unavailable'

      return {
        vehicle_id: p.vehicle_id,
        registration: v?.registration ?? 'Unknown',
        fleet_number: v?.fleet_number ?? null,
        vehicle_type: v?.vehicle_type ?? 'cab',
        latitude: p.latitude!,
        longitude: p.longitude!,
        speed_kmh: p.speed_kmh,
        heading_degrees: p.heading_degrees,
        captured_at: p.captured_at,
        received_at: p.received_at,
        is_backfilled: p.is_backfilled,
        trip_id: p.trip_id,
        freshness,
        ageSeconds,
        driverName: a?.drivers?.name,
        driverPhone: a?.drivers?.phone,
        tripStatus: a?.trips?.status,
        routeName: a?.trips?.routes?.name,
        scheduledDeparture: a?.trips?.scheduled_departure_at,
        scheduledArrival: a?.trips?.scheduled_arrival_at,
      }
    })

    setVehicles(enriched)
    setLastRefresh(new Date())
    setLoading(false)

    // Update map markers
    const L2 = L ?? (mapInstanceRef.current ? (window as any)._leaflet : null)
    const mapInst = map ?? mapInstanceRef.current
    if (!L2 || !mapInst) return

    for (const v of enriched) {
      if (!v.latitude || !v.longitude) continue
      const color = FRESHNESS_COLOR[v.freshness]
      const label = v.vehicle_type === 'bus' ? 'B' : 'C'
      const markerHtml = `<div style="background:${color};width:32px;height:32px;border-radius:50%;border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;font-size:11px;color:white;font-weight:900">${label}</div>`
      const icon = L2.divIcon({ html: markerHtml, className: '', iconSize: [32, 32], iconAnchor: [16, 16] })

      if (markersRef.current.has(v.vehicle_id)) {
        const m = markersRef.current.get(v.vehicle_id)!
        m.setLatLng([v.latitude, v.longitude])
        m.setIcon(icon)
      } else {
        const m = L2.marker([v.latitude, v.longitude], { icon })
          .addTo(mapInst)
          .on('click', () => setSelected(v))
        markersRef.current.set(v.vehicle_id, m)
      }
    }
  }, [profile])

  useEffect(() => {
    if (!mapRef.current || !profile) return
    async function initMap() {
      const L = (await import('leaflet')).default
      ;(window as any)._leaflet = L
      if (mapInstanceRef.current) { await loadVehicles(L, mapInstanceRef.current); return }
      const map = L.map(mapRef.current!).setView([20.5937, 78.9629], 10)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
      }).addTo(map)
      mapInstanceRef.current = map
      await loadVehicles(L, map)
    }
    initMap()
  }, [profile, loadVehicles])

  useEffect(() => {
    if (!profile || demoMode) return
    const channel = supabase.channel('vehicle-positions-live')
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'vehicle_positions',
        filter: `company_id=eq.${profile.company.id}`,
      }, () => loadVehicles())
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [profile, loadVehicles])

  async function loadGpsHistory(vehicleId: string) {
    setHistoryLoading(true)
    setShowHistory(true)
    const { data } = await supabase
      .from('gps_points')
      .select('id, latitude, longitude, speed_kmh, captured_at, is_backfilled')
      .eq('vehicle_id', vehicleId)
      .order('captured_at', { ascending: false })
      .limit(100)
    setGpsHistory(data ?? [])
    setHistoryLoading(false)

    // Draw history polyline on map
    if (mapInstanceRef.current && data && data.length > 1) {
      const L = (window as any)._leaflet
      if (polylineRef.current) polylineRef.current.remove()
      const coords = [...data].reverse().map(p => [p.latitude, p.longitude] as [number, number])
      polylineRef.current = L.polyline(coords, { color: '#2563eb', weight: 3, opacity: 0.7, dashArray: '6 4' })
        .addTo(mapInstanceRef.current)
      mapInstanceRef.current.fitBounds(polylineRef.current.getBounds(), { padding: [40, 40] })
    }
  }

  function clearHistory() {
    setShowHistory(false)
    setGpsHistory([])
    if (polylineRef.current) { polylineRef.current.remove(); polylineRef.current = null }
  }

  const liveCount = vehicles.filter(v => v.freshness === 'live').length
  const delayedCount = vehicles.filter(v => v.freshness === 'delayed_update').length
  const staleCount = vehicles.filter(v => v.freshness === 'stale' || v.freshness === 'unavailable').length

  return (
    <div className="flex flex-col h-full -m-6">
      {/* Top bar */}
      <div className="flex items-center justify-between px-6 py-3 bg-white border-b border-gray-200 shrink-0">
        <div className="flex items-center gap-4">
          <h1 className="text-lg font-bold text-gray-900">Live Tracking</h1>
          <div className="flex items-center gap-3 text-sm">
            <span className="flex items-center gap-1.5 text-green-600 font-medium">
              <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />{liveCount} Live
            </span>
            {delayedCount > 0 && (
              <span className="flex items-center gap-1 text-yellow-600"><Wifi size={13} /> {delayedCount} Delayed</span>
            )}
            {staleCount > 0 && (
              <span className="flex items-center gap-1 text-gray-500"><WifiOff size={13} /> {staleCount} Stale/No GPS</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-gray-400">Updated {lastRefresh.toLocaleTimeString()}</span>
          <button onClick={() => loadVehicles()} className="btn-secondary py-1.5 px-3 text-xs">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* Map */}
        <div className="flex-1 relative">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/70">
              <LoadingSpinner size="lg" />
            </div>
          )}
          {vehicles.length === 0 && !loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-gray-50/80 gap-3">
              <AlertTriangle size={36} className="text-gray-300" />
              <p className="text-gray-500 text-sm font-medium">No GPS positions available</p>
              <p className="text-gray-400 text-xs text-center max-w-xs">GPS positions appear here when the driver app sends location updates during an active trip.</p>
            </div>
          )}
          <div ref={mapRef} className="h-full w-full" />
        </div>

        {/* Right panel: vehicle list */}
        <div className="w-72 border-l border-gray-200 bg-white flex flex-col shrink-0">
          <div className="px-4 py-2.5 border-b border-gray-100 flex items-center justify-between">
            <p className="text-xs font-semibold text-gray-500 uppercase">Fleet ({vehicles.length})</p>
          </div>
          <div className="flex-1 overflow-y-auto">
            {vehicles.length === 0 ? (
              <p className="text-xs text-gray-400 p-4 text-center">No vehicles with positions</p>
            ) : vehicles.map(v => (
              <button
                key={v.vehicle_id}
                onClick={() => {
                  setSelected(v)
                  clearHistory()
                  if (mapInstanceRef.current && v.latitude && v.longitude) {
                    mapInstanceRef.current.setView([v.latitude, v.longitude], 15)
                  }
                }}
                className={`w-full text-left px-3 py-2.5 border-b border-gray-50 hover:bg-gray-50 transition ${selected?.vehicle_id === v.vehicle_id ? 'bg-blue-50 border-l-2 border-l-blue-500' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-sm font-semibold text-gray-900">{v.registration}</span>
                    {v.fleet_number && <span className="ml-1.5 text-xs text-gray-400">{v.fleet_number}</span>}
                  </div>
                  <span className="text-xs font-semibold" style={{ color: FRESHNESS_COLOR[v.freshness] }}>
                    {FRESHNESS_LABEL[v.freshness]}
                  </span>
                </div>
                <div className="text-xs text-gray-400 mt-0.5">
                  {v.freshness === 'unavailable' ? 'No position' : `${Math.round(v.ageSeconds)}s ago`}
                  {v.driverName && <span className="ml-2">· {v.driverName}</span>}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Selected vehicle detail panel */}
      {selected && (
        <div className="bg-white border-t border-gray-200 shrink-0 max-h-80 overflow-y-auto">
          <div className="px-6 py-3 flex items-start justify-between border-b border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-white text-sm"
                style={{ backgroundColor: FRESHNESS_COLOR[selected.freshness] }}>
                {selected.vehicle_type === 'bus' ? 'B' : 'C'}
              </div>
              <div>
                <p className="font-bold text-gray-900">{selected.registration}</p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-xs font-semibold" style={{ color: FRESHNESS_COLOR[selected.freshness] }}>
                    ● {FRESHNESS_LABEL[selected.freshness]}
                  </span>
                  {selected.is_backfilled && <span className="badge-warning text-xs">Buffered — not live</span>}
                </div>
              </div>
            </div>
            <button onClick={() => { setSelected(null); clearHistory() }} className="text-gray-400 hover:text-gray-600 p-1">
              <X size={18} />
            </button>
          </div>

          <div className="px-6 py-3 grid grid-cols-2 md:grid-cols-4 gap-4">
            {/* Location */}
            <div>
              <p className="text-xs font-semibold text-gray-400 uppercase mb-1 flex items-center gap-1"><MapPin size={11} /> Position</p>
              <p className="text-sm text-gray-700">{selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}</p>
              {selected.speed_kmh != null && <p className="text-xs text-gray-500 mt-0.5">{selected.speed_kmh} km/h</p>}
              {selected.heading_degrees != null && <p className="text-xs text-gray-500">{selected.heading_degrees}°</p>}
            </div>

            {/* Timing */}
            <div>
              <p className="text-xs font-semibold text-gray-400 uppercase mb-1 flex items-center gap-1"><Clock size={11} /> Last Update</p>
              <p className="text-sm text-gray-700">{format(new Date(selected.captured_at), 'HH:mm:ss')}</p>
              <p className="text-xs text-gray-500">{formatDistanceToNow(new Date(selected.captured_at), { addSuffix: true })}</p>
            </div>

            {/* Driver */}
            <div>
              <p className="text-xs font-semibold text-gray-400 uppercase mb-1">Driver</p>
              {selected.driverName ? (
                <>
                  <p className="text-sm font-medium text-gray-700">{selected.driverName}</p>
                  {selected.driverPhone && <p className="text-xs text-gray-500">{selected.driverPhone}</p>}
                </>
              ) : (
                <p className="text-sm text-gray-400">Not assigned</p>
              )}
            </div>

            {/* Trip */}
            <div>
              <p className="text-xs font-semibold text-gray-400 uppercase mb-1"><Navigation size={11} className="inline mr-1" />Current Trip</p>
              {selected.routeName ? (
                <>
                  <p className="text-sm font-medium text-gray-700">{selected.routeName}</p>
                  <p className="text-xs text-gray-500 capitalize">{selected.tripStatus?.replace(/_/g, ' ')}</p>
                  {selected.scheduledDeparture && (
                    <p className="text-xs text-gray-400">Dep: {format(new Date(selected.scheduledDeparture), 'HH:mm')}</p>
                  )}
                </>
              ) : (
                <p className="text-sm text-gray-400">No active trip</p>
              )}
            </div>
          </div>

          {/* GPS History section */}
          <div className="px-6 pb-3 border-t border-gray-100 pt-3">
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold text-gray-500 uppercase">GPS History (last 100 points)</p>
              <div className="flex gap-2">
                <button
                  className="btn-secondary py-1 px-3 text-xs"
                  onClick={() => showHistory ? clearHistory() : loadGpsHistory(selected.vehicle_id)}
                >
                  {showHistory ? 'Hide History' : 'Show History on Map'}
                </button>
              </div>
            </div>

            {showHistory && (
              historyLoading ? (
                <div className="flex justify-center py-4"><LoadingSpinner size="sm" /></div>
              ) : gpsHistory.length === 0 ? (
                <p className="text-xs text-gray-400">No GPS history available for this vehicle.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-gray-400">
                      <tr>
                        <th className="text-left pb-1">Time</th>
                        <th className="text-left pb-1">Coordinates</th>
                        <th className="text-left pb-1">Speed</th>
                        <th className="text-left pb-1">Type</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gpsHistory.map(p => (
                        <tr key={p.id} className="border-t border-gray-50">
                          <td className="py-1 text-gray-600">{format(new Date(p.captured_at), 'HH:mm:ss')}</td>
                          <td className="py-1 text-gray-600">{p.latitude.toFixed(4)}, {p.longitude.toFixed(4)}</td>
                          <td className="py-1 text-gray-500">{p.speed_kmh != null ? `${p.speed_kmh} km/h` : '—'}</td>
                          <td className="py-1">{p.is_backfilled ? <span className="badge-warning">Buffered</span> : <span className="badge-active">Live</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}
