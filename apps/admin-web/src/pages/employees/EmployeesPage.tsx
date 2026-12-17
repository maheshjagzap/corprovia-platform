import { useEffect, useState } from 'react'
import { Plus, Search, Users, Edit2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Employee, Route, Stop } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'

type EmpForm = { employee_ref: string; name: string; email: string; phone: string; default_route_id: string; default_stop_id: string; shared_ride_preference: string; pickup_instructions: string }
const blank: EmpForm = { employee_ref: '', name: '', email: '', phone: '', default_route_id: '', default_stop_id: '', shared_ride_preference: 'any', pickup_instructions: '' }

export default function EmployeesPage() {
  const { profile, hasPermission } = useAuth()
  const [employees, setEmployees] = useState<Employee[]>([])
  const [routes, setRoutes] = useState<Route[]>([])
  const [stops, setStops] = useState<Stop[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<Employee | null>(null)
  const [form, setForm] = useState<EmpForm>(blank)
  const [saving, setSaving] = useState(false)
  const canManage = hasPermission('employees', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const [{ data: empData }, { data: routeData }] = await Promise.all([
      supabase.from('employees').select('*').order('name'),
      supabase.from('routes').select('id, name').eq('status', 'active').order('name'),
    ])
    setEmployees(empData ?? [])
    setRoutes((routeData ?? []) as any)
    setLoading(false)
  }

  async function loadStopsForRoute(routeId: string) {
    if (!routeId) { setStops([]); return }
    const { data } = await supabase.from('stops').select('id, name, sequence_order').eq('route_id', routeId).order('sequence_order')
    setStops((data ?? []) as any)
  }

  async function save() {
    if (!profile) return
    setSaving(true)
    const payload = {
      company_id: profile.company.id,
      name: form.name.trim(),
      employee_ref: form.employee_ref.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      default_route_id: form.default_route_id || null,
      default_stop_id: form.default_stop_id || null,
      shared_ride_preference: form.shared_ride_preference as any,
      pickup_instructions: form.pickup_instructions.trim() || null,
    }
    const { error } = editing
      ? await supabase.from('employees').update(payload).eq('id', editing.id)
      : await supabase.from('employees').insert(payload)
    if (error) toast.error(error.message)
    else { toast.success(editing ? 'Employee updated' : 'Employee added'); setShowModal(false); load() }
    setSaving(false)
  }

  async function toggleStatus(e: Employee) {
    const ns = e.status === 'active' ? 'inactive' : 'active'
    const { error } = await supabase.from('employees').update({ status: ns }).eq('id', e.id)
    if (error) toast.error(error.message)
    else { toast.success(`Employee ${ns}`); load() }
  }

  const filtered = employees.filter(e => e.name.toLowerCase().includes(search.toLowerCase()) || (e.employee_ref ?? '').toLowerCase().includes(search.toLowerCase()) || (e.email ?? '').toLowerCase().includes(search.toLowerCase()))

  return (
    <div>
      <PageHeader title="Employees" subtitle={`${employees.length} employees`} actions={canManage ? <button className="btn-primary" onClick={() => { setEditing(null); setForm(blank); setStops([]); setShowModal(true) }}><Plus size={16} /> Add Employee</button> : undefined} />
      <div className="card">
        <div className="p-4 border-b border-gray-100">
          <div className="relative max-w-xs"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input className="input pl-9" placeholder="Search employees…" value={search} onChange={e => setSearch(e.target.value)} /></div>
        </div>
        {loading ? <div className="flex justify-center py-16"><LoadingSpinner /></div>
          : filtered.length === 0 ? <EmptyState icon={<Users size={48} />} title="No employees" description="Add employees to assign them to routes and trips." action={canManage ? <button className="btn-primary" onClick={() => { setEditing(null); setForm(blank); setShowModal(true) }}><Plus size={16} /> Add</button> : undefined} />
          : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left">Ref</th><th className="px-4 py-3 text-left">Name</th><th className="px-4 py-3 text-left">Email</th><th className="px-4 py-3 text-left">Phone</th><th className="px-4 py-3 text-left">Ride Pref</th><th className="px-4 py-3 text-left">Status</th>{canManage && <th className="px-4 py-3 text-left">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map(e => (
                  <tr key={e.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{e.employee_ref ?? '—'}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{e.name}</td>
                    <td className="px-4 py-3 text-gray-600">{e.email ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{e.phone ?? '—'}</td>
                    <td className="px-4 py-3 text-xs capitalize text-gray-500">{e.shared_ride_preference.replace('_', ' ')}</td>
                    <td className="px-4 py-3"><span className={e.status === 'active' ? 'badge-active' : 'badge-inactive'}>{e.status}</span></td>
                    {canManage && (
                      <td className="px-4 py-3">
                        <div className="flex gap-2">
                          <button onClick={() => { setEditing(e); setForm({ employee_ref: e.employee_ref ?? '', name: e.name, email: e.email ?? '', phone: e.phone ?? '', default_route_id: e.default_route_id ?? '', default_stop_id: e.default_stop_id ?? '', shared_ride_preference: e.shared_ride_preference, pickup_instructions: e.pickup_instructions ?? '' }); if (e.default_route_id) loadStopsForRoute(e.default_route_id); setShowModal(true) }} className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100"><Edit2 size={15} /></button>
                          <button onClick={() => toggleStatus(e)} className="btn-secondary py-1 px-2 text-xs">{e.status === 'active' ? 'Deactivate' : 'Activate'}</button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Edit Employee' : 'Add Employee'} size="lg">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Employee Ref</label><input className="input" value={form.employee_ref} onChange={e => setForm(f => ({ ...f, employee_ref: e.target.value }))} /></div>
            <div><label className="label">Full Name *</label><input className="input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Email</label><input type="email" className="input" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></div>
            <div><label className="label">Phone</label><input className="input" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Default Route</label>
              <select className="input" value={form.default_route_id} onChange={e => { setForm(f => ({ ...f, default_route_id: e.target.value, default_stop_id: '' })); loadStopsForRoute(e.target.value) }}>
                <option value="">— None —</option>
                {routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div><label className="label">Default Stop</label>
              <select className="input" value={form.default_stop_id} onChange={e => setForm(f => ({ ...f, default_stop_id: e.target.value }))} disabled={!stops.length}>
                <option value="">— None —</option>
                {stops.map(s => <option key={s.id} value={s.id}>{s.sequence_order}. {s.name}</option>)}
              </select>
            </div>
          </div>
          <div><label className="label">Shared Ride Preference</label>
            <select className="input" value={form.shared_ride_preference} onChange={e => setForm(f => ({ ...f, shared_ride_preference: e.target.value }))}>
              <option value="any">Any</option><option value="prefer_shared">Prefer Shared</option>
              <option value="prefer_private">Prefer Private</option><option value="private_only">Private Only</option>
            </select>
          </div>
          <div><label className="label">Pickup Instructions</label><textarea className="input" rows={2} value={form.pickup_instructions} onChange={e => setForm(f => ({ ...f, pickup_instructions: e.target.value }))} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={saving || !form.name.trim()}>{saving ? <LoadingSpinner size="sm" /> : null}{editing ? 'Save' : 'Add Employee'}</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
