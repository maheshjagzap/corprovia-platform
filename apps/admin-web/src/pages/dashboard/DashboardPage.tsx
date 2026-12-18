import { useEffect, useState } from 'react'
import { Truck, AlertTriangle, CheckCircle, Clock, Wifi, WifiOff, Calendar, ArrowRight } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import StatCard from '@/components/ui/StatCard'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { useNavigate } from 'react-router-dom'
import { format, isToday } from 'date-fns'

interface DashboardMetrics {
  totalVehicles: number
  activeVehicles: number
  activeTrips: number
  completedTripsToday: number
  delayedTrips: number
  openAlerts: number
  criticalAlerts: number
  livePositions: number
  stalePositions: number
}

interface TripTimeline {
  id: string
  route_name: string | null
  shift_name: string | null
  status: string
  scheduled_departure_at: string | null
  scheduled_arrival_at: string | null
  actual_departure_at: string | null
  actual_arrival_at: string | null
  is_delayed: boolean
  vehicle_registration: string | null
  driver_name: string | null
}

export default function DashboardPage() {
  const { profile, demoMode } = useAuth()
  const navigate = useNavigate()
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null)
  const [timeline, setTimeline] = useState<TripTimeline[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!profile) return
    if (demoMode) {
      setMetrics({
        totalVehicles: 18,
        activeVehicles: 14,
        activeTrips: 6,
        completedTripsToday: 9,
        delayedTrips: 2,
        openAlerts: 4,
        criticalAlerts: 1,
        livePositions: 13,
        stalePositions: 2,
      })
      const now = new Date()
      const at = (hours: number, minutes: number) => {
        const value = new Date(now)
        value.setHours(hours, minutes, 0, 0)
        return value.toISOString()
      }
      setTimeline([
        { id: 'demo-1', route_name: 'Route 101 - North', shift_name: 'Morning Shift', status: 'in_progress', scheduled_departure_at: at(8, 0), scheduled_arrival_at: at(9, 30), actual_departure_at: at(8, 4), actual_arrival_at: null, is_delayed: true, vehicle_registration: 'MH 12 AB 1234', driver_name: 'Rajesh Kumar' },
        { id: 'demo-2', route_name: 'Route 204 - East', shift_name: 'Morning Shift', status: 'completed', scheduled_departure_at: at(7, 30), scheduled_arrival_at: at(8, 45), actual_departure_at: at(7, 28), actual_arrival_at: at(8, 43), is_delayed: false, vehicle_registration: 'MH 12 CD 5678', driver_name: 'Anita Patil' },
        { id: 'demo-3', route_name: 'Route 305 - West', shift_name: 'Evening Shift', status: 'awaiting_departure', scheduled_departure_at: at(18, 0), scheduled_arrival_at: at(19, 20), actual_departure_at: null, actual_arrival_at: null, is_delayed: false, vehicle_registration: 'MH 12 EF 9012', driver_name: 'Vijay Singh' },
      ])
      setLoading(false)
      return
    }
    fetchAll()
    const interval = setInterval(fetchAll, 30_000)
    return () => clearInterval(interval)
  }, [profile])

  async function fetchAll() {
    if (!profile) return
    try {
      await Promise.all([fetchMetrics(), fetchTimeline()])
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function fetchMetrics() {
    if (!profile) return
    const companyId = profile.company.id
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)

    const [vehiclesRes, activeTripsRes, completedRes, delayedRes, alertsRes, positionsRes] = await Promise.all([
      supabase.from('vehicles').select('id, status').eq('company_id', companyId),
      supabase.from('trips').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('status', 'in_progress'),
      supabase.from('trips').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('status', 'completed').gte('updated_at', todayStart.toISOString()),
      supabase.from('trips').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('is_delayed', true).in('status', ['in_progress', 'awaiting_departure']),
      supabase.from('alerts').select('id, severity').eq('company_id', companyId).eq('status', 'open'),
      supabase.from('vehicle_positions').select('captured_at, is_backfilled').eq('company_id', companyId),
    ])

    const now = Date.now()
    const liveThreshold = 90
    let live = 0, stale = 0
    for (const p of positionsRes.data ?? []) {
      const age = (now - new Date(p.captured_at).getTime()) / 1000
      if (!p.is_backfilled && age <= liveThreshold) live++
      else stale++
    }

    const vehicles = vehiclesRes.data ?? []
    const alertsList = alertsRes.data ?? []

    setMetrics({
      totalVehicles: vehicles.length,
      activeVehicles: vehicles.filter(v => v.status === 'active').length,
      activeTrips: activeTripsRes.count ?? 0,
      completedTripsToday: completedRes.count ?? 0,
      delayedTrips: delayedRes.count ?? 0,
      openAlerts: alertsList.length,
      criticalAlerts: alertsList.filter(a => a.severity === 'critical').length,
      livePositions: live,
      stalePositions: stale,
    })
  }

  async function fetchTimeline() {
    if (!profile) return
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)
    const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999)

    // Trips for today with their assignments
    const { data: tripsData } = await supabase
      .from('trips')
      .select(`
        id, status, shift_name, is_delayed,
        scheduled_departure_at, scheduled_arrival_at,
        routes(name),
        trip_assignments(
          vehicles(registration),
          drivers(name)
        ),
        trip_events(event_type, occurred_at)
      `)
      .eq('company_id', profile.company.id)
      .gte('scheduled_departure_at', todayStart.toISOString())
      .lte('scheduled_departure_at', todayEnd.toISOString())
      .order('scheduled_departure_at', { ascending: true })
      .limit(20)

    const tl: TripTimeline[] = (tripsData ?? []).map((t: any) => {
      const depEvent = (t.trip_events ?? []).find((e: any) => e.event_type === 'departure')
      const arrEvent = (t.trip_events ?? []).find((e: any) => e.event_type === 'arrival')
      return {
        id: t.id,
        route_name: t.routes?.name ?? null,
        shift_name: t.shift_name,
        status: t.status,
        scheduled_departure_at: t.scheduled_departure_at,
        scheduled_arrival_at: t.scheduled_arrival_at,
        actual_departure_at: depEvent?.occurred_at ?? null,
        actual_arrival_at: arrEvent?.occurred_at ?? null,
        is_delayed: t.is_delayed,
        vehicle_registration: t.trip_assignments?.vehicles?.registration ?? null,
        driver_name: t.trip_assignments?.drivers?.name ?? null,
      }
    })
    setTimeline(tl)
  }

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>
  if (error) return <div className="p-4 bg-red-50 text-red-700 rounded-lg text-sm">{error}</div>
  if (!metrics) return null

  const statusColor: Record<string, string> = {
    draft: '#9ca3af', scheduled: '#3b82f6', assigned: '#3b82f6',
    awaiting_departure: '#d97706', in_progress: '#16a34a',
    arrived: '#059669', completed: '#6b7280', cancelled: '#9ca3af',
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
        <p className="text-sm text-gray-500 mt-1">
          {profile?.company.name} · {new Date().toLocaleDateString('en-IN', {
            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
            timeZone: profile?.company.timezone,
          })}
        </p>
      </div>

      {/* Metric cards row 1 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        <StatCard label="Total Fleet" value={metrics.totalVehicles} icon={<Truck size={22} />} color="blue" onClick={() => navigate('/vehicles')} />
        <StatCard label="Active Trips" value={metrics.activeTrips} icon={<Clock size={22} />} color="green" onClick={() => navigate('/trips')} />
        <StatCard label="Delayed Trips" value={metrics.delayedTrips} icon={<AlertTriangle size={22} />} color={metrics.delayedTrips > 0 ? 'yellow' : 'gray'} onClick={() => navigate('/trips')} />
        <StatCard
          label={metrics.criticalAlerts > 0 ? `${metrics.criticalAlerts} Critical Alerts` : 'Open Alerts'}
          value={metrics.openAlerts}
          icon={<AlertTriangle size={22} />}
          color={metrics.criticalAlerts > 0 ? 'red' : metrics.openAlerts > 0 ? 'yellow' : 'gray'}
          onClick={() => navigate('/alerts')}
        />
      </div>

      {/* Metric cards row 2 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Completed Today" value={metrics.completedTripsToday} icon={<CheckCircle size={22} />} color="green" />
        <StatCard label="Active Vehicles" value={metrics.activeVehicles} icon={<Truck size={22} />} color="blue" />
        <StatCard label="Live GPS" value={metrics.livePositions} icon={<Wifi size={22} />} color="green" onClick={() => navigate('/live-tracking')} />
        <StatCard label="Stale / No GPS" value={metrics.stalePositions} icon={<WifiOff size={22} />} color={metrics.stalePositions > 0 ? 'yellow' : 'gray'} onClick={() => navigate('/live-tracking')} />
      </div>

      {/* Departure / Arrival Timeline */}
      <div className="card mb-6">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <Calendar size={16} className="text-gray-400" />
            <h2 className="text-sm font-semibold text-gray-800">Today's Departure & Arrival Timeline</h2>
          </div>
          <button
            onClick={() => navigate('/trips')}
            className="text-xs text-brand-600 hover:text-brand-700 flex items-center gap-1"
          >
            View all trips <ArrowRight size={12} />
          </button>
        </div>

        {timeline.length === 0 ? (
          <div className="px-5 py-10 text-center text-gray-400 text-sm">
            No trips scheduled for today. <button onClick={() => navigate('/trips')} className="text-brand-600 hover:underline">Create a trip</button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-400 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-2.5 text-left">Route / Shift</th>
                  <th className="px-4 py-2.5 text-left">Vehicle · Driver</th>
                  <th className="px-4 py-2.5 text-left">Sched. Dep.</th>
                  <th className="px-4 py-2.5 text-left">Actual Dep.</th>
                  <th className="px-4 py-2.5 text-left">Sched. Arr.</th>
                  <th className="px-4 py-2.5 text-left">Actual Arr.</th>
                  <th className="px-4 py-2.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {timeline.map(t => {
                  // Compute departure delay in minutes
                  const depDelay = t.actual_departure_at && t.scheduled_departure_at
                    ? Math.round((new Date(t.actual_departure_at).getTime() - new Date(t.scheduled_departure_at).getTime()) / 60000)
                    : null
                  const arrDelay = t.actual_arrival_at && t.scheduled_arrival_at
                    ? Math.round((new Date(t.actual_arrival_at).getTime() - new Date(t.scheduled_arrival_at).getTime()) / 60000)
                    : null

                  return (
                    <tr
                      key={t.id}
                      className="hover:bg-gray-50 cursor-pointer"
                      onClick={() => navigate('/trips')}
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-800">{t.route_name ?? '—'}</p>
                        {t.shift_name && <p className="text-xs text-gray-400">{t.shift_name}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {t.vehicle_registration && <p className="font-medium font-mono">{t.vehicle_registration}</p>}
                        {t.driver_name && <p className="text-gray-400">{t.driver_name}</p>}
                        {!t.vehicle_registration && <p className="text-gray-400">Not assigned</p>}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {t.scheduled_departure_at ? format(new Date(t.scheduled_departure_at), 'HH:mm') : '—'}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {t.actual_departure_at ? (
                          <span>
                            <span className="text-gray-800 font-medium">{format(new Date(t.actual_departure_at), 'HH:mm')}</span>
                            {depDelay !== null && depDelay > 2 && (
                              <span className="ml-1 text-red-500">+{depDelay}m</span>
                            )}
                            {depDelay !== null && depDelay <= 0 && (
                              <span className="ml-1 text-green-600">On time</span>
                            )}
                          </span>
                        ) : (
                          <span className="text-gray-400">Not recorded</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {t.scheduled_arrival_at ? format(new Date(t.scheduled_arrival_at), 'HH:mm') : '—'}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {t.actual_arrival_at ? (
                          <span>
                            <span className="text-gray-800 font-medium">{format(new Date(t.actual_arrival_at), 'HH:mm')}</span>
                            {arrDelay !== null && arrDelay > 2 && (
                              <span className="ml-1 text-red-500">+{arrDelay}m</span>
                            )}
                            {arrDelay !== null && arrDelay <= 0 && (
                              <span className="ml-1 text-green-600">On time</span>
                            )}
                          </span>
                        ) : (
                          <span className="text-gray-400">Not recorded</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium"
                            style={{ backgroundColor: (statusColor[t.status] ?? '#9ca3af') + '20', color: statusColor[t.status] ?? '#9ca3af' }}
                          >
                            {t.status.replace(/_/g, ' ')}
                          </span>
                          {t.is_delayed && (
                            <AlertTriangle size={12} className="text-yellow-500" />
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
