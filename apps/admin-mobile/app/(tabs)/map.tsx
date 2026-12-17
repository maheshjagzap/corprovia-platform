import { useEffect, useState, useRef } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity,
  ScrollView, ActivityIndicator,
} from 'react-native'
import MapView, { Marker, Callout } from 'react-native-maps'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'

interface VehicleMarker {
  id: string
  registration: string
  vehicle_type: string
  latitude: number
  longitude: number
  freshness: 'live' | 'delayed_update' | 'stale' | 'unavailable'
  captured_at: string
  speed_kmh: number | null
}

const FRESHNESS_COLOR = {
  live: '#16a34a',
  delayed_update: '#d97706',
  stale: '#6b7280',
  unavailable: '#dc2626',
}

export default function MapScreen() {
  const { profile } = useAuth()
  const mapRef = useRef<MapView>(null)
  const [vehicles, setVehicles] = useState<VehicleMarker[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<VehicleMarker | null>(null)

  useEffect(() => {
    if (profile) load()
    // Realtime subscription
    const channel = supabase.channel('mobile-positions')
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'vehicle_positions',
        filter: `company_id=eq.${profile?.company.id}`,
      }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [profile])

  async function load() {
    const [posRes, vehRes] = await Promise.all([
      supabase.from('vehicle_positions').select('*'),
      supabase.from('vehicles').select('id, registration, vehicle_type'),
    ])
    const vMap = new Map((vehRes.data ?? []).map(v => [v.id, v]))
    const liveThreshold = 90
    const delayedThreshold = 210
    const now = Date.now()

    const markers: VehicleMarker[] = (posRes.data ?? [])
      .filter(p => p.latitude && p.longitude)
      .map(p => {
        const v = vMap.get(p.vehicle_id)
        const age = (now - new Date(p.captured_at).getTime()) / 1000
        let freshness: VehicleMarker['freshness'] = 'stale'
        if (!p.is_backfilled) {
          if (age <= liveThreshold) freshness = 'live'
          else if (age <= delayedThreshold) freshness = 'delayed_update'
        }
        return {
          id: p.vehicle_id,
          registration: v?.registration ?? 'Unknown',
          vehicle_type: v?.vehicle_type ?? 'cab',
          latitude: p.latitude!,
          longitude: p.longitude!,
          freshness,
          captured_at: p.captured_at,
          speed_kmh: p.speed_kmh,
        }
      })

    setVehicles(markers)
    setLoading(false)

    if (markers.length > 0 && mapRef.current) {
      mapRef.current.fitToCoordinates(
        markers.map(m => ({ latitude: m.latitude, longitude: m.longitude })),
        { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true }
      )
    }
  }

  if (loading) return <View style={s.center}><ActivityIndicator color="#2563eb" size="large" /></View>

  return (
    <View style={s.root}>
      <MapView
        ref={mapRef}
        style={s.map}
        initialRegion={{ latitude: 20.5937, longitude: 78.9629, latitudeDelta: 10, longitudeDelta: 10 }}
        showsUserLocation={false}
      >
        {vehicles.map(v => (
          <Marker
            key={v.id}
            coordinate={{ latitude: v.latitude, longitude: v.longitude }}
            onPress={() => setSelected(v)}
          >
            <View style={[s.markerPin, { backgroundColor: FRESHNESS_COLOR[v.freshness] }]}>
              <Text style={s.markerText}>{v.vehicle_type === 'bus' ? 'B' : 'C'}</Text>
            </View>
            <Callout>
              <View style={s.callout}>
                <Text style={s.calloutTitle}>{v.registration}</Text>
                <Text style={s.calloutSub}>{v.freshness.replace('_', ' ').toUpperCase()}</Text>
                {v.speed_kmh != null && <Text style={s.calloutSub}>{v.speed_kmh} km/h</Text>}
              </View>
            </Callout>
          </Marker>
        ))}
      </MapView>

      {/* Vehicle list panel */}
      <View style={s.panel}>
        <Text style={s.panelTitle}>Fleet ({vehicles.length})</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
          {vehicles.map(v => (
            <TouchableOpacity
              key={v.id}
              style={[s.chip, { borderColor: FRESHNESS_COLOR[v.freshness] }]}
              onPress={() => {
                setSelected(v)
                mapRef.current?.animateToRegion({ latitude: v.latitude, longitude: v.longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 }, 400)
              }}
            >
              <View style={[s.chipDot, { backgroundColor: FRESHNESS_COLOR[v.freshness] }]} />
              <Text style={s.chipText}>{v.registration}</Text>
            </TouchableOpacity>
          ))}
          {vehicles.length === 0 && (
            <Text style={{ color: '#9ca3af', fontSize: 13, paddingHorizontal: 8 }}>No GPS positions available</Text>
          )}
        </ScrollView>
      </View>

      {/* Selected vehicle details */}
      {selected && (
        <View style={s.detail}>
          <Text style={s.detailTitle}>{selected.registration}</Text>
          <Text style={[s.detailFreshness, { color: FRESHNESS_COLOR[selected.freshness] }]}>
            {selected.freshness.replace('_', ' ')}
          </Text>
          <Text style={s.detailMeta}>
            Last update: {new Date(selected.captured_at).toLocaleTimeString('en-IN')}
          </Text>
          {selected.speed_kmh != null && (
            <Text style={s.detailMeta}>Speed: {selected.speed_kmh} km/h</Text>
          )}
          <TouchableOpacity onPress={() => setSelected(null)} style={s.closeBtn}>
            <Ionicons name="close" size={18} color="#6b7280" />
          </TouchableOpacity>
        </View>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  map: { flex: 1 },
  markerPin: { width: 32, height: 32, borderRadius: 16, justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: '#fff', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.3, shadowRadius: 3, elevation: 4 },
  markerText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  callout: { padding: 8, minWidth: 120 },
  calloutTitle: { fontWeight: '700', fontSize: 14, color: '#111827' },
  calloutSub: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  panel: { backgroundColor: '#fff', paddingVertical: 10, paddingHorizontal: 12, borderTopWidth: 1, borderTopColor: '#f3f4f6' },
  panelTitle: { fontSize: 12, fontWeight: '600', color: '#6b7280', marginBottom: 8 },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20, borderWidth: 1.5, backgroundColor: '#fff' },
  chipDot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { fontSize: 12, fontWeight: '600', color: '#374151' },
  detail: { position: 'absolute', bottom: 100, left: 16, right: 16, backgroundColor: '#fff', borderRadius: 14, padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.12, shadowRadius: 8, elevation: 8 },
  detailTitle: { fontSize: 17, fontWeight: '800', color: '#111827' },
  detailFreshness: { fontSize: 13, fontWeight: '600', marginTop: 4, textTransform: 'capitalize' },
  detailMeta: { fontSize: 12, color: '#6b7280', marginTop: 3 },
  closeBtn: { position: 'absolute', top: 12, right: 12, padding: 4 },
})
