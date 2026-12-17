import { useEffect, useState } from 'react'
import {
  View, Text, FlatList, StyleSheet,
  TouchableOpacity, RefreshControl, ActivityIndicator,
  Alert,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { format } from 'date-fns'

interface Trip {
  id: string
  status: string
  trip_type: string
  shift_name: string | null
  is_delayed: boolean
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  routes: { name: string } | null
}

const STATUS_COLOR: Record<string, string> = {
  draft: '#9ca3af', scheduled: '#3b82f6', assigned: '#3b82f6',
  awaiting_departure: '#d97706', in_progress: '#16a34a',
  arrived: '#16a34a', completed: '#6b7280', cancelled: '#9ca3af',
}

export default function TripsScreen() {
  const { hasPermission } = useAuth()
  const [trips, setTrips] = useState<Trip[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState<string>('active')
  const canManage = hasPermission('trips', 'manage')

  useEffect(() => { load() }, [filter])

  async function load() {
    setLoading(true)
    let q = supabase.from('trips')
      .select('id, status, trip_type, shift_name, is_delayed, scheduled_departure_at, scheduled_arrival_at, routes(name)')
      .order('scheduled_departure_at', { ascending: false })
      .limit(50)

    if (filter === 'active') q = q.in('status', ['scheduled', 'assigned', 'awaiting_departure', 'in_progress', 'arrived'])
    else if (filter === 'completed') q = q.eq('status', 'completed')
    else if (filter === 'delayed') q = q.eq('is_delayed', true)

    const { data, error } = await q
    if (!error) setTrips((data ?? []) as any)
    setLoading(false)
    setRefreshing(false)
  }

  async function updateStatus(tripId: string, status: string) {
    const res = await supabase.functions.invoke('trip-events', {
      body: { trip_id: tripId, event_type: status === 'in_progress' ? 'departure' : 'arrival', event_source: 'admin_correction', occurred_at: new Date().toISOString() },
    })
    if (res.error || res.data?.error) {
      Alert.alert('Error', res.data?.error ?? res.error?.message ?? 'Failed to update')
    } else {
      load()
    }
  }

  function renderItem({ item }: { item: Trip }) {
    const color = STATUS_COLOR[item.status] ?? '#9ca3af'
    return (
      <View style={s.tripCard}>
        <View style={s.tripHeader}>
          <Text style={s.tripRoute}>{(item.routes as any)?.name ?? item.shift_name ?? 'No route'}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {item.is_delayed && <Ionicons name="warning" size={14} color="#d97706" />}
            <View style={[s.badge, { backgroundColor: color + '20' }]}>
              <Text style={[s.badgeText, { color }]}>{item.status.replace('_', ' ')}</Text>
            </View>
          </View>
        </View>
        <Text style={s.tripMeta}>
          {item.trip_type} {item.shift_name ? `· ${item.shift_name}` : ''}
        </Text>
        {item.scheduled_departure_at && (
          <Text style={s.tripTime}>
            <Ionicons name="time-outline" size={12} color="#9ca3af" />{' '}
            {format(new Date(item.scheduled_departure_at), 'dd MMM HH:mm')}
          </Text>
        )}
        {canManage && (
          <View style={s.tripActions}>
            {item.status === 'assigned' && (
              <TouchableOpacity style={s.actionBtn} onPress={() => updateStatus(item.id, 'in_progress')}>
                <Text style={s.actionBtnText}>Start Trip</Text>
              </TouchableOpacity>
            )}
            {item.status === 'in_progress' && (
              <TouchableOpacity style={[s.actionBtn, { backgroundColor: '#16a34a' }]} onPress={() => updateStatus(item.id, 'arrived')}>
                <Text style={s.actionBtnText}>Mark Arrived</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    )
  }

  return (
    <View style={s.root}>
      <View style={s.filters}>
        {['active', 'completed', 'delayed'].map(f => (
          <TouchableOpacity key={f} style={[s.filterChip, filter === f && s.filterActive]} onPress={() => setFilter(f)}>
            <Text style={[s.filterText, filter === f && s.filterTextActive]}>{f.charAt(0).toUpperCase() + f.slice(1)}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading && !refreshing
        ? <View style={s.center}><ActivityIndicator color="#2563eb" /></View>
        : (
          <FlatList
            data={trips}
            keyExtractor={i => i.id}
            renderItem={renderItem}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} tintColor="#2563eb" />}
            contentContainerStyle={trips.length === 0 ? s.empty : { padding: 12, gap: 10 }}
            ListEmptyComponent={
              <View style={s.emptyInner}>
                <Ionicons name="calendar-outline" size={48} color="#e5e7eb" />
                <Text style={s.emptyText}>No trips</Text>
              </View>
            }
          />
        )
      }
    </View>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  filters: { flexDirection: 'row', gap: 8, padding: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  filterChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: '#f3f4f6' },
  filterActive: { backgroundColor: '#dbeafe' },
  filterText: { fontSize: 13, color: '#6b7280', fontWeight: '500' },
  filterTextActive: { color: '#2563eb', fontWeight: '600' },
  tripCard: { backgroundColor: '#fff', borderRadius: 12, padding: 14, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  tripHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 },
  tripRoute: { fontSize: 15, fontWeight: '700', color: '#111827', flex: 1, marginRight: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  badgeText: { fontSize: 11, fontWeight: '600', textTransform: 'capitalize' },
  tripMeta: { fontSize: 12, color: '#9ca3af', marginBottom: 3, textTransform: 'capitalize' },
  tripTime: { fontSize: 12, color: '#6b7280' },
  tripActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionBtn: { backgroundColor: '#2563eb', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8 },
  actionBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  empty: { flex: 1 },
  emptyInner: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 80, gap: 10 },
  emptyText: { color: '#9ca3af', fontSize: 15 },
})
