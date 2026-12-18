import { useEffect, useState } from 'react'
import { Bell, CheckCircle, AlertTriangle, Filter } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Alert } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { formatDistanceToNow, format } from 'date-fns'

const ALERT_TYPE_LABELS: Record<string, string> = {
  departure_overdue: 'Departure Overdue',
  arrival_overdue: 'Arrival Overdue',
  gps_stale: 'GPS Stale',
  gps_unavailable: 'GPS Unavailable',
  route_deviation: 'Route Deviation',
  unassigned_trip: 'Unassigned Trip',
  assignment_conflict: 'Assignment Conflict',
  missing_event: 'Missing Event',
}

export default function AlertsPage() {
  const { profile, hasPermission, demoMode } = useAuth()
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [loading, setLoading] = useState(true)
  const [filterStatus, setFilterStatus] = useState<'open' | 'acknowledged' | 'resolved' | 'all'>('open')
  const [filterType, setFilterType] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [selected, setSelected] = useState<Alert | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const canManage = hasPermission('alerts', 'manage')

  useEffect(() => {
    if (profile) {
      load()
      if (demoMode) return
      // Realtime subscription so new alerts appear without manual refresh
      const channel = supabase.channel('alerts-realtime')
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'alerts',
          filter: `company_id=eq.${profile.company.id}`,
        }, () => load())
        .on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'alerts',
          filter: `company_id=eq.${profile.company.id}`,
        }, () => load())
        .subscribe()
      return () => { supabase.removeChannel(channel) }
    }
  }, [profile, filterStatus, filterType])

  async function load() {
    setLoading(true)
    let q = supabase.from('alerts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200)
    if (filterStatus !== 'all') q = q.eq('status', filterStatus)
    if (filterType) q = q.eq('alert_type', filterType)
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

  const severityClass = (s: string) =>
    s === 'critical' ? 'badge-danger' : s === 'warning' ? 'badge-warning' : 'badge-info'

  // Counts for tab badges
  const openCount = alerts.filter(a => a.status === 'open').length
  const criticalCount = alerts.filter(a => a.status === 'open' && a.severity === 'critical').length

  return (
    <div>
      <PageHeader
        title="Alerts"
        subtitle={criticalCount > 0 ? `${criticalCount} critical open` : `${alerts.length} alerts`}
      />

      <div className="card">
        {/* Filters row */}
        <div className="p-4 border-b border-gray-100 flex items-center gap-3 flex-wrap">
          {/* Status tabs */}
          <div className="flex gap-1">
            {(['open', 'acknowledged', 'resolved', 'all'] as const).map(s => {
              const count = s === 'open' ? openCount : undefined
              return (
                <button
                  key={s}
                  onClick={() => setFilterStatus(s)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
                    filterStatus === s ? 'bg-brand-100 text-brand-700' : 'text-gray-500 hover:bg-gray-100'
                  }`}
                >
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                  {count !== undefined && count > 0 && (
                    <span className="bg-red-500 text-white text-xs rounded-full px-1.5 py-0.5 leading-none">
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Type filter */}
          <div className="flex items-center gap-2 ml-auto">
            <Filter size={14} className="text-gray-400" />
            <select
              className="input py-1.5 text-sm w-48"
              value={filterType}
              onChange={e => setFilterType(e.target.value)}
            >
              <option value="">All types</option>
              {Object.entries(ALERT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-16"><LoadingSpinner /></div>
        ) : alerts.length === 0 ? (
          <EmptyState
            icon={<Bell size={48} />}
            title="No alerts"
            description={filterStatus === 'open' ? 'All clear — no open alerts.' : 'No alerts in this category.'}
          />
        ) : (
          <div className="divide-y divide-gray-100">
            {alerts.map(a => (
              <div key={a.id} className="flex items-start gap-3 px-4 py-3.5 hover:bg-gray-50 transition-colors">
                <AlertTriangle
                  size={18}
                  className={`mt-0.5 shrink-0 ${a.severity === 'critical' ? 'text-red-500' : a.severity === 'warning' ? 'text-yellow-500' : 'text-blue-400'}`}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-gray-900 text-sm">{a.title}</span>
                    <span className={severityClass(a.severity)}>{a.severity}</span>
                    <span className="badge-inactive text-xs">
                      {ALERT_TYPE_LABELS[a.alert_type] ?? a.alert_type.replace(/_/g, ' ')}
                    </span>
                  </div>
                  {a.description && (
                    <p className="text-sm text-gray-600 mt-0.5">{a.description}</p>
                  )}
                  {a.resolution_note && a.status === 'resolved' && (
                    <p className="text-xs text-gray-500 mt-1 italic">Resolution: {a.resolution_note}</p>
                  )}
                  <p className="text-xs text-gray-400 mt-1">
                    {formatDistanceToNow(new Date(a.created_at), { addSuffix: true })}
                    {a.resolved_at && ` · Resolved ${formatDistanceToNow(new Date(a.resolved_at), { addSuffix: true })}`}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className={
                    a.status === 'open' ? 'badge-danger' :
                    a.status === 'acknowledged' ? 'badge-warning' :
                    a.status === 'auto_resolved' ? 'badge-inactive' : 'badge-active'
                  }>
                    {a.status.replace('_', ' ')}
                  </span>
                  {canManage && a.status === 'open' && (
                    <button
                      className="btn-secondary py-1 px-2 text-xs"
                      onClick={() => { setSelected(a); setNote(''); setShowModal(true) }}
                    >
                      <CheckCircle size={12} /> Acknowledge
                    </button>
                  )}
                  {canManage && a.status === 'acknowledged' && (
                    <button
                      className="btn-primary py-1 px-2 text-xs"
                      onClick={() => { setSelected(a); setNote(a.resolution_note ?? ''); setShowModal(true) }}
                    >
                      Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        title={selected?.status === 'open' ? 'Acknowledge Alert' : 'Resolve Alert'}
      >
        {selected && (
          <div className="space-y-4">
            <div className="p-3 bg-gray-50 rounded-lg text-sm space-y-1">
              <p className="font-semibold text-gray-800">{selected.title}</p>
              {selected.description && <p className="text-gray-600">{selected.description}</p>}
              <div className="flex gap-2 mt-1">
                <span className={severityClass(selected.severity)}>{selected.severity}</span>
                <span className="text-xs text-gray-400">
                  {format(new Date(selected.created_at), 'dd MMM HH:mm')}
                </span>
              </div>
            </div>
            <div>
              <label className="label">Note (optional)</label>
              <textarea
                className="input" rows={3} value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="Describe what was done or found…"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
              {selected.status === 'open' && (
                <button
                  className="btn-secondary"
                  onClick={() => updateAlert(selected.id, 'acknowledged', note)}
                  disabled={saving}
                >
                  {saving ? <LoadingSpinner size="sm" /> : null} Acknowledge
                </button>
              )}
              <button
                className="btn-primary"
                onClick={() => updateAlert(selected.id, 'resolved', note)}
                disabled={saving}
              >
                {saving ? <LoadingSpinner size="sm" /> : null} Mark Resolved
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
