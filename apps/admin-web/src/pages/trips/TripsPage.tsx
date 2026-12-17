import { useEffect, useState } from 'react'
import { Plus, Search, Calendar, AlertCircle, Clock, ChevronRight, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Trip, Vehicle, Driver, Route } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { format, formatDistanceToNow } from 'date-fns'

type TripForm = {
  route_id: string; trip_type: string; shift_name: string
  scheduled_departure_at: string; scheduled_arrival_at: string
  origin_label: string; destination_label: string; notes: string
}
const blank: TripForm = {
  route_id: '', trip_type: 'one_way', shift_name: '',
  scheduled_departure_at: '', scheduled_arrival_at: '',
  origin_label: '', destination_label: '', notes: '',
}

const STATUS_COLORS: Record<string, string> = {
  draft: 'badge-inactive', scheduled: 'badge-info', assigned: 'badge-info',
  awaiting_departure: 'badge-warning', in_progress: 'badge-active',
  arrived: 'badge-active', completed: 'badge-active', cancelled: 'badge-inactive',
}

interface TripEvent {
  id: string; event_type: string; event_source: string
  occurred_at: string; notes: string | null
  previous_value: any; correction_reason: string | null
  actor: string | null
}

interface TripDetail extends Trip {
  routes: { name: string } | null
  trip_assignments: {
    vehicles: { registration: string; fleet_number: string | null } | null
    drivers: { name: string; phone: string | null } | null
  } | null
}

