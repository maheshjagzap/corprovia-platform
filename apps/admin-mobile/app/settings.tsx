import { useEffect, useState } from 'react'
import {
  View, Text, ScrollView, StyleSheet,
  ActivityIndicator, Alert, TextInput,
  TouchableOpacity, KeyboardAvoidingView, Platform,
} from 'react-native'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'

export default function SettingsScreen() {
  const { profile, hasPermission } = useAuth()
  const [settings, setSettings] = useState<Record<string, any> | null>(null)
  const [company, setCompany] = useState<Record<string, any> | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const canManage = hasPermission('company_settings', 'manage')

  useEffect(() => {
    if (profile) load()
  }, [profile])

  async function load() {
    const [cRes, sRes] = await Promise.all([
      supabase.from('companies').select('*').eq('id', profile!.company.id).single(),
      supabase.from('company_settings').select('*').eq('company_id', profile!.company.id).single(),
    ])
    setCompany(cRes.data)
    setSettings(sRes.data)
    setLoading(false)
  }

  async function save() {
    if (!canManage || !company || !settings) return
    setSaving(true)
    const [cErr, sErr] = await Promise.all([
      supabase.from('companies').update({ name: company.name, timezone: company.timezone }).eq('id', company.id).then(r => r.error),
      supabase.from('company_settings').update({
        gps_live_tolerance_seconds: settings.gps_live_tolerance_seconds,
        gps_stale_threshold_seconds: settings.gps_stale_threshold_seconds,
        departure_overdue_grace_minutes: settings.departure_overdue_grace_minutes,
        arrival_overdue_threshold_minutes: settings.arrival_overdue_threshold_minutes,
      }).eq('company_id', settings.company_id).then(r => r.error),
    ])
    setSaving(false)
    if (cErr || sErr) Alert.alert('Error', cErr?.message ?? sErr?.message ?? 'Failed to save')
    else Alert.alert('Saved', 'Company settings updated')
  }

  if (loading) return <View style={s.center}><ActivityIndicator color="#2563eb" size="large" /></View>

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={s.root} contentContainerStyle={s.content}>
        <View style={s.section}>
          <Text style={s.sectionTitle}>Company Profile</Text>
          <View style={s.card}>
            <Text style={s.label}>Company Name</Text>
            <TextInput
              style={[s.input, !canManage && s.disabled]}
              value={company?.name ?? ''}
              onChangeText={v => setCompany((c: any) => ({ ...c, name: v }))}
              editable={canManage}
            />
            <Text style={s.label}>Timezone</Text>
            <TextInput
              style={[s.input, !canManage && s.disabled]}
              value={company?.timezone ?? ''}
              onChangeText={v => setCompany((c: any) => ({ ...c, timezone: v }))}
              editable={canManage}
              placeholder="Asia/Kolkata"
              placeholderTextColor="#9ca3af"
            />
          </View>
        </View>

        {settings && (
          <View style={s.section}>
            <Text style={s.sectionTitle}>GPS Thresholds</Text>
            <View style={s.card}>
              {[
                ['Live Tolerance (seconds)', 'gps_live_tolerance_seconds'],
                ['Stale Threshold (seconds)', 'gps_stale_threshold_seconds'],
                ['Departure Grace (minutes)', 'departure_overdue_grace_minutes'],
                ['Arrival Overdue (minutes)', 'arrival_overdue_threshold_minutes'],
              ].map(([label, key]) => (
                <View key={key}>
                  <Text style={s.label}>{label}</Text>
                  <TextInput
                    style={[s.input, !canManage && s.disabled]}
                    value={String(settings[key] ?? '')}
                    onChangeText={v => setSettings((s: any) => ({ ...s, [key]: parseInt(v) || 0 }))}
                    keyboardType="numeric"
                    editable={canManage}
                  />
                </View>
              ))}
            </View>
          </View>
        )}

        {canManage && (
          <TouchableOpacity style={s.saveBtn} onPress={save} disabled={saving} activeOpacity={0.8}>
            <Text style={s.saveBtnText}>{saving ? 'Saving…' : 'Save Settings'}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  section: { gap: 8 },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 16, gap: 4, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  label: { fontSize: 12, fontWeight: '600', color: '#6b7280', marginTop: 8 },
  input: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#111827', marginTop: 4 },
  disabled: { backgroundColor: '#f9fafb', color: '#9ca3af' },
  saveBtn: { backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  saveBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
})
