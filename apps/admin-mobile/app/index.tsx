import { useEffect } from 'react'
import { View, ActivityIndicator } from 'react-native'
import { router } from 'expo-router'
import { useAuth } from '@/contexts/AuthContext'

export default function Index() {
  const { session, loading } = useAuth()

  useEffect(() => {
    if (loading) return
    if (session) router.replace('/(tabs)/')
    else router.replace('/(auth)/sign-in')
  }, [session, loading])

  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#1e3a8a' }}>
      <ActivityIndicator color="#fff" size="large" />
    </View>
  )
}
