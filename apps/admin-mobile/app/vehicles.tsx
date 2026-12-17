import { useEffect, useState } from 'react'
import {
  View, Text, FlatList, StyleSheet,
  TouchableOpacity, RefreshControl, ActivityIndicator, Alert,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'

interface Vehicle {
  id: string
  registration: string
  fleet_number: string | null
  vehicle_type: string
  make: string | null
  model: string | null
  capacity: number | null
  status: string
}

const STATUS_COLOR: Record<string, string> = {
  active: '#16a34a',
  inactive: '#6b7280',
  maintenance: '#d97706',
}

export default function VehiclesScreen() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => { load() }, [])

  async function load() {
    const { data, error } = await supabase
      .from('vehicles')
      .select('id, registration, fleet_number, vehicle_type, make, model, capacity, status')
      .order('registration')
    if (error) Alert.alert('Error', error.message)
    else setVehicles(data ?? [])
    setLoading(false)
    setRefreshing(false)
  }

  function renderItem({ item }: { item: Vehicle }) {
    const color = STATUS_COLOR[item.status] ?? '#6b7280'
    return (
      <View style={s.card}>
        <View style={s.row}>
          <View style={[s.typeIcon, { backgroundColor: item.vehicle_type === 'bus' ? '#dbeafe' : '#f0fdf4' }]}>
            <Ionicons name={item.vehicle_type === 'bus' ? 'bus-outline' : 'car-outline'} size={20} color={item.vehicle_type === 'bus' ? '#2563eb' : '#16a34a'} />
          </View>
          <View style={s.info}>
            <Text style={s.reg}>{item.registration}</Text>
            <Text style={s.meta}>
              {[item.make, item.model].filter(Boolean).join(' ') || item.vehicle_type}
              {item.fleet_number ? ` · ${item.fleet_number}` : ''}
              {item.capacity ? ` · ${item.capacity} seats` : ''}
            </Text>
          </View>
          <View style={[s.badge, { backgroundColor: color + '20' }]}>
            <Text style={[s.badgeText, { color }]}>{item.status}</Text>
          </View>
        </View>
      </View>
    )
  }

  if (loading) return <View style={s.center}><ActivityIndicator color="#2563eb" size="large" /></View>

  return (
    <FlatList
      data={vehicles}
      keyExtractor={i => i.id}
      renderItem={renderItem}
      style={s.root}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} tintColor="#2563eb" />}
      contentContainerStyle={vehicles.length === 0 ? s.empty : { padding: 12, gap: 10 }}
      ListEmptyComponent={
        <View style={s.emptyInner}>
          <Ionicons name="bus-outline" size={48} color="#e5e7eb" />
          <Text style={s.emptyText}>No vehicles yet</Text>
          <Text style={s.emptyHint}>Add vehicles from the web app</Text>
        </View>
      }
    />
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 14, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  typeIcon: { width: 42, height: 42, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  info: { flex: 1 },
  reg: { fontSize: 15, fontWeight: '700', color: '#111827', fontFamily: 'monospace' },
  meta: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  badgeText: { fontSize: 11, fontWeight: '600', textTransform: 'capitalize' },
  empty: { flex: 1 },
  emptyInner: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 80, gap: 8 },
  emptyText: { color: '#6b7280', fontSize: 16, fontWeight: '600' },
  emptyHint: { color: '#9ca3af', fontSize: 13 },
})
