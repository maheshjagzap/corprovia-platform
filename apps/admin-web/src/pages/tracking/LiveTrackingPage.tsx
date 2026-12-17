import { useEffect, useRef, useState } from 'react'
import { RefreshCw, Wifi, WifiOff, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { VehiclePosition } from '@/lib/types'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

interface VehicleOnMap extends VehiclePosition {
  registration?: string
  vehicle_type?: string
  freshness: 'live' | 'delayed_update' | 'stale' | 'unavailable'
}

const FRESHNESS_COLOR = {
  live: '#16a34a',
  delayed_update: '#d97706',
  stale: '#6b7280',
  unavailable: '#dc2626',
}

export default function LiveTrackingPage() {
  const { profile } = useAuth()
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<any>(null)
  const markersRef = useRef<Map<string, any>>(new Map())
  const [vehicles, setVehicles] = useState<VehicleOnMap[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<VehicleOnMap | null>(null)
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date())

  // Dynamic leaflet import to avoid SSR issues
  useEffect(() => {
    if (!mapRef.current) return
    async function initMap() {
      const L = (await import('leaflet')).default

      if (mapInstanceRef.current) return

      const map = L.map(mapRef.current!).setView([20.5937, 78.9629], 10)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors'
      }).addTo(map)
      mapInstanceRef.current = map
      await loadVehicles(L, map)
    }
    initMap()
  }, [profile])

  async function loadVehicles(L?: any, map?: any) {
    if (!profile) return
    const { data: positions } = await supabase.from('vehicle_positions').select('*')
    const { data: vehicleData } = await supabase.from('vehicles').select('id, registration, vehicle_type')
    const { data: settings } = await supabase.from('company_settings').select('*').eq('company_id', profile.company.id).single()
    const liveThreshold = settings?.gps_live_tolerance_seconds ?? 90
    const delayedThreshold = liveThreshold + (settings?.gps_delayed_grace_seconds ?? 120)

    const now = Date.now()
    const vehicleMap = new Map((vehicleData ?? []).map(v => [v.id, v]))

    const enriched: VehicleOnMap[] = (positions ?? []).map(p => {
      const v = vehicleMap.get(p.vehicle_id)
      const ageSeconds = (now - new Date(p.captured_at).getTime()) / 1000
      let freshness: VehicleOnMap['freshness'] = 'stale'
      if (!p.is_backfilled) {
        if (ageSeconds <= liveThreshold) freshness = 'live'
        else if (ageSeconds <= delayedThreshold) freshness = 'delayed_update'
      }
      return { ...p, registration: v?.registration, vehicle_type: v?.vehicle_type, freshness }
    })

    setVehicles(enriched)
    setLastRefresh(new Date())
    setLoading(false)

    // Update map markers
    if (!L || !mapInstanceRef.current) return
    const mapInst = map ?? mapInstanceRef.current

    for (const v of enriched) {
      if (!v.latitude || !v.longitude) continue
      const color = FRESHNESS_COLOR[v.freshness]
      const markerHtml = `<div style="background:${color};width:28px;height:28px;border-radius:50%;border:3px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;font-size:9px;color:white;font-weight:bold">${v.vehicle_type === 'bus' ? 'B' : 'C'}</div>`
      const icon = L.divIcon({ html: markerHtml, className: '', iconSize: [28, 28], iconAnchor: [14, 14] })

      if (markersRef.current.has(v.vehicle_id)) {
        const m = markersRef.current.get(v.vehicle_id)!
        m.setLatLng([v.latitude, v.longitude])
        m.setIcon(icon)
      } else {
        const m = L.marker([v.latitude, v.longitude], { icon })
          .addTo(mapInst)
          .on('click', () => setSelected(v))
        markersRef.current.set(v.vehicle_id, m)
      }
    }
  }

  async function refresh() {
    setLoading(true)
    await loadVehicles()
  }

  // Realtime subscription for vehicle_positions
  useEffect(() => {
    if (!profile) return
    const channel = supabase.channel('vehicle-positions')
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'vehicle_positions',
        filter: `company_id=eq.${profile.company.id}`,
      }, () => { loadVehicles() })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [profile])

  const liveCount = vehicles.filter(v => v.freshness === 'live').length
  const staleCount = vehicles.filter(v => v.freshness === 'stale' || v.freshness === 'unavailable').length

  return (
    <div className="flex flex-col h-full -m-6">
      {/* Top bar */}
      <div className="flex items-center justify-between px-6 py-3 bg-white border-b border-gray-200 shrink-0">
        <div className="flex items-center gap-4">
          <h1 className="text-lg font-bold text-gray-900">Live Tracking</h1>
          <div className="flex items-center gap-3 text-sm">
            <span className="flex items-center gap-1 text-green-600"><Wifi size={14} /> {liveCount} Live</span>
            {staleCount > 0 && <span className="flex items-center gap-1 text-gray-500"><WifiOff size={14} /> {staleCount} Stale</span>}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-gray-400">Updated {lastRefresh.toLocaleTimeString()}</span>
          <button onClick={refresh} className="btn-secondary py-1.5 px-3 text-xs"><RefreshCw size={13} /> Refresh</button>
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
              <p className="text-gray-500 text-sm">No GPS positions available</p>
              <p className="text-gray-400 text-xs">GPS positions are recorded when the driver app sends location updates</p>
            </div>
          )}
          <div ref={mapRef} className="h-full w-full" />
        </div>

        {/* Vehicle list */}
        <div className="w-72 border-l border-gray-200 bg-white overflow-y-auto shrink-0">
          <div className="px-4 py-3 border-b border-gray-100">
            <p className="text-sm font-medium text-gray-700">Fleet ({vehicles.length})</p>
          </div>
          {vehicles.length === 0 ? (
            <p className="text-sm text-gray-400 p-4 text-center">No vehicles with positions</p>
          ) : vehicles.map(v => (
            <button
              key={v.vehicle_id}
              onClick={() => { setSelected(v); if (mapInstanceRef.current && v.latitude && v.longitude) mapInstanceRef.current.setView([v.latitude, v.longitude], 15) }}
              className={`w-full text-left px-4 py-3 border-b border-gray-50 hover:bg-gray-50 transition ${selected?.vehicle_id === v.vehicle_id ? 'bg-brand-50' : ''}`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-sm text-gray-900">{v.registration ?? v.vehicle_id.slice(0, 8)}</span>
                <span className="text-xs" style={{ color: FRESHNESS_COLOR[v.freshness] }}>
                  {v.freshness === 'live' ? '● Live' : v.freshness === 'delayed_update' ? '● Delayed' : v.freshness === 'stale' ? '◌ Stale' : '✕ N/A'}
                </span>
              </div>
              <div className="text-xs text-gray-400 mt-0.5">
                Last: {v.captured_at ? new Date(v.captured_at).toLocaleTimeString() : '—'}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Selected vehicle detail panel */}
      {selected && (
        <div className="bg-white border-t border-gray-200 px-6 py-4 shrink-0">
          <div className="flex items-start justify-between">
            <div>
              <p className="font-semibold text-gray-900">{selected.registration ?? 'Vehicle'}</p>
              <p className="text-sm text-gray-500 mt-0.5">
                {selected.latitude?.toFixed(5)}, {selected.longitude?.toFixed(5)}
                {selected.speed_kmh != null && ` · ${selected.speed_kmh} km/h`}
                {selected.heading_degrees != null && ` · ${selected.heading_degrees}°`}
              </p>
              <p className="text-xs text-gray-400 mt-0.5">
                Captured: {selected.captured_at ? new Date(selected.captured_at).toLocaleString() : '—'}
                {selected.is_backfilled && <span className="ml-2 badge-warning">Buffered / Not Live</span>}
              </p>
            </div>
            <button onClick={() => setSelected(null)} className="text-gray-400 hover:text-gray-600 text-lg leading-none">×</button>
          </div>
        </div>
      )}
    </div>
  )
}