export default function TripsPage() {
  const { profile, hasPermission } = useAuth()
  const [trips, setTrips] = useState<(Trip & { routes?: { name: string } | null })[]>([])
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
  // Trip detail panel
  const [selectedTrip, setSelectedTrip] = useState<TripDetail | null>(null)
  const [tripEvents, setTripEvents] = useState<TripEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [showEventPanel, setShowEventPanel] = useState(false)
  const [recordingEvent, setRecordingEvent] = useState<'departure' | 'arrival' | null>(null)
  const [eventNotes, setEventNotes] = useState('')
  const canManage = hasPermission('trips', 'manage')

  useEffect(() => { if (profile) load() }, [profile, statusFilter])

  async function load() {
    setLoading(true)
    let q = supabase.from('trips')
      .select('*, routes(name)')
      .order('scheduled_departure_at', { ascending: false })
      .limit(100)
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

  async function openTripDetail(tripId: string) {
    setEventsLoading(true)
    setShowEventPanel(true)
    const [tripRes, eventsRes] = await Promise.all([
      supabase.from('trips')
        .select('*, routes(name), trip_assignments(vehicles(registration, fleet_number), drivers(name, phone))')
        .eq('id', tripId)
        .single(),
      supabase.from('trip_events')
        .select('id, event_type, event_source, occurred_at, notes, previous_value, correction_reason, actor')
        .eq('trip_id', tripId)
        .order('occurred_at', { ascending: true }),
    ])
    setSelectedTrip(tripRes.data as any)
    setTripEvents(eventsRes.data ?? [])
    setEventsLoading(false)
  }

  async function recordEvent(type: 'departure' | 'arrival') {
    if (!selectedTrip) return
    setSaving(true)
    const res = await supabase.functions.invoke('trip-events', {
      body: {
        trip_id: selectedTrip.id,
        event_type: type,
        event_source: 'admin_correction',
        occurred_at: new Date().toISOString(),
        notes: eventNotes || null,
      },
    })
    setSaving(false)
    setRecordingEvent(null)
    setEventNotes('')
    if (res.error || res.data?.error) {
      toast.error(res.data?.error ?? res.error?.message ?? 'Failed to record event')
    } else {
      toast.success(`${type === 'departure' ? 'Departure' : 'Arrival'} recorded`)
      openTripDetail(selectedTrip.id)
      load()
    }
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

    const checkRes = await supabase.functions.invoke('assignment-checks', {
      body: { vehicle_id: assignVehicle, driver_id: assignDriver, start_time: start, end_time: end, exclude_trip_id: trip.id },
    })
    if (checkRes.error || checkRes.data?.error) {
      toast.error(checkRes.data?.message ?? checkRes.data?.error ?? checkRes.error?.message ?? 'Assignment conflict')
      setSaving(false)
      return
    }
    const { error } = await supabase.from('trip_assignments').upsert({
      company_id: trip.company_id, trip_id: trip.id,
      vehicle_id: assignVehicle, driver_id: assignDriver,
      during: `[${start},${end}]`, status: 'active',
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

  const eventTypeIcon: Record<string, string> = {
    departure: '🚌', arrival: '🏁', stop_arrival: '📍',
    stop_departure: '➡️', admin_correction: '✏️', note: '📝',
  }

  return (
    <div className="flex gap-4 h-full">
      {/* Main trips table */}
      <div className={`flex flex-col ${showEventPanel ? 'flex-1 min-w-0' : 'w-full'}`}>
        <PageHeader
          title="Trips"
          subtitle={`${trips.length} trips`}
          actions={canManage
            ? <button className="btn-primary" onClick={() => { setForm(blank); setShowModal(true) }}><Plus size={16} /> Create Trip</button>
            : undefined}
        />
        <div className="card flex-1 flex flex-col">
          <div className="p-4 border-b border-gray-100 flex gap-3 flex-wrap">
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input className="input pl-9 w-48" placeholder="Search trips…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <select className="input w-44" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              {['draft','scheduled','assigned','awaiting_departure','in_progress','arrived','completed','cancelled'].map(s => (
                <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </div>

          {loading ? (
            <div className="flex justify-center py-16"><LoadingSpinner /></div>
          ) : filtered.length === 0 ? (
            <EmptyState icon={<Calendar size={48} />} title="No trips" description="Create your first trip to get started."
              action={canManage ? <button className="btn-primary" onClick={() => { setForm(blank); setShowModal(true) }}><Plus size={16} /> Create Trip</button> : undefined} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3 text-left">Route / Shift</th>
                    <th className="px-4 py-3 text-left">Sched. Departure</th>
                    <th className="px-4 py-3 text-left">Sched. Arrival</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-left">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.map((t: any) => (
                    <tr
                      key={t.id}
                      className={`hover:bg-gray-50 cursor-pointer ${selectedTrip?.id === t.id ? 'bg-blue-50' : ''}`}
                      onClick={() => openTripDetail(t.id)}
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">{t.routes?.name ?? t.origin_label ?? '—'}</p>
                        {t.shift_name && <p className="text-xs text-gray-400">{t.shift_name}</p>}
                      </td>
                      <td className="px-4 py-3 text-gray-600 text-xs">
                        {t.scheduled_departure_at ? format(new Date(t.scheduled_departure_at), 'dd MMM HH:mm') : '—'}
                      </td>
                      <td className="px-4 py-3 text-gray-600 text-xs">
                        {t.scheduled_arrival_at ? format(new Date(t.scheduled_arrival_at), 'dd MMM HH:mm') : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          <span className={STATUS_COLORS[t.status] ?? 'badge-inactive'}>{t.status.replace(/_/g, ' ')}</span>
                          {t.is_delayed && <AlertCircle size={13} className="text-yellow-500" />}
                        </div>
                      </td>
                      <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                        <div className="flex gap-1 flex-wrap">
                          {(t.status === 'scheduled' || t.status === 'draft') && canManage && (
                            <button className="btn-secondary py-1 px-2 text-xs" onClick={() => { setAssigningTrip(t); setAssignVehicle(''); setAssignDriver(''); setShowAssignModal(true) }}>Assign</button>
                          )}
                          {t.status === 'assigned' && canManage && (
                            <button className="btn-secondary py-1 px-2 text-xs" onClick={() => updateStatus(t.id, 'in_progress')}>Start</button>
                          )}
                          {t.status === 'in_progress' && canManage && (
                            <button className="btn-secondary py-1 px-2 text-xs" onClick={() => updateStatus(t.id, 'arrived')}>Arrived</button>
                          )}
                          {t.status === 'arrived' && canManage && (
                            <button className="btn-primary py-1 px-2 text-xs" onClick={() => updateStatus(t.id, 'completed')}>Complete</button>
                          )}
                          {!['completed','cancelled'].includes(t.status) && canManage && (
                            <button className="btn-secondary py-1 px-2 text-xs text-red-600" onClick={() => updateStatus(t.id, 'cancelled')}>Cancel</button>
                          )}
                          <button className="p-1 rounded text-gray-400 hover:text-brand-600" onClick={() => openTripDetail(t.id)} title="View events">
                            <ChevronRight size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Trip detail / events panel */}
      {showEventPanel && (
        <div className="w-96 shrink-0 flex flex-col card overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-gray-50">
            <h2 className="text-sm font-semibold text-gray-800">Trip Details & Events</h2>
            <button onClick={() => { setShowEventPanel(false); setSelectedTrip(null) }} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
          </div>

          {eventsLoading ? (
            <div className="flex justify-center py-10"><LoadingSpinner /></div>
          ) : selectedTrip ? (
            <div className="flex flex-col flex-1 overflow-y-auto">
              {/* Trip summary */}
              <div className="px-4 py-3 border-b border-gray-100 space-y-1">
                <p className="font-semibold text-gray-900">{(selectedTrip.routes as any)?.name ?? selectedTrip.origin_label ?? 'No route'}</p>
                <div className="flex gap-3 text-xs text-gray-500">
                  <span className={STATUS_COLORS[selectedTrip.status] ?? 'badge-inactive'}>{selectedTrip.status.replace(/_/g, ' ')}</span>
                  {selectedTrip.is_delayed && <span className="badge-warning">Delayed</span>}
                </div>

                {/* Assignment info */}
                {(selectedTrip.trip_assignments as any) && (
                  <div className="mt-2 p-2 bg-gray-50 rounded-lg text-xs space-y-1">
                    <p className="text-gray-500 font-medium">Assignment</p>
                    <p className="text-gray-700">🚌 {(selectedTrip.trip_assignments as any).vehicles?.registration ?? '—'}</p>
                    <p className="text-gray-700">👤 {(selectedTrip.trip_assignments as any).drivers?.name ?? '—'}
                      {(selectedTrip.trip_assignments as any).drivers?.phone && (
                        <span className="text-gray-400 ml-1">· {(selectedTrip.trip_assignments as any).drivers.phone}</span>
                      )}
                    </p>
                  </div>
                )}

                {/* Scheduled vs actual side by side */}
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2 bg-blue-50 rounded-lg">
                    <p className="text-blue-500 font-medium mb-1">Scheduled</p>
                    <p className="text-gray-700">Dep: {selectedTrip.scheduled_departure_at ? format(new Date(selectedTrip.scheduled_departure_at), 'dd MMM HH:mm') : '—'}</p>
                    <p className="text-gray-700">Arr: {selectedTrip.scheduled_arrival_at ? format(new Date(selectedTrip.scheduled_arrival_at), 'dd MMM HH:mm') : '—'}</p>
                  </div>
                  <div className="p-2 bg-green-50 rounded-lg">
                    <p className="text-green-600 font-medium mb-1">Actual</p>
                    {(() => {
                      const dep = tripEvents.find(e => e.event_type === 'departure')
                      const arr = tripEvents.find(e => e.event_type === 'arrival')
                      return (
                        <>
                          <p className="text-gray-700">Dep: {dep ? format(new Date(dep.occurred_at), 'dd MMM HH:mm') : '—'}</p>
                          <p className="text-gray-700">Arr: {arr ? format(new Date(arr.occurred_at), 'dd MMM HH:mm') : '—'}</p>
                        </>
                      )
                    })()}
                  </div>
                </div>

                {/* Record event buttons */}
                {canManage && !['completed', 'cancelled'].includes(selectedTrip.status) && (
                  <div className="mt-3 flex gap-2">
                    {!tripEvents.find(e => e.event_type === 'departure') && (
                      <button className="btn-secondary py-1.5 px-3 text-xs flex-1" onClick={() => setRecordingEvent('departure')}>
                        🚌 Record Departure
                      </button>
                    )}
                    {tripEvents.find(e => e.event_type === 'departure') && !tripEvents.find(e => e.event_type === 'arrival') && (
                      <button className="btn-primary py-1.5 px-3 text-xs flex-1" onClick={() => setRecordingEvent('arrival')}>
                        🏁 Record Arrival
                      </button>
                    )}
                  </div>
                )}

                {/* Inline event recording form */}
                {recordingEvent && (
                  <div className="mt-2 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
                    <p className="text-xs font-semibold text-yellow-800 mb-2">
                      Recording {recordingEvent} at {format(new Date(), 'HH:mm')}
                    </p>
                    <textarea
                      className="input text-xs" rows={2}
                      placeholder="Optional note…"
                      value={eventNotes}
                      onChange={e => setEventNotes(e.target.value)}
                    />
                    <div className="flex gap-2 mt-2">
                      <button className="btn-secondary py-1 px-3 text-xs" onClick={() => setRecordingEvent(null)}>Cancel</button>
                      <button className="btn-primary py-1 px-3 text-xs" disabled={saving} onClick={() => recordEvent(recordingEvent)}>
                        {saving ? <LoadingSpinner size="sm" /> : null} Confirm
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Event timeline */}
              <div className="px-4 py-3">
                <p className="text-xs font-semibold text-gray-500 uppercase mb-3">Event Timeline</p>
                {tripEvents.length === 0 ? (
                  <p className="text-xs text-gray-400">No events recorded yet.</p>
                ) : (
                  <div className="space-y-3">
                    {tripEvents.map(e => (
                      <div key={e.id} className="flex gap-3">
                        <div className="text-base mt-0.5">{eventTypeIcon[e.event_type] ?? '•'}</div>
                        <div className="flex-1">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-gray-800 capitalize">{e.event_type.replace(/_/g, ' ')}</p>
                            <span className="text-xs text-gray-400">{format(new Date(e.occurred_at), 'dd MMM HH:mm')}</span>
                          </div>
                          <p className="text-xs text-gray-500 capitalize">via {e.event_source.replace(/_/g, ' ')}</p>
                          {e.notes && <p className="text-xs text-gray-600 mt-1 italic">"{e.notes}"</p>}
                          {e.correction_reason && <p className="text-xs text-orange-600 mt-1">Reason: {e.correction_reason}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-center py-16 text-gray-400 text-sm">
              Click a trip row to view details
            </div>
          )}
        </div>
      )}

      {/* Create trip modal */}
      <Modal open={showModal} onClose={() => setShowModal(false)} title="Create Trip" size="lg">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Route</label>
              <select className="input" value={form.route_id} onChange={e => setForm(f => ({ ...f, route_id: e.target.value }))}>
                <option value="">— No route —</option>
                {routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Trip Type</label>
              <select className="input" value={form.trip_type} onChange={e => setForm(f => ({ ...f, trip_type: e.target.value }))}>
                <option value="one_way">One Way</option>
                <option value="return">Return</option>
                <option value="ad_hoc">Ad Hoc</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label">Shift Name</label>
            <input className="input" value={form.shift_name} onChange={e => setForm(f => ({ ...f, shift_name: e.target.value }))} placeholder="Morning, Evening…" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Scheduled Departure</label>
              <input type="datetime-local" className="input" value={form.scheduled_departure_at} onChange={e => setForm(f => ({ ...f, scheduled_departure_at: e.target.value }))} />
            </div>
            <div>
              <label className="label">Scheduled Arrival</label>
              <input type="datetime-local" className="input" value={form.scheduled_arrival_at} onChange={e => setForm(f => ({ ...f, scheduled_arrival_at: e.target.value }))} />
            </div>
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

      {/* Assign modal */}
      <Modal open={showAssignModal} onClose={() => setShowAssignModal(false)} title="Assign Vehicle & Driver">
        <div className="space-y-4">
          <div>
            <label className="label">Vehicle *</label>
            <select className="input" value={assignVehicle} onChange={e => setAssignVehicle(e.target.value)}>
              <option value="">— Select vehicle —</option>
              {vehicles.map(v => <option key={v.id} value={v.id}>{(v as any).registration}{(v as any).fleet_number ? ` (${(v as any).fleet_number})` : ''}{(v as any).capacity ? ` · ${(v as any).capacity} seats` : ''}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Driver *</label>
            <select className="input" value={assignDriver} onChange={e => setAssignDriver(e.target.value)}>
              <option value="">— Select driver —</option>
              {drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowAssignModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={assignVehicleDriver} disabled={saving || !assignVehicle || !assignDriver}>
              {saving ? <LoadingSpinner size="sm" /> : null} Assign
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
