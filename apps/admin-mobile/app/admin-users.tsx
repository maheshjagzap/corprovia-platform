import { useEffect, useState } from 'react'
import {
  View, Text, FlatList, StyleSheet,
  RefreshControl, ActivityIndicator, Alert,
  TouchableOpacity, TextInput, Modal,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'

interface Member {
  id: string
  user_id: string
  status: string
  created_at: string
  roles: { name: string; key: string }
}

export default function AdminUsersScreen() {
  const { profile, hasPermission } = useAuth()
  const [members, setMembers] = useState<Member[]>([])
  const [roles, setRoles] = useState<{ id: string; key: string; name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [showInvite, setShowInvite] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('')
  const [inviting, setInviting] = useState(false)
  const canManage = hasPermission('admin_users', 'manage')

  useEffect(() => { load() }, [])

  async function load() {
    const [mRes, rRes] = await Promise.all([
      supabase.from('company_members').select('*, roles(name, key)').order('created_at'),
      supabase.from('roles').select('id, key, name'),
    ])
    setMembers((mRes.data ?? []) as any)
    setRoles(rRes.data ?? [])
    setLoading(false)
    setRefreshing(false)
  }

  async function invite() {
    if (!inviteEmail || !inviteRole) { Alert.alert('Error', 'Enter email and select a role'); return }
    setInviting(true)
    const res = await supabase.functions.invoke('admin-invitations', {
      body: { action: 'create', company_id: profile!.company.id, email: inviteEmail, role_key: inviteRole },
    })
    setInviting(false)
    if (res.error || res.data?.error) {
      Alert.alert('Error', res.data?.error ?? res.error?.message ?? 'Invitation failed')
    } else {
      Alert.alert('Invitation Sent', `Invite token created for ${inviteEmail}. Share the token with them to complete signup.`)
      setShowInvite(false)
      setInviteEmail('')
      setInviteRole('')
    }
  }

  function renderItem({ item }: { item: Member }) {
    const isActive = item.status === 'active'
    const roleName = (item.roles as any)?.name ?? 'Unknown'
    return (
      <View style={s.card}>
        <View style={s.row}>
          <View style={[s.avatar, { backgroundColor: isActive ? '#dbeafe' : '#f3f4f6' }]}>
            <Ionicons name="person" size={18} color={isActive ? '#2563eb' : '#9ca3af'} />
          </View>
          <View style={s.info}>
            <Text style={s.userId} numberOfLines={1}>{item.user_id}</Text>
            <Text style={s.meta}>Joined {new Date(item.created_at).toLocaleDateString()}</Text>
          </View>
          <View>
            <View style={[s.badge, { backgroundColor: '#dbeafe' }]}>
              <Text style={[s.badgeText, { color: '#2563eb' }]}>{roleName}</Text>
            </View>
            <View style={[s.badge, { backgroundColor: isActive ? '#dcfce7' : '#f3f4f6', marginTop: 4 }]}>
              <Text style={[s.badgeText, { color: isActive ? '#16a34a' : '#6b7280' }]}>{item.status}</Text>
            </View>
          </View>
        </View>
      </View>
    )
  }

  if (loading) return <View style={s.center}><ActivityIndicator color="#2563eb" size="large" /></View>

  return (
    <View style={s.root}>
      <FlatList
        data={members}
        keyExtractor={i => i.id}
        renderItem={renderItem}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} tintColor="#2563eb" />}
        contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 100 }}
        ListEmptyComponent={
          <View style={s.empty}>
            <Ionicons name="people-outline" size={48} color="#e5e7eb" />
            <Text style={s.emptyText}>No admin users</Text>
          </View>
        }
      />

      {canManage && (
        <TouchableOpacity style={s.fab} onPress={() => setShowInvite(true)}>
          <Ionicons name="person-add" size={22} color="#fff" />
        </TouchableOpacity>
      )}

      <Modal visible={showInvite} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowInvite(false)}>
        <View style={s.modal}>
          <View style={s.modalHeader}>
            <Text style={s.modalTitle}>Invite Admin</Text>
            <TouchableOpacity onPress={() => setShowInvite(false)}>
              <Ionicons name="close" size={24} color="#6b7280" />
            </TouchableOpacity>
          </View>
          <View style={s.modalBody}>
            <Text style={s.label}>Email Address</Text>
            <TextInput
              style={s.input}
              value={inviteEmail}
              onChangeText={setInviteEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              placeholder="colleague@company.com"
              placeholderTextColor="#9ca3af"
            />
            <Text style={s.label}>Role</Text>
            <View style={s.roleGrid}>
              {roles.filter(r => r.key !== 'company_owner').map(r => (
                <TouchableOpacity
                  key={r.id}
                  style={[s.roleChip, inviteRole === r.key && s.roleChipActive]}
                  onPress={() => setInviteRole(r.key)}
                >
                  <Text style={[s.roleChipText, inviteRole === r.key && s.roleChipTextActive]}>{r.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity style={[s.sendBtn, (!inviteEmail || !inviteRole) && s.sendBtnDisabled]} onPress={invite} disabled={inviting || !inviteEmail || !inviteRole}>
              <Text style={s.sendBtnText}>{inviting ? 'Sending…' : 'Send Invitation'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 14, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
  info: { flex: 1 },
  userId: { fontSize: 11, fontFamily: 'monospace', color: '#374151' },
  meta: { fontSize: 11, color: '#9ca3af', marginTop: 2 },
  badge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, alignSelf: 'flex-start' },
  badgeText: { fontSize: 10, fontWeight: '600' },
  empty: { justifyContent: 'center', alignItems: 'center', paddingTop: 80, gap: 8 },
  emptyText: { color: '#9ca3af', fontSize: 15 },
  fab: { position: 'absolute', bottom: 24, right: 24, width: 56, height: 56, borderRadius: 28, backgroundColor: '#2563eb', justifyContent: 'center', alignItems: 'center', shadowColor: '#2563eb', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 8 },
  modal: { flex: 1, backgroundColor: '#fff' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#111827' },
  modalBody: { padding: 20, gap: 4 },
  label: { fontSize: 13, fontWeight: '600', color: '#374151', marginTop: 16, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#111827' },
  roleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roleChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1.5, borderColor: '#e5e7eb', backgroundColor: '#fff' },
  roleChipActive: { borderColor: '#2563eb', backgroundColor: '#dbeafe' },
  roleChipText: { fontSize: 13, color: '#6b7280', fontWeight: '500' },
  roleChipTextActive: { color: '#2563eb', fontWeight: '600' },
  sendBtn: { backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 24 },
  sendBtnDisabled: { opacity: 0.5 },
  sendBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
})
