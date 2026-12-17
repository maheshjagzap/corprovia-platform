import { useEffect, useState } from 'react'
import {
  View, Text, FlatList, StyleSheet,
  RefreshControl, ActivityIndicator, Alert,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'

interface Driver {
  id: string
  name: string
  phone: string | null
  email: string | null
  license_number: string | null
  license_expiry: string | null
  status: string
}

export default function DriversScreen() {
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => { load() }, [])

  async function load() {
    const { data, error } = await supabase
      .from('drivers')
      .select('id, name, phone, email, license_number, license_expiry, status')
      .order('name')
    if (error) Alert.alert('Error', error.message)
    else setDrivers(data ?? [])
    setLoading(false)
    setRefreshing(false)
  }

  function renderItem({ item }: { item: Driver }) {
    const isActive = item.status === 'active'
    return (
      <View style={s.card}>
        <View style={s.row}>
          <View style={[s.avatar, { backgroundColor: isActive ? '#dbeafe' : '#f3f4f6' }]}>
            <Text style={[s.avatarText, { color: isActive ? '#2563eb' : '#9ca3af' }]}>
              {item.name.charAt(0).toUpperCase()}
            </Text>
          </View>
          <View style={s.info}>
            <Text style={s.name}>{item.name}</Text>
            <Text style={s.meta}>{item.phone ?? item.email ?? 'No contact'}</Text>
            {item.license_number && (
              <Text style={s.license}>Lic: {item.license_number}{item.license_expiry ? ` · Exp: ${item.license_expiry}` : ''}</Text>
            )}
          </View>
          <View style={[s.badge, { backgroundColor: isActive ? '#dcfce7' : '#f3f4f6' }]}>
            <Text style={[s.badgeText, { color: isActive ? '#16a34a' : '#6b7280' }]}>{item.status}</Text>
          </View>
        </View>
      </View>
    )
  }

  if (loading) return <View style={s.center}><ActivityIndicator color="#2563eb" size="large" /></View>

  return (
    <FlatList
      data={drivers}
      keyExtractor={i => i.id}
      renderItem={renderItem}
      style={s.root}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} tintColor="#2563eb" />}
      contentContainerStyle={drivers.length === 0 ? s.empty : { padding: 12, gap: 10 }}
      ListEmptyComponent={
        <View style={s.emptyInner}>
          <Ionicons name="person-outline" size={48} color="#e5e7eb" />
          <Text style={s.emptyText}>No drivers yet</Text>
          <Text style={s.emptyHint}>Add drivers from the web app</Text>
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
  avatar: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  avatarText: { fontSize: 18, fontWeight: '800' },
  info: { flex: 1 },
  name: { fontSize: 15, fontWeight: '700', color: '#111827' },
  meta: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  license: { fontSize: 11, color: '#9ca3af', marginTop: 2, fontFamily: 'monospace' },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  badgeText: { fontSize: 11, fontWeight: '600', textTransform: 'capitalize' },
  empty: { flex: 1 },
  emptyInner: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 80, gap: 8 },
  emptyText: { color: '#6b7280', fontSize: 16, fontWeight: '600' },
  emptyHint: { color: '#9ca3af', fontSize: 13 },
})
