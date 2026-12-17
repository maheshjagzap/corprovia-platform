import { useEffect, useState } from 'react'
import { Plus, Search, Route as RouteIcon, ChevronDown, ChevronUp, Edit2, MapPin, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Route, Stop } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'

type RouteWithStops = Route & { stops?: Stop[] }

export default function RoutesPage() {
  const { profile, hasPermission } = useAuth()
  const [routes, setRoutes] = useState<RouteWithStops[]>([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [showRouteModal, setShowRouteModal] = useState(false)
  const [showStopModal, setShowStopModal] = useState(false)
  const [editingRoute, setEditingRoute] = useState<Route | null>(null)
  const [editingStop, setEditingStop] = useState<Stop | null>(null)
  const [activeRouteId, setActiveRouteId] = useState<string | null>(null)
  const [routeForm, setRouteForm] = useState({ name: '', code: '', direction: 'inbound', notes: '' })
  const [stopForm, setStopForm] = useState({ name: '', sequence_order: '', latitude: '', longitude: '', address: '' })
  const [saving, setSaving] = useState(false)
  const canManage = hasPermission('routes_stops', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const { data: routeData, error } = await supabase.from('routes').select('*').order('name')
    if (error) { toast.error(error.message); setLoading(false); return }
    const routesWithStops: RouteWithStops[] = await Promise.all((routeData ?? []).map(async r => {
      const { data: stops } = await supabase.from('stops').select('*').eq('route_id', r.id).order('sequence_order')
      return { ...r, stops: stops ?? [] }
    }))
    setRoutes(routesWithStops)
    setLoading(false)
  }

  async function saveRoute() {
    if (!profile) return
    setSaving(true)
    const payload = { company_id: profile.company.id, name: routeForm.name.trim(), code: routeForm.code.trim() || null, direction: routeForm.direction as any, notes: routeForm.notes.trim() || null }
    const { error } = editingRoute
      ? await supabase.from('routes').update(payload).eq('id', editingRoute.id)
      : await supabase.from('routes').insert(payload)
    if (error) toast.error(error.message)
    else { toast.success(editingRoute ? 'Route updated' : 'Route created'); setShowRouteModal(false); load() }
    setSaving(false)
  }

  async function saveStop() {
    if (!activeRouteId || !profile) return
    setSaving(true)
    const route = routes.find(r => r.id === activeRouteId)!
    const payload = {
      company_id: profile.company.id, route_id: activeRouteId,
      name: stopForm.name.trim(), sequence_order: parseInt(stopForm.sequence_order),
      latitude: stopForm.latitude ? parseFloat(stopForm.latitude) : null,
      longitude: stopForm.longitude ? parseFloat(stopForm.longitude) : null,
      address: stopForm.address.trim() || null,
    }
    const { error } = editingStop
      ? await supabase.from('stops').update(payload).eq('id', editingStop.id)
      : await supabase.from('stops').insert(payload)
    if (error) toast.error(error.message)
    else { toast.success(editingStop ? 'Stop updated' : 'Stop added'); setShowStopModal(false); load() }
    setSaving(false)
  }

  async function deleteStop(id: string) {
    if (!confirm('Delete this stop?')) return
    const { error } = await supabase.from('stops').delete().eq('id', id)
    if (error) toast.error(error.message)
    else { toast.success('Stop deleted'); load() }
  }

  const filtered = routes.filter(r => r.name.toLowerCase().includes(search.toLowerCase()) || (r.code ?? '').toLowerCase().includes(search.toLowerCase()))

  return (
    <div>
      <PageHeader title="Routes & Stops" subtitle={`${routes.length} routes`} actions={canManage ? <button className="btn-primary" onClick={() => { setEditingRoute(null); setRouteForm({ name: '', code: '', direction: 'inbound', notes: '' }); setShowRouteModal(true) }}><Plus size={16} /> Add Route</button> : undefined} />
      <div className="card">
        <div className="p-4 border-b border-gray-100">
          <div className="relative max-w-xs">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className="input pl-9" placeholder="Search routes…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>
        {loading ? <div className="flex justify-center py-16"><LoadingSpinner /></div>
          : filtered.length === 0 ? <EmptyState icon={<RouteIcon size={48} />} title="No routes" description="Create routes with ordered stops." />
          : (
            <div className="divide-y divide-gray-100">
              {filtered.map(route => (
                <div key={route.id}>
                  <div className="flex items-center justify-between px-4 py-3 hover:bg-gray-50">
                    <button className="flex items-center gap-3 flex-1 text-left" onClick={() => setExpanded(expanded === route.id ? null : route.id)}>
                      {expanded === route.id ? <ChevronUp size={16} className="text-gray-400" /> : <ChevronDown size={16} className="text-gray-400" />}
                      <RouteIcon size={16} className="text-gray-400" />
                      <div>
                        <span className="font-medium text-gray-900">{route.name}</span>
                        {route.code && <span className="ml-2 text-xs text-gray-400">[{route.code}]</span>}
                        <span className="ml-2 text-xs text-gray-400 capitalize">{route.direction}</span>
                      </div>
                      <span className="ml-3 text-xs text-gray-400">{route.stops?.length ?? 0} stops</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <span className={route.status === 'active' ? 'badge-active' : 'badge-inactive'}>{route.status}</span>
                      {canManage && (
                        <>
                          <button className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100" onClick={() => { setEditingRoute(route); setRouteForm({ name: route.name, code: route.code ?? '', direction: route.direction ?? 'inbound', notes: route.notes ?? '' }); setShowRouteModal(true) }}><Edit2 size={15} /></button>
                          <button className="btn-secondary py-1 px-2 text-xs" onClick={() => { setActiveRouteId(route.id); setEditingStop(null); setStopForm({ name: '', sequence_order: String((route.stops?.length ?? 0) + 1), latitude: '', longitude: '', address: '' }); setShowStopModal(true) }}><Plus size={12} /> Stop</button>
                        </>
                      )}
                    </div>
                  </div>
                  {expanded === route.id && (
                    <div className="bg-gray-50 px-4 pb-3">
                      {!route.stops?.length ? <p className="text-sm text-gray-400 py-2 pl-7">No stops yet.</p> : (
                        <div className="space-y-1 pl-7 pt-1">
                          {route.stops.map(stop => (
                            <div key={stop.id} className="flex items-center gap-2 py-1">
                              <span className="w-6 h-6 rounded-full bg-brand-100 text-brand-700 text-xs font-bold flex items-center justify-center shrink-0">{stop.sequence_order}</span>
                              <MapPin size={13} className="text-gray-400 shrink-0" />
                              <span className="text-sm text-gray-700 flex-1">{stop.name}</span>
                              {stop.address && <span className="text-xs text-gray-400 truncate max-w-xs">{stop.address}</span>}
                              {canManage && (
                                <div className="flex gap-1">
                                  <button onClick={() => { setActiveRouteId(route.id); setEditingStop(stop); setStopForm({ name: stop.name, sequence_order: String(stop.sequence_order), latitude: stop.latitude?.toString() ?? '', longitude: stop.longitude?.toString() ?? '', address: stop.address ?? '' }); setShowStopModal(true) }} className="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-200"><Edit2 size={13} /></button>
                                  <button onClick={() => deleteStop(stop.id)} className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50"><Trash2 size={13} /></button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
      </div>

      <Modal open={showRouteModal} onClose={() => setShowRouteModal(false)} title={editingRoute ? 'Edit Route' : 'Create Route'}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Route Name *</label><input className="input" value={routeForm.name} onChange={e => setRouteForm(f => ({ ...f, name: e.target.value }))} /></div>
            <div><label className="label">Code</label><input className="input" value={routeForm.code} onChange={e => setRouteForm(f => ({ ...f, code: e.target.value }))} /></div>
          </div>
          <div><label className="label">Direction</label>
            <select className="input" value={routeForm.direction} onChange={e => setRouteForm(f => ({ ...f, direction: e.target.value }))}>
              <option value="inbound">Inbound</option><option value="outbound">Outbound</option>
              <option value="circular">Circular</option><option value="ad_hoc">Ad Hoc</option>
            </select>
          </div>
          <div><label className="label">Notes</label><textarea className="input" rows={2} value={routeForm.notes} onChange={e => setRouteForm(f => ({ ...f, notes: e.target.value }))} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowRouteModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={saveRoute} disabled={saving || !routeForm.name.trim()}>{saving ? <LoadingSpinner size="sm" /> : null}{editingRoute ? 'Save' : 'Create'}</button>
          </div>
        </div>
      </Modal>

      <Modal open={showStopModal} onClose={() => setShowStopModal(false)} title={editingStop ? 'Edit Stop' : 'Add Stop'}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Stop Name *</label><input className="input" value={stopForm.name} onChange={e => setStopForm(f => ({ ...f, name: e.target.value }))} /></div>
            <div><label className="label">Sequence *</label><input type="number" className="input" value={stopForm.sequence_order} onChange={e => setStopForm(f => ({ ...f, sequence_order: e.target.value }))} min={1} /></div>
          </div>
          <div><label className="label">Address</label><input className="input" value={stopForm.address} onChange={e => setStopForm(f => ({ ...f, address: e.target.value }))} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Latitude</label><input type="number" step="any" className="input" value={stopForm.latitude} onChange={e => setStopForm(f => ({ ...f, latitude: e.target.value }))} /></div>
            <div><label className="label">Longitude</label><input type="number" step="any" className="input" value={stopForm.longitude} onChange={e => setStopForm(f => ({ ...f, longitude: e.target.value }))} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowStopModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={saveStop} disabled={saving || !stopForm.name.trim() || !stopForm.sequence_order}>{saving ? <LoadingSpinner size="sm" /> : null}{editingStop ? 'Save' : 'Add Stop'}</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
