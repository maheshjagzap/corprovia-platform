import { useEffect, useState } from 'react'
import {
  View, Text, ScrollView, StyleSheet,
  TouchableOpacity, RefreshControl, ActivityIndicator,
} from 'react-native'
import { router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'

interface Metrics {
  totalVehicles: number
  activeTrips: number
  delayedTrips: number
  openAlerts: number
  livePositions: number
  stalePositions: number
}

function MetricCard({ label, value, icon, color, onPress }: {
  label: string; value: number; icon: string; color: string; onPress?: () => void
}) {
  return (
    <TouchableOpacity style={[s.card, { flex: 1 }]} onPress={onPress} activeOpacity={0.8}>
      <View style={[s.iconBox, { backgroundColor: color + '20' }]}>
        <Ionicons name={icon as any} size={22} color={color} />
      </View>
      <Text style={s.metricValue}>{value}</Text>
      <Text style={s.metricLabel}>{label}</Text>
    </TouchableOpacity>
  )
}

export default function DashboardScreen() {
  const { profile, signOut } = useAuth()
  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    if (!profile) return
    const now = Date.now()
    const liveThreshold = 90

    const [v, at, dt, al, pos] = await Promise.all([
      supabase.from('vehicles').select('id', { count: 'exact', head: true }),
      supabase.from('trips').select('id', { count: 'exact', head: true }).eq('status', 'in_progress'),
      supabase.from('trips').select('id', { count: 'exact', head: true }).eq('is_delayed', true).in('status', ['in_progress', 'awaiting_departure']),
      supabase.from('alerts').select('id', { count: 'exact', head: true }).eq('status', 'open'),
      supabase.from('vehicle_positions').select('captured_at, is_backfilled'),
    ])

    let live = 0, stale = 0
    for (const p of pos.data ?? []) {
      const age = (now - new Date(p.captured_at).getTime()) / 1000
      if (!p.is_backfilled && age <= liveThreshold) live++
      else stale++
    }

    setMetrics({
      totalVehicles: v.count ?? 0,
      activeTrips: at.count ?? 0,
      delayedTrips: dt.count ?? 0,
      openAlerts: al.count ?? 0,
      livePositions: live,
      stalePositions: stale,
    })
    setLoading(false)
    setRefreshing(false)
  }

  if (loading) return <View style={s.center}><ActivityIndicator color="#2563eb" size="large" /></View>

  return (
    <ScrollView
      style={s.root}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} tintColor="#2563eb" />}
    >
      <View style={s.header}>
        <View>
          <Text style={s.company}>{profile?.company.name}</Text>
          <Text style={s.welcome}>Welcome back</Text>
        </View>
        <TouchableOpacity onPress={signOut} style={s.signOutBtn}>
          <Ionicons name="log-out-outline" size={22} color="#6b7280" />
        </TouchableOpacity>
      </View>

      {metrics && (
        <>
          <View style={s.row}>
            <MetricCard label="Fleet" value={metrics.totalVehicles} icon="bus-outline" color="#2563eb" onPress={() => router.push('/(tabs)/trips')} />
            <MetricCard label="Active Trips" value={metrics.activeTrips} icon="navigate-outline" color="#16a34a" onPress={() => router.push('/(tabs)/trips')} />
          </View>
          <View style={s.row}>
            <MetricCard label="Delayed" value={metrics.delayedTrips} icon="warning-outline" color={metrics.delayedTrips > 0 ? '#d97706' : '#9ca3af'} onPress={() => router.push('/(tabs)/trips')} />
            <MetricCard label="Open Alerts" value={metrics.openAlerts} icon="alert-circle-outline" color={metrics.openAlerts > 0 ? '#dc2626' : '#9ca3af'} onPress={() => router.push('/(tabs)/alerts')} />
          </View>
          <View style={s.row}>
            <MetricCard label="Live GPS" value={metrics.livePositions} icon="wifi-outline" color="#16a34a" onPress={() => router.push('/(tabs)/map')} />
            <MetricCard label="Stale GPS" value={metrics.stalePositions} icon="wifi-outline" color={metrics.stalePositions > 0 ? '#d97706' : '#9ca3af'} onPress={() => router.push('/(tabs)/map')} />
          </View>
        </>
      )}
    </ScrollView>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, paddingTop: 20 },
  company: { fontSize: 18, fontWeight: '700', color: '#111827' },
  welcome: { fontSize: 13, color: '#6b7280', marginTop: 2 },
  signOutBtn: { padding: 8 },
  row: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, marginBottom: 12 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 2 },
  iconBox: { width: 42, height: 42, borderRadius: 10, justifyContent: 'center', alignItems: 'center', marginBottom: 10 },
  metricValue: { fontSize: 28, fontWeight: '800', color: '#111827' },
  metricLabel: { fontSize: 12, color: '#6b7280', marginTop: 2 },
})
