import { useEffect, useState } from 'react'
import {
  View, Text, FlatList, StyleSheet,
  TouchableOpacity, RefreshControl, ActivityIndicator,
  TextInput, Alert,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { formatDistanceToNow } from 'date-fns'

interface AlertRow {
  id: string
  alert_type: string
  severity: string
  status: string
  title: string
  description: string | null
  created_at: string
}

const SEV_COLOR = { critical: '#dc2626', warning: '#d97706', info: '#3b82f6' }
const STATUS_COLOR = { open: '#dc2626', acknowledged: '#d97706', resolved: '#16a34a', auto_resolved: '#6b7280' }

export default function AlertsScreen() {
  const { hasPermission } = useAuth()
  const [alerts, setAlerts] = useState<AlertRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState<'open' | 'acknowledged' | 'resolved'>('open')
  const canManage = hasPermission('alerts', 'manage')

  useEffect(() => { load() }, [filter])

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('alerts')
      .select('id, alert_type, severity, status, title, description, created_at')
      .eq('status', filter)
      .order('created_at', { ascending: false })
      .limit(50)
    setAlerts((data ?? []) as any)
    setLoading(false)
    setRefreshing(false)
  }

  async function acknowledge(id: string) {
    const { error } = await supabase.from('alerts')
      .update({ status: 'acknowledged', acknowledged_at: new Date().toISOString() })
      .eq('id', id)
    if (error) Alert.alert('Error', error.message)
    else load()
  }

  async function resolve(id: string) {
    const { error } = await supabase.from('alerts')
      .update({ status: 'resolved', resolved_at: new Date().toISOString() })
      .eq('id', id)
    if (error) Alert.alert('Error', error.message)
    else load()
  }

  function renderItem({ item }: { item: AlertRow }) {
    const sevColor = (SEV_COLOR as any)[item.severity] ?? '#6b7280'
    return (
      <View style={s.alertCard}>
        <View style={s.alertHeader}>
          <Ionicons name={item.severity === 'critical' ? 'alert-circle' : 'warning'} size={18} color={sevColor} />
          <Text style={s.alertTitle} numberOfLines={1}>{item.title}</Text>
          <View style={[s.badge, { backgroundColor: sevColor + '20' }]}>
            <Text style={[s.badgeText, { color: sevColor }]}>{item.severity}</Text>
          </View>
        </View>
        {item.description ? <Text style={s.alertDesc} numberOfLines={2}>{item.description}</Text> : null}
        <Text style={s.alertMeta}>
          {item.alert_type.replace(/_/g, ' ')} · {formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}
        </Text>
        {canManage && (
          <View style={s.actions}>
            {item.status === 'open' && (
              <TouchableOpacity style={s.actionBtn} onPress={() => acknowledge(item.id)}>
                <Text style={s.actionText}>Acknowledge</Text>
              </TouchableOpacity>
            )}
            {(item.status === 'open' || item.status === 'acknowledged') && (
              <TouchableOpacity style={[s.actionBtn, { backgroundColor: '#16a34a' }]} onPress={() => resolve(item.id)}>
                <Text style={s.actionText}>Resolve</Text>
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
        {(['open', 'acknowledged', 'resolved'] as const).map(f => (
          <TouchableOpacity key={f} style={[s.chip, filter === f && s.chipActive]} onPress={() => setFilter(f)}>
            <Text style={[s.chipText, filter === f && s.chipTextActive]}>{f.charAt(0).toUpperCase() + f.slice(1)}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {loading && !refreshing
        ? <View style={s.center}><ActivityIndicator color="#2563eb" /></View>
        : (
          <FlatList
            data={alerts}
            keyExtractor={i => i.id}
            renderItem={renderItem}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} tintColor="#2563eb" />}
            contentContainerStyle={alerts.length === 0 ? s.empty : { padding: 12, gap: 10 }}
            ListEmptyComponent={
              <View style={s.emptyInner}>
                <Ionicons name="notifications-outline" size={48} color="#e5e7eb" />
                <Text style={s.emptyText}>No {filter} alerts</Text>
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
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: '#f3f4f6' },
  chipActive: { backgroundColor: '#dbeafe' },
  chipText: { fontSize: 13, color: '#6b7280', fontWeight: '500' },
  chipTextActive: { color: '#2563eb', fontWeight: '600' },
  alertCard: { backgroundColor: '#fff', borderRadius: 12, padding: 14, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  alertHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  alertTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: '#111827' },
  badge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  badgeText: { fontSize: 11, fontWeight: '600' },
  alertDesc: { fontSize: 13, color: '#6b7280', marginBottom: 6 },
  alertMeta: { fontSize: 11, color: '#9ca3af', textTransform: 'capitalize' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionBtn: { backgroundColor: '#2563eb', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  actionText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  empty: { flex: 1 },
  emptyInner: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 80, gap: 10 },
  emptyText: { color: '#9ca3af', fontSize: 15 },
})
