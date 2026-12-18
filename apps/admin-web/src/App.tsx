import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './contexts/AuthContext'
import SignInPage from './pages/auth/SignInPage'
import ResetPasswordPage from './pages/auth/ResetPasswordPage'
import AcceptInvitePage from './pages/auth/AcceptInvitePage'
import AppShell from './components/layout/AppShell'
import DashboardPage from './pages/dashboard/DashboardPage'
import VehiclesPage from './pages/vehicles/VehiclesPage'
import DriversPage from './pages/drivers/DriversPage'
import RoutesPage from './pages/routes/RoutesPage'
import EmployeesPage from './pages/employees/EmployeesPage'
import TripsPage from './pages/trips/TripsPage'
import LiveTrackingPage from './pages/tracking/LiveTrackingPage'
import AlertsPage from './pages/alerts/AlertsPage'
import ReportsPage from './pages/reports/ReportsPage'
import AdminUsersPage from './pages/admin-users/AdminUsersPage'
import CompanySettingsPage from './pages/settings/CompanySettingsPage'
import LoadingSpinner from './components/ui/LoadingSpinner'

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, loading, profile, demoMode } = useAuth()
  if (loading) return <div className="flex h-full items-center justify-center"><LoadingSpinner size="lg" /></div>
  if (!session && !demoMode) return <Navigate to="/sign-in" replace />
  if (!profile) return (
    <div className="flex h-full items-center justify-center flex-col gap-3 text-gray-500">
      <LoadingSpinner size="lg" />
      <p className="text-sm">Loading your company profile…</p>
    </div>
  )
  return <>{children}</>
}

export default function App() {
  const { session, loading, demoMode } = useAuth()

  if (loading) {
    return <div className="flex h-full items-center justify-center"><LoadingSpinner size="lg" /></div>
  }

  return (
    <Routes>
      {/* Public auth routes */}
      <Route path="/sign-in" element={session || demoMode ? <Navigate to="/" replace /> : <SignInPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />

      {/* Protected app shell */}
      <Route path="/" element={<RequireAuth><AppShell /></RequireAuth>}>
        <Route index element={<DashboardPage />} />
        <Route path="live-tracking" element={<LiveTrackingPage />} />
        <Route path="trips" element={<TripsPage />} />
        <Route path="vehicles" element={<VehiclesPage />} />
        <Route path="drivers" element={<DriversPage />} />
        <Route path="routes" element={<RoutesPage />} />
        <Route path="employees" element={<EmployeesPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="admin-users" element={<AdminUsersPage />} />
        <Route path="settings" element={<CompanySettingsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
