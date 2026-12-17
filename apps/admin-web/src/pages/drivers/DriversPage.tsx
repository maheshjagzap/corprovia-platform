import { useEffect, useState } from 'react'
import { Plus, Search, User as UserIcon, Edit2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Driver } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'

type DriverForm = { name: string; phone: string; email: string; license_number: string; license_expiry: string; notes: string }
const blank: DriverForm = { name: '', phone: '', email: '', license_number: '', license_expiry: '', notes: '' }

export default function DriversPage() {
  const { profile, hasPermission } = useAuth()
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<Driver | null>(null)
  const [form, setForm] = useState<DriverForm>(blank)
  const [saving, setSaving] = useState(false)
  const canManage = hasPermission('drivers', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const { data, error } = await supabase.from('drivers').select('*').order('name')
    if (error) toast.error(error.message)
    else setDrivers(data ?? [])
    setLoading(false)
  }

  function openCreate() { setEditing(null); setForm(blank); setShowModal(true) }
  function openEdit(d: Driver) {
    setEditing(d)
    setForm({ name: d.name, phone: d.phone ?? '', email: d.email ?? '', license_number: d.license_number ?? '', license_expiry: d.license_expiry ?? '', notes: d.notes ?? '' })
    setShowModal(true)
  }

  async function save() {
    if (!profile) return
    setSaving(true)
    const payload = {
      company_id: profile.company.id,
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      license_number: form.license_number.trim() || null,
      license_expiry: form.license_expiry || null,
      notes: form.notes.trim() || null,
    }
    const { error } = editing
      ? await supabase.from('drivers').update(payload).eq('id', editing.id)
      : await supabase.from('drivers').insert(payload)
    if (error) toast.error(error.message)
    else { toast.success(editing ? 'Driver updated' : 'Driver added'); setShowModal(false); load() }
    setSaving(false)
  }

  async function toggleStatus(d: Driver) {
    const ns = d.status === 'active' ? 'inactive' : 'active'
    const { error } = await supabase.from('drivers').update({ status: ns }).eq('id', d.id)
    if (error) toast.error(error.message)
    else { toast.success(`Driver ${ns}`); load() }
  }

  const filtered = drivers.filter(d => d.name.toLowerCase().includes(search.toLowerCase()) || (d.phone ?? '').includes(search))

  return (
    <div>
      <PageHeader title="Drivers" subtitle={`${drivers.length} drivers`} actions={canManage ? <button className="btn-primary" onClick={openCreate}><Plus size={16} /> Add Driver</button> : undefined} />
      <div className="card">
        <div className="p-4 border-b border-gray-100">
          <div className="relative max-w-xs">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className="input pl-9" placeholder="Search drivers…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>
        {loading ? <div className="flex justify-center py-16"><LoadingSpinner /></div>
          : filtered.length === 0 ? <EmptyState icon={<UserIcon size={48} />} title="No drivers" description="Add drivers to assign them to trips." action={canManage ? <button className="btn-primary" onClick={openCreate}><Plus size={16} /> Add Driver</button> : undefined} />
          : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left">Name</th>
                  <th className="px-4 py-3 text-left">Phone</th>
                  <th className="px-4 py-3 text-left">Email</th>
                  <th className="px-4 py-3 text-left">License</th>
                  <th className="px-4 py-3 text-left">Expiry</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  {canManage && <th className="px-4 py-3 text-left">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map(d => (
                  <tr key={d.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium text-gray-900">{d.name}</td>
                    <td className="px-4 py-3 text-gray-600">{d.phone ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{d.email ?? '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs">{d.license_number ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{d.license_expiry ?? '—'}</td>
                    <td className="px-4 py-3"><span className={d.status === 'active' ? 'badge-active' : 'badge-inactive'}>{d.status}</span></td>
                    {canManage && (
                      <td className="px-4 py-3">
                        <div className="flex gap-2">
                          <button onClick={() => openEdit(d)} className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100"><Edit2 size={15} /></button>
                          <button onClick={() => toggleStatus(d)} className="btn-secondary py-1 px-2 text-xs">{d.status === 'active' ? 'Deactivate' : 'Activate'}</button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Edit Driver' : 'Add Driver'}>
        <div className="space-y-4">
          <div>
            <label className="label">Full Name *</label>
            <input className="input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Phone</label><input className="input" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} /></div>
            <div><label className="label">Email</label><input type="email" className="input" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">License No.</label><input className="input" value={form.license_number} onChange={e => setForm(f => ({ ...f, license_number: e.target.value }))} /></div>
            <div><label className="label">Expiry Date</label><input type="date" className="input" value={form.license_expiry} onChange={e => setForm(f => ({ ...f, license_expiry: e.target.value }))} /></div>
          </div>
          <div><label className="label">Notes</label><textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={saving || !form.name.trim()}>
              {saving ? <LoadingSpinner size="sm" /> : null}{editing ? 'Save Changes' : 'Add Driver'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
