import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { AuthProvider } from '@/contexts/AuthContext'

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: '#1e3a8a' },
          headerTintColor: '#fff',
          headerTitleStyle: { fontWeight: '700' },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="vehicles" options={{ title: 'Vehicles' }} />
        <Stack.Screen name="drivers" options={{ title: 'Drivers' }} />
        <Stack.Screen name="routes" options={{ title: 'Routes & Stops' }} />
        <Stack.Screen name="employees" options={{ title: 'Employees' }} />
        <Stack.Screen name="settings" options={{ title: 'Company Settings' }} />
        <Stack.Screen name="admin-users" options={{ title: 'Admin Users' }} />
      </Stack>
    </AuthProvider>
  )
}
