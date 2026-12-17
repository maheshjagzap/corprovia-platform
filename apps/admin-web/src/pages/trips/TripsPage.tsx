import { useEffect, useState } from 'react'
import { Plus, Search, Calendar, Edit2, AlertCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Trip, Vehicle, Driver, Route } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { format } from 'date-fns'

type TripForm = { route_id: string; trip_type: string; shift_name: string; scheduled_departure_at: string; scheduled_arrival_at: string; origin_label: string; destination_label: string; notes: string }
const blank: TripForm = { route_id: '', trip_type: 'one_way', shift_name: '', scheduled_departure_at: '', scheduled_arrival_at: '', origin_label: '', destination_label: '', notes: '' }

const STATUS_COLORS: Record<string, string> = {
  draft: 'badge-inactive', scheduled: 'badge-info', assigned: 'badge-info',
  awaiting_departure: 'badge-warning', in_progress: 'badge-active',
  arrived: 'badge-active', completed: 'badge-active', cancelled: 'badge-inactive',
}

export default function TripsPage() {
  const { profile, hasPermission } = useAuth()
  const [trips, setTrips] = useState<(Trip & { routes?: Pick<Route, 'name'> | null })[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [routes, setRoutes] = useState<Route[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [form, setForm] = useState<TripForm>(blank)
  const [saving, setSaving] = useState(false)
  const [showAssignModal, setShowAssignModal] = useState(false)
  const [assigningTrip, setAssigningTrip] = useState<Trip | null>(null)
  const [assignVehicle, setAssignVehicle] = useState('')
  const [assignDriver, setAssignDriver] = useState('')
  const canManage = hasPermission('trips', 'manage')

  useEffect(() => { if (profile) load() }, [profile, statusFilter])

  async function load() {
    setLoading(true)
    let q = supabase.from('trips').select('*, routes(name)').order('scheduled_departure_at', { ascending: false }).limit(100)
    if (statusFilter) q = q.eq('status', statusFilter)
    const [tripsRes, vehiclesRes, driversRes, routesRes] = await Promise.all([
      q,
      supabase.from('vehicles').select('id, registration, fleet_number, capacity').eq('status', 'active'),
      supabase.from('drivers').select('id, name').eq('status', 'active'),
      supabase.from('routes').select('id, name').eq('status', 'active').order('name'),
    ])
    setTrips((tripsRes.data ?? []) as any)
    setVehicles((vehiclesRes.data ?? []) as any)
    setDrivers((driversRes.data ?? []) as any)
    setRoutes((routesRes.data ?? []) as any)
    setLoading(false)
  }

  async function createTrip() {
    if (!profile) return
    setSaving(true)
    const { error } = await supabase.from('trips').insert({
      company_id: profile.company.id,
      route_id: form.route_id || null,
      trip_type: form.trip_type as any,
      shift_name: form.shift_name || null,
      scheduled_departure_at: form.scheduled_departure_at || null,
      scheduled_arrival_at: form.scheduled_arrival_at || null,
      origin_label: form.origin_label || null,
      destination_label: form.destination_label || null,
      notes: form.notes || null,
      status: 'scheduled',
    })
    if (error) toast.error(error.message)
    else { toast.success('Trip created'); setShowModal(false); load() }
    setSaving(false)
  }

  async function assignVehicleDriver() {
    if (!assigningTrip || !assignVehicle || !assignDriver || !profile) return
    setSaving(true)

    const trip = assigningTrip
    const start = trip.scheduled_departure_at ?? new Date().toISOString()
    const end = trip.scheduled_arrival_at ?? new Date(new Date(start).getTime() + 3600000).toISOString()

    // Pre-check conflicts via Edge Function before hitting DB constraint
    const checkRes = await supabase.functions.invoke('assignment-checks', {
      body: {
        vehicle_id: assignVehicle,
        driver_id: assignDriver,
        start_time: start,
        end_time: end,
        exclude_trip_id: trip.id,
      },
    })
    if (checkRes.error || checkRes.data?.error) {
      toast.error(checkRes.data?.message ?? checkRes.data?.error ?? checkRes.error?.message ?? 'Assignment conflict')
      setSaving(false)
      return
    }

    const during = `[${start},${end}]`
    const { error } = await supabase.from('trip_assignments').upsert({
      company_id: trip.company_id, trip_id: trip.id,
      vehicle_id: assignVehicle, driver_id: assignDriver,
      during, status: 'active',
    }, { onConflict: 'trip_id' })
    if (error) toast.error(error.message)
    else {
      await supabase.from('trips').update({ status: 'assigned' }).eq('id', trip.id)
      toast.success('Trip assigned')
      setShowAssignModal(false)
      load()
    }
    setSaving(false)
  }

  async function updateStatus(tripId: string, status: string) {
    const { error } = await supabase.from('trips').update({ status } as any).eq('id', tripId)
    if (error) toast.error(error.message)
    else { toast.success(`Status → ${status}`); load() }
  }

  const filtered = trips.filter(t => {
    const q = search.toLowerCase()
    return !q || (t.routes as any)?.name?.toLowerCase().includes(q) || (t.shift_name ?? '').toLowerCase().includes(q)
  })

  return (
    <div>
      <PageHeader title="Trips" subtitle={`${trips.length} trips`} actions={canManage ? <button className="btn-primary" onClick={() => { setForm(blank); setShowModal(true) }}><Plus size={16} /> Create Trip</button> : undefined} />
      <div className="card">
        <div className="p-4 border-b border-gray-100 flex gap-3 flex-wrap">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className="input pl-9 w-48" placeholder="Search trips…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <select className="input w-44" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {['draft','scheduled','assigned','awaiting_departure','in_progress','arrived','completed','cancelled'].map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </select>
        </div>
        {loading ? <div className="flex justify-center py-16"><LoadingSpinner /></div>
          : filtered.length === 0 ? <EmptyState icon={<Calendar size={48} />} title="No trips" description="Create your first trip to get started." action={canManage ? <button className="btn-primary" onClick={() => { setForm(blank); setShowModal(true) }}><Plus size={16} /> Create Trip</button> : undefined} />
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[700px]">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3 text-left">Route</th><th className="px-4 py-3 text-left">Type / Shift</th>
                    <th className="px-4 py-3 text-left">Dep. (Scheduled)</th><th className="px-4 py-3 text-left">Status</th>
                    {canManage && <th className="px-4 py-3 text-left">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.map((t: any) => (
                    <tr key={t.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 font-medium text-gray-900">{t.routes?.name ?? t.origin_label ?? '—'}</td>
                      <td className="px-4 py-3 text-gray-600 capitalize">{t.trip_type.replace('_', ' ')}{t.shift_name ? ` · ${t.shift_name}` : ''}</td>
                      <td className="px-4 py-3 text-gray-600">{t.scheduled_departure_at ? format(new Date(t.scheduled_departure_at), 'dd MMM HH:mm') : '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          <span className={STATUS_COLORS[t.status] ?? 'badge-inactive'}>{t.status.replace('_', ' ')}</span>
                          {t.is_delayed && <AlertCircle size={14} className="text-yellow-500" />}
                        </div>
                      </td>
                      {canManage && (
                        <td className="px-4 py-3">
                          <div className="flex gap-1 flex-wrap">
                            {(t.status === 'scheduled' || t.status === 'draft') && (
                              <button className="btn-secondary py-1 px-2 text-xs" onClick={() => { setAssigningTrip(t); setAssignVehicle(''); setAssignDriver(''); setShowAssignModal(true) }}>Assign</button>
                            )}
                            {t.status === 'assigned' && <button className="btn-secondary py-1 px-2 text-xs" onClick={() => updateStatus(t.id, 'in_progress')}>Start</button>}
                            {t.status === 'in_progress' && <button className="btn-secondary py-1 px-2 text-xs" onClick={() => updateStatus(t.id, 'arrived')}>Arrived</button>}
                            {t.status === 'arrived' && <button className="btn-primary py-1 px-2 text-xs" onClick={() => updateStatus(t.id, 'completed')}>Complete</button>}
                            {!['completed','cancelled'].includes(t.status) && <button className="btn-secondary py-1 px-2 text-xs text-red-600" onClick={() => updateStatus(t.id, 'cancelled')}>Cancel</button>}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>

      <Modal open={showModal} onClose={() => setShowModal(false)} title="Create Trip" size="lg">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Route</label>
              <select className="input" value={form.route_id} onChange={e => setForm(f => ({ ...f, route_id: e.target.value }))}>
                <option value="">— No route —</option>
                {routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div><label className="label">Trip Type</label>
              <select className="input" value={form.trip_type} onChange={e => setForm(f => ({ ...f, trip_type: e.target.value }))}>
                <option value="one_way">One Way</option><option value="return">Return</option><option value="ad_hoc">Ad Hoc</option>
              </select>
            </div>
          </div>
          <div><label className="label">Shift Name</label><input className="input" value={form.shift_name} onChange={e => setForm(f => ({ ...f, shift_name: e.target.value }))} placeholder="Morning, Evening, etc." /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Scheduled Departure</label><input type="datetime-local" className="input" value={form.scheduled_departure_at} onChange={e => setForm(f => ({ ...f, scheduled_departure_at: e.target.value }))} /></div>
            <div><label className="label">Scheduled Arrival</label><input type="datetime-local" className="input" value={form.scheduled_arrival_at} onChange={e => setForm(f => ({ ...f, scheduled_arrival_at: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Origin</label><input className="input" value={form.origin_label} onChange={e => setForm(f => ({ ...f, origin_label: e.target.value }))} /></div>
            <div><label className="label">Destination</label><input className="input" value={form.destination_label} onChange={e => setForm(f => ({ ...f, destination_label: e.target.value }))} /></div>
          </div>
          <div><label className="label">Notes</label><textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={createTrip} disabled={saving}>{saving ? <LoadingSpinner size="sm" /> : null} Create Trip</button>
          </div>
        </div>
      </Modal>

      <Modal open={showAssignModal} onClose={() => setShowAssignModal(false)} title="Assign Vehicle & Driver">
        <div className="space-y-4">
          <div><label className="label">Vehicle *</label>
            <select className="input" value={assignVehicle} onChange={e => setAssignVehicle(e.target.value)}>
              <option value="">— Select vehicle —</option>
              {vehicles.map(v => <option key={v.id} value={v.id}>{v.registration}{v.fleet_number ? ` (${v.fleet_number})` : ''}{v.capacity ? ` · ${v.capacity} seats` : ''}</option>)}
            </select>
          </div>
          <div><label className="label">Driver *</label>
            <select className="input" value={assignDriver} onChange={e => setAssignDriver(e.target.value)}>
              <option value="">— Select driver —</option>
              {drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowAssignModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={assignVehicleDriver} disabled={saving || !assignVehicle || !assignDriver}>{saving ? <LoadingSpinner size="sm" /> : null} Assign</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
