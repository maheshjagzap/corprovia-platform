import { useEffect, useState } from 'react'
import { Plus, Search, Truck, Edit2, ToggleLeft, ToggleRight } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Vehicle, InsertVehicle } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'

type VehicleForm = {
  registration: string; fleet_number: string; vehicle_type: 'bus' | 'cab'
  make: string; model: string; colour: string; capacity: string; notes: string
}

const blank: VehicleForm = { registration: '', fleet_number: '', vehicle_type: 'bus', make: '', model: '', colour: '', capacity: '', notes: '' }

export default function VehiclesPage() {
  const { profile, hasPermission } = useAuth()
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<Vehicle | null>(null)
  const [form, setForm] = useState<VehicleForm>(blank)
  const [saving, setSaving] = useState(false)

  const canManage = hasPermission('vehicles', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const { data, error } = await supabase.from('vehicles').select('*').order('registration')
    if (error) toast.error(error.message)
    else setVehicles(data ?? [])
    setLoading(false)
  }

  function openCreate() { setEditing(null); setForm(blank); setShowModal(true) }
  function openEdit(v: Vehicle) {
    setEditing(v)
    setForm({ registration: v.registration, fleet_number: v.fleet_number ?? '', vehicle_type: v.vehicle_type as any, make: v.make ?? '', model: v.model ?? '', colour: v.colour ?? '', capacity: v.capacity?.toString() ?? '', notes: v.notes ?? '' })
    setShowModal(true)
  }

  async function save() {
    if (!profile) return
    setSaving(true)
    const payload: InsertVehicle = {
      company_id: profile.company.id,
      registration: form.registration.trim().toUpperCase(),
      fleet_number: form.fleet_number.trim() || null,
      vehicle_type: form.vehicle_type,
      make: form.make.trim() || null,
      model: form.model.trim() || null,
      colour: form.colour.trim() || null,
      capacity: form.capacity ? parseInt(form.capacity) : null,
      notes: form.notes.trim() || null,
    }
    let error
    if (editing) {
      ;({ error } = await supabase.from('vehicles').update(payload).eq('id', editing.id))
    } else {
      ;({ error } = await supabase.from('vehicles').insert(payload))
    }
    if (error) toast.error(error.message)
    else { toast.success(editing ? 'Vehicle updated' : 'Vehicle created'); setShowModal(false); load() }
    setSaving(false)
  }

  async function toggleStatus(v: Vehicle) {
    const newStatus = v.status === 'active' ? 'inactive' : 'active'
    const { error } = await supabase.from('vehicles').update({ status: newStatus }).eq('id', v.id)
    if (error) toast.error(error.message)
    else { toast.success(`Vehicle ${newStatus}`); load() }
  }

  const filtered = vehicles.filter(v =>
    v.registration.toLowerCase().includes(search.toLowerCase()) ||
    (v.fleet_number ?? '').toLowerCase().includes(search.toLowerCase())
  )

  return (
    <div>
      <PageHeader
        title="Vehicles"
        subtitle={`${vehicles.length} vehicles`}
        actions={canManage ? <button className="btn-primary" onClick={openCreate}><Plus size={16} /> Add Vehicle</button> : undefined}
      />

      <div className="card">
        <div className="p-4 border-b border-gray-100">
          <div className="relative max-w-xs">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className="input pl-9" placeholder="Search vehicles…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={<Truck size={48} />} title="No vehicles" description="Add your first vehicle to get started." action={canManage ? <button className="btn-primary" onClick={openCreate}><Plus size={16} /> Add Vehicle</button> : undefined} />
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 text-left">Registration</th>
                <th className="px-4 py-3 text-left">Fleet No.</th>
                <th className="px-4 py-3 text-left">Type</th>
                <th className="px-4 py-3 text-left">Make / Model</th>
                <th className="px-4 py-3 text-left">Capacity</th>
                <th className="px-4 py-3 text-left">Status</th>
                {canManage && <th className="px-4 py-3 text-left">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map(v => (
                <tr key={v.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono font-medium text-gray-900">{v.registration}</td>
                  <td className="px-4 py-3 text-gray-600">{v.fleet_number ?? '—'}</td>
                  <td className="px-4 py-3 capitalize">{v.vehicle_type}</td>
                  <td className="px-4 py-3 text-gray-600">{[v.make, v.model].filter(Boolean).join(' ') || '—'}</td>
                  <td className="px-4 py-3">{v.capacity ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span className={v.status === 'active' ? 'badge-active' : v.status === 'maintenance' ? 'badge-warning' : 'badge-inactive'}>
                      {v.status}
                    </span>
                  </td>
                  {canManage && (
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <button onClick={() => openEdit(v)} className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100" title="Edit"><Edit2 size={15} /></button>
                        <button onClick={() => toggleStatus(v)} className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100" title={v.status === 'active' ? 'Deactivate' : 'Activate'}>
                          {v.status === 'active' ? <ToggleRight size={15} className="text-green-500" /> : <ToggleLeft size={15} />}
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Edit Vehicle' : 'Add Vehicle'}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Registration *</label>
              <input className="input uppercase" value={form.registration} onChange={e => setForm(f => ({ ...f, registration: e.target.value }))} placeholder="MH12AB1234" />
            </div>
            <div>
              <label className="label">Fleet Number</label>
              <input className="input" value={form.fleet_number} onChange={e => setForm(f => ({ ...f, fleet_number: e.target.value }))} placeholder="BUS-001" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Type *</label>
              <select className="input" value={form.vehicle_type} onChange={e => setForm(f => ({ ...f, vehicle_type: e.target.value as any }))}>
                <option value="bus">Bus</option>
                <option value="cab">Cab</option>
              </select>
            </div>
            <div>
              <label className="label">Capacity</label>
              <input type="number" className="input" value={form.capacity} onChange={e => setForm(f => ({ ...f, capacity: e.target.value }))} min={1} max={100} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Make</label>
              <input className="input" value={form.make} onChange={e => setForm(f => ({ ...f, make: e.target.value }))} placeholder="Tata" />
            </div>
            <div>
              <label className="label">Model</label>
              <input className="input" value={form.model} onChange={e => setForm(f => ({ ...f, model: e.target.value }))} placeholder="Winger" />
            </div>
          </div>
          <div>
            <label className="label">Colour</label>
            <input className="input" value={form.colour} onChange={e => setForm(f => ({ ...f, colour: e.target.value }))} placeholder="White" />
          </div>
          <div>
            <label className="label">Notes</label>
            <textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={saving || !form.registration.trim()}>
              {saving ? <LoadingSpinner size="sm" /> : null}
              {editing ? 'Save Changes' : 'Create Vehicle'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
