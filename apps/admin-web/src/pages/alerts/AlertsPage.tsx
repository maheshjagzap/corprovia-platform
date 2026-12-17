import { useEffect, useState } from 'react'
import { Bell, CheckCircle, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Alert } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { formatDistanceToNow } from 'date-fns'

export default function AlertsPage() {
  const { profile, hasPermission } = useAuth()
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [loading, setLoading] = useState(true)
  const [filterStatus, setFilterStatus] = useState<'open' | 'acknowledged' | 'resolved' | 'all'>('open')
  const [showModal, setShowModal] = useState(false)
  const [selected, setSelected] = useState<Alert | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const canManage = hasPermission('alerts', 'manage')

  useEffect(() => { if (profile) load() }, [profile, filterStatus])

  async function load() {
    setLoading(true)
    let q = supabase.from('alerts').select('*').order('created_at', { ascending: false }).limit(100)
    if (filterStatus !== 'all') q = q.eq('status', filterStatus)
    const { data, error } = await q
    if (error) toast.error(error.message)
    else setAlerts(data ?? [])
    setLoading(false)
  }

  async function updateAlert(id: string, status: 'acknowledged' | 'resolved', resolutionNote?: string) {
    setSaving(true)
    const payload: Partial<Alert> = { status, resolution_note: resolutionNote || null }
    if (status === 'acknowledged') payload.acknowledged_at = new Date().toISOString()
    if (status === 'resolved') payload.resolved_at = new Date().toISOString()
    const { error } = await supabase.from('alerts').update(payload).eq('id', id)
    if (error) toast.error(error.message)
    else { toast.success(`Alert ${status}`); setShowModal(false); load() }
    setSaving(false)
  }

  const severityClass = (s: string) => s === 'critical' ? 'badge-danger' : s === 'warning' ? 'badge-warning' : 'badge-info'

  return (
    <div>
      <PageHeader title="Alerts" subtitle={`${alerts.length} alerts`} />
      <div className="card">
        <div className="p-4 border-b border-gray-100 flex gap-2">
          {(['open','acknowledged','resolved','all'] as const).map(s => (
            <button key={s} onClick={() => setFilterStatus(s)} className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${filterStatus === s ? 'bg-brand-100 text-brand-700' : 'text-gray-500 hover:bg-gray-100'}`}>
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
        {loading ? <div className="flex justify-center py-16"><LoadingSpinner /></div>
          : alerts.length === 0 ? <EmptyState icon={<Bell size={48} />} title="No alerts" description="All clear — no alerts in this category." />
          : (
            <div className="divide-y divide-gray-100">
              {alerts.map(a => (
                <div key={a.id} className="flex items-start gap-3 px-4 py-3 hover:bg-gray-50">
                  <AlertTriangle size={18} className={a.severity === 'critical' ? 'text-red-500 mt-0.5 shrink-0' : 'text-yellow-500 mt-0.5 shrink-0'} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-gray-900 text-sm">{a.title}</span>
                      <span className={severityClass(a.severity)}>{a.severity}</span>
                      <span className="text-xs text-gray-400 capitalize">{a.alert_type.replace('_', ' ')}</span>
                    </div>
                    {a.description && <p className="text-sm text-gray-600 mt-0.5">{a.description}</p>}
                    <p className="text-xs text-gray-400 mt-1">{formatDistanceToNow(new Date(a.created_at), { addSuffix: true })}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={a.status === 'open' ? 'badge-danger' : a.status === 'acknowledged' ? 'badge-warning' : 'badge-active'}>{a.status}</span>
                    {canManage && a.status === 'open' && (
                      <button className="btn-secondary py-1 px-2 text-xs" onClick={() => { setSelected(a); setNote(''); setShowModal(true) }}>
                        <CheckCircle size={12} /> Acknowledge
                      </button>
                    )}
                    {canManage && a.status === 'acknowledged' && (
                      <button className="btn-primary py-1 px-2 text-xs" onClick={() => { setSelected(a); setNote(a.resolution_note ?? ''); setShowModal(true) }}>Resolve</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
      </div>
      <Modal open={showModal} onClose={() => setShowModal(false)} title={selected?.status === 'open' ? 'Acknowledge Alert' : 'Resolve Alert'}>
        {selected && (
          <div className="space-y-4">
            <div className="p-3 bg-gray-50 rounded-lg text-sm">
              <p className="font-medium text-gray-800">{selected.title}</p>
              {selected.description && <p className="text-gray-600 mt-1">{selected.description}</p>}
            </div>
            <div><label className="label">Note (optional)</label><textarea className="input" rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note about this alert…" /></div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
              {selected.status === 'open' && <button className="btn-secondary" onClick={() => updateAlert(selected.id, 'acknowledged', note)} disabled={saving}>{saving ? <LoadingSpinner size="sm" /> : null} Acknowledge</button>}
              <button className="btn-primary" onClick={() => updateAlert(selected.id, 'resolved', note)} disabled={saving}>{saving ? <LoadingSpinner size="sm" /> : null} Mark Resolved</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
