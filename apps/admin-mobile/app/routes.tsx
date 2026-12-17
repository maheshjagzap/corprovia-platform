import { useEffect, useState } from 'react'
import {
  View, Text, FlatList, StyleSheet,
  TouchableOpacity, RefreshControl, ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'

interface Route {
  id: string
  name: string
  code: string | null
  direction: string | null
  status: string
  stop_count?: number
}

export default function RoutesScreen() {
  const [routes, setRoutes] = useState<Route[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [stops, setStops] = useState<Record<string, any[]>>({})

  useEffect(() => { load() }, [])

  async function load() {
    const { data } = await supabase
      .from('routes')
      .select('id, name, code, direction, status')
      .order('name')
    setRoutes(data ?? [])
    setLoading(false)
    setRefreshing(false)
  }

  async function loadStops(routeId: string) {
    if (stops[routeId]) { setExpanded(expanded === routeId ? null : routeId); return }
    const { data } = await supabase
      .from('stops')
      .select('id, name, sequence_order, address')
      .eq('route_id', routeId)
      .order('sequence_order')
    setStops(prev => ({ ...prev, [routeId]: data ?? [] }))
    setExpanded(routeId)
  }

  function renderItem({ item }: { item: Route }) {
    const isExpanded = expanded === item.id
    const routeStops = stops[item.id] ?? []
    return (
      <View style={s.card}>
        <TouchableOpacity style={s.routeRow} onPress={() => loadStops(item.id)} activeOpacity={0.7}>
          <View style={s.routeIcon}>
            <Ionicons name="git-branch-outline" size={18} color="#2563eb" />
          </View>
          <View style={s.routeInfo}>
            <Text style={s.routeName}>{item.name}</Text>
            <Text style={s.routeMeta}>
              {item.code ? `[${item.code}]` : ''} {item.direction ?? ''} · {item.status}
            </Text>
          </View>
          <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={16} color="#9ca3af" />
        </TouchableOpacity>
        {isExpanded && (
          <View style={s.stopsContainer}>
            {routeStops.length === 0
              ? <Text style={s.noStops}>No stops defined</Text>
              : routeStops.map((stop, i) => (
                <View key={stop.id} style={s.stopRow}>
                  <View style={s.stopNum}>
                    <Text style={s.stopNumText}>{stop.sequence_order}</Text>
                  </View>
                  <View style={s.stopInfo}>
                    <Text style={s.stopName}>{stop.name}</Text>
                    {stop.address && <Text style={s.stopAddr} numberOfLines={1}>{stop.address}</Text>}
                  </View>
                </View>
              ))}
          </View>
        )}
      </View>
    )
  }

  if (loading) return <View style={s.center}><ActivityIndicator color="#2563eb" size="large" /></View>

  return (
    <FlatList
      data={routes}
      keyExtractor={i => i.id}
      renderItem={renderItem}
      style={s.root}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} tintColor="#2563eb" />}
      contentContainerStyle={routes.length === 0 ? s.empty : { padding: 12, gap: 10 }}
      ListEmptyComponent={
        <View style={s.emptyInner}>
          <Ionicons name="map-outline" size={48} color="#e5e7eb" />
          <Text style={s.emptyText}>No routes yet</Text>
          <Text style={s.emptyHint}>Create routes from the web app</Text>
        </View>
      }
    />
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 12, overflow: 'hidden', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  routeIcon: { width: 38, height: 38, borderRadius: 9, backgroundColor: '#dbeafe', justifyContent: 'center', alignItems: 'center' },
  routeInfo: { flex: 1 },
  routeName: { fontSize: 15, fontWeight: '700', color: '#111827' },
  routeMeta: { fontSize: 12, color: '#6b7280', marginTop: 2, textTransform: 'capitalize' },
  stopsContainer: { borderTopWidth: 1, borderTopColor: '#f3f4f6', paddingHorizontal: 14, paddingBottom: 10 },
  noStops: { fontSize: 13, color: '#9ca3af', paddingVertical: 10 },
  stopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f9fafb' },
  stopNum: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#dbeafe', justifyContent: 'center', alignItems: 'center', marginTop: 1 },
  stopNumText: { fontSize: 11, fontWeight: '800', color: '#2563eb' },
  stopInfo: { flex: 1 },
  stopName: { fontSize: 13, fontWeight: '600', color: '#374151' },
  stopAddr: { fontSize: 11, color: '#9ca3af', marginTop: 1 },
  empty: { flex: 1 },
  emptyInner: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 80, gap: 8 },
  emptyText: { color: '#6b7280', fontSize: 16, fontWeight: '600' },
  emptyHint: { color: '#9ca3af', fontSize: 13 },
})
