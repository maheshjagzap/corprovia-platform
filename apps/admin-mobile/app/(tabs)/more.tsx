import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Alert } from 'react-native'
import { router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '@/contexts/AuthContext'

export default function MoreScreen() {
  const { profile, signOut } = useAuth()

  async function handleSignOut() {
    Alert.alert('Sign Out', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: async () => { await signOut(); router.replace('/(auth)/sign-in') } },
    ])
  }

  const sections = [
    {
      title: 'Manage',
      items: [
        { label: 'Vehicles', icon: 'bus-outline', route: '/vehicles' },
        { label: 'Drivers', icon: 'person-outline', route: '/drivers' },
        { label: 'Routes & Stops', icon: 'map-outline', route: '/routes' },
        { label: 'Employees', icon: 'people-outline', route: '/employees' },
      ],
    },
    {
      title: 'Settings',
      items: [
        { label: 'Company Settings', icon: 'settings-outline', route: '/settings' },
        { label: 'Admin Users', icon: 'person-add-outline', route: '/admin-users' },
      ],
    },
  ]

  return (
    <ScrollView style={s.root}>
      {/* Profile card */}
      <View style={s.profileCard}>
        <View style={s.avatar}>
          <Text style={s.avatarText}>{profile?.role.name[0] ?? 'A'}</Text>
        </View>
        <View>
          <Text style={s.profileName}>{profile?.company.name}</Text>
          <Text style={s.profileRole}>{profile?.role.name}</Text>
        </View>
      </View>

      {sections.map(sec => (
        <View key={sec.title} style={s.section}>
          <Text style={s.sectionTitle}>{sec.title}</Text>
          <View style={s.sectionCard}>
            {sec.items.map((item, i) => (
              <TouchableOpacity
                key={item.route}
                style={[s.row, i < sec.items.length - 1 && s.rowBorder]}
                onPress={() => router.push(item.route as any)}
                activeOpacity={0.7}
              >
                <Ionicons name={item.icon as any} size={20} color="#2563eb" />
                <Text style={s.rowLabel}>{item.label}</Text>
                <Ionicons name="chevron-forward" size={16} color="#d1d5db" />
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ))}

      <TouchableOpacity style={s.signOut} onPress={handleSignOut}>
        <Ionicons name="log-out-outline" size={20} color="#dc2626" />
        <Text style={s.signOutText}>Sign Out</Text>
      </TouchableOpacity>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 14, margin: 16, backgroundColor: '#fff', borderRadius: 14, padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#dbeafe', justifyContent: 'center', alignItems: 'center' },
  avatarText: { fontSize: 20, fontWeight: '800', color: '#2563eb' },
  profileName: { fontSize: 16, fontWeight: '700', color: '#111827' },
  profileRole: { fontSize: 13, color: '#6b7280', marginTop: 2 },
  section: { marginHorizontal: 16, marginBottom: 16 },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: '#9ca3af', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 },
  sectionCard: { backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 3, elevation: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  rowLabel: { flex: 1, fontSize: 15, color: '#111827', fontWeight: '500' },
  signOut: { flexDirection: 'row', alignItems: 'center', gap: 10, margin: 16, backgroundColor: '#fff', borderRadius: 14, padding: 16, borderWidth: 1, borderColor: '#fecaca' },
  signOutText: { fontSize: 15, color: '#dc2626', fontWeight: '600' },
})
