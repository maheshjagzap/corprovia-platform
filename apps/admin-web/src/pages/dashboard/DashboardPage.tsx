import { useEffect, useState } from 'react'
import { Truck, AlertTriangle, CheckCircle, Clock, Wifi, WifiOff } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import StatCard from '@/components/ui/StatCard'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { useNavigate } from 'react-router-dom'

interface DashboardMetrics {
  totalVehicles: number
  activeVehicles: number
  activeTrips: number
  completedTripsToday: number
  delayedTrips: number
  openAlerts: number
  livePositions: number
  stalePositions: number
}

export default function DashboardPage() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!profile) return
    fetchMetrics()
    // Refresh every 30 seconds
    const interval = setInterval(fetchMetrics, 30_000)
    return () => clearInterval(interval)
  }, [profile])

  async function fetchMetrics() {
    if (!profile) return
    try {
      const companyId = profile.company.id
      const todayStart = new Date()
      todayStart.setHours(0, 0, 0, 0)

      const [
        vehiclesRes,
        activeTripsRes,
        completedRes,
        delayedRes,
        alertsRes,
        positionsRes,
      ] = await Promise.all([
        supabase.from('vehicles').select('id, status', { count: 'exact' }).eq('company_id', companyId),
        supabase.from('trips').select('id', { count: 'exact' }).eq('company_id', companyId).eq('status', 'in_progress'),
        supabase.from('trips').select('id', { count: 'exact' }).eq('company_id', companyId).eq('status', 'completed').gte('updated_at', todayStart.toISOString()),
        supabase.from('trips').select('id', { count: 'exact' }).eq('company_id', companyId).eq('is_delayed', true).in('status', ['in_progress', 'awaiting_departure']),
        supabase.from('alerts').select('id', { count: 'exact' }).eq('company_id', companyId).eq('status', 'open'),
        supabase.from('vehicle_positions').select('id, is_backfilled, captured_at').eq('company_id', companyId),
      ])

      const now = Date.now()
      const liveThreshold = (profile.company as any).company_settings?.gps_live_tolerance_seconds ?? 90
      let liveCount = 0, staleCount = 0
      for (const pos of positionsRes.data ?? []) {
        const ageSeconds = (now - new Date(pos.captured_at).getTime()) / 1000
        if (!pos.is_backfilled && ageSeconds <= liveThreshold) liveCount++
        else staleCount++
      }

      const vehicles = vehiclesRes.data ?? []
      const activeVehicles = vehicles.filter(v => v.status === 'active').length

      setMetrics({
        totalVehicles: vehiclesRes.count ?? 0,
        activeVehicles,
        activeTrips: activeTripsRes.count ?? 0,
        completedTripsToday: completedRes.count ?? 0,
        delayedTrips: delayedRes.count ?? 0,
        openAlerts: alertsRes.count ?? 0,
        livePositions: liveCount,
        stalePositions: staleCount,
      })
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>
  if (error) return <div className="p-4 bg-red-50 text-red-700 rounded-lg text-sm">{error}</div>
  if (!metrics) return null

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
        <p className="text-sm text-gray-500 mt-1">
          {profile?.company.name} · {new Date().toLocaleDateString('en-IN', { weekday:'long', year:'numeric', month:'long', day:'numeric', timeZone: profile?.company.timezone })}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Total Fleet" value={metrics.totalVehicles} icon={<Truck size={22} />} color="blue" onClick={() => navigate('/vehicles')} />
        <StatCard label="Active Trips" value={metrics.activeTrips} icon={<Clock size={22} />} color="green" onClick={() => navigate('/trips')} />
        <StatCard label="Delayed Trips" value={metrics.delayedTrips} icon={<AlertTriangle size={22} />} color={metrics.delayedTrips > 0 ? 'yellow' : 'gray'} onClick={() => navigate('/trips')} />
        <StatCard label="Open Alerts" value={metrics.openAlerts} icon={<AlertTriangle size={22} />} color={metrics.openAlerts > 0 ? 'red' : 'gray'} onClick={() => navigate('/alerts')} />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard label="Completed Today" value={metrics.completedTripsToday} icon={<CheckCircle size={22} />} color="green" />
        <StatCard label="Active Vehicles" value={metrics.activeVehicles} icon={<Truck size={22} />} color="blue" />
        <StatCard label="Live GPS" value={metrics.livePositions} icon={<Wifi size={22} />} color="green" onClick={() => navigate('/live-tracking')} />
        <StatCard label="Stale / No GPS" value={metrics.stalePositions} icon={<WifiOff size={22} />} color={metrics.stalePositions > 0 ? 'yellow' : 'gray'} onClick={() => navigate('/live-tracking')} />
      </div>

      {metrics.activeTrips === 0 && metrics.totalVehicles === 0 && (
        <div className="card p-8 text-center text-gray-400">
          <Truck size={40} className="mx-auto mb-3 opacity-30" />
          <p className="font-medium text-gray-600">No vehicles or trips yet</p>
          <p className="text-sm mt-1">Add vehicles, drivers and routes to get started.</p>
        </div>
      )}
    </div>
  )
}
