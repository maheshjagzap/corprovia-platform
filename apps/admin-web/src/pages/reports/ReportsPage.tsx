import { useState } from 'react'
import { Download, BarChart2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { format } from 'date-fns'
import toast from 'react-hot-toast'

type ReportRow = Record<string, any>

export default function ReportsPage() {
  const { profile, hasPermission } = useAuth()
  const [reportType, setReportType] = useState<'trips' | 'gps' | 'alerts'>('trips')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [rows, setRows] = useState<ReportRow[]>([])
  const [loading, setLoading] = useState(false)
  const canExport = hasPermission('reports', 'manage')

  async function runReport() {
    if (!profile) return
    setLoading(true)
    setRows([])
    const companyId = profile.company.id

    if (reportType === 'trips') {
      let q = supabase.from('trips').select('id, status, trip_type, shift_name, is_delayed, scheduled_departure_at, scheduled_arrival_at, routes(name)').order('scheduled_departure_at', { ascending: false }).limit(500)
      if (dateFrom) q = q.gte('scheduled_departure_at', dateFrom)
      if (dateTo) q = q.lte('scheduled_departure_at', dateTo + 'T23:59:59')
      const { data, error } = await q
      if (error) toast.error(error.message)
      else setRows((data ?? []).map((r: any) => ({ route: r.routes?.name ?? '—', type: r.trip_type, shift: r.shift_name ?? '—', status: r.status, delayed: r.is_delayed ? 'Yes' : 'No', scheduled_dep: r.scheduled_departure_at ? format(new Date(r.scheduled_departure_at), 'dd MMM yyyy HH:mm') : '—', scheduled_arr: r.scheduled_arrival_at ? format(new Date(r.scheduled_arrival_at), 'dd MMM yyyy HH:mm') : '—' })))
    }

    if (reportType === 'gps') {
      let q = supabase.from('gps_sessions').select('id, status, started_at, ended_at, vehicles(registration), drivers(name)').order('started_at', { ascending: false }).limit(500)
      if (dateFrom) q = q.gte('started_at', dateFrom)
      if (dateTo) q = q.lte('started_at', dateTo + 'T23:59:59')
      const { data, error } = await q
      if (error) toast.error(error.message)
      else setRows((data ?? []).map((r: any) => ({ vehicle: r.vehicles?.registration ?? '—', driver: r.drivers?.name ?? '—', status: r.status, started: r.started_at ? format(new Date(r.started_at), 'dd MMM yyyy HH:mm') : '—', ended: r.ended_at ? format(new Date(r.ended_at), 'dd MMM yyyy HH:mm') : '—' })))
    }

    if (reportType === 'alerts') {
      let q = supabase.from('alerts').select('alert_type, severity, status, title, created_at, resolved_at').order('created_at', { ascending: false }).limit(500)
      if (dateFrom) q = q.gte('created_at', dateFrom)
      if (dateTo) q = q.lte('created_at', dateTo + 'T23:59:59')
      const { data, error } = await q
      if (error) toast.error(error.message)
      else setRows((data ?? []).map(r => ({ type: r.alert_type.replace('_', ' '), severity: r.severity, status: r.status, title: r.title, created: format(new Date(r.created_at), 'dd MMM HH:mm'), resolved: r.resolved_at ? format(new Date(r.resolved_at), 'dd MMM HH:mm') : '—' })))
    }

    setLoading(false)
  }

  function exportCSV() {
    if (!rows.length) return
    const headers = Object.keys(rows[0])
    const csv = [headers.join(','), ...rows.map(r => headers.map(h => JSON.stringify(r[h] ?? '')).join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `corprovia-${reportType}-${format(new Date(), 'yyyyMMdd')}.csv`; a.click()
    URL.revokeObjectURL(url)
    toast.success('CSV downloaded')
  }

  const colHeaders = rows.length ? Object.keys(rows[0]) : []

  return (
    <div>
      <PageHeader title="Reports" actions={canExport && rows.length > 0 ? <button className="btn-secondary" onClick={exportCSV}><Download size={16} /> Export CSV</button> : undefined} />
      <div className="card p-5 mb-4">
        <div className="flex gap-3 flex-wrap">
          <div>
            <label className="label">Report</label>
            <select className="input w-40" value={reportType} onChange={e => { setReportType(e.target.value as any); setRows([]) }}>
              <option value="trips">Trips</option>
              <option value="gps">GPS Sessions</option>
              <option value="alerts">Alerts</option>
            </select>
          </div>
          <div><label className="label">From</label><input type="date" className="input w-36" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></div>
          <div><label className="label">To</label><input type="date" className="input w-36" value={dateTo} onChange={e => setDateTo(e.target.value)} /></div>
          <div className="flex items-end"><button className="btn-primary" onClick={runReport} disabled={loading}>{loading ? <LoadingSpinner size="sm" /> : <BarChart2 size={16} />} Run Report</button></div>
        </div>
      </div>

      {loading ? <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
        : rows.length > 0 ? (
          <div className="card overflow-x-auto">
            <div className="px-4 py-3 border-b border-gray-100 text-sm text-gray-500">{rows.length} rows</div>
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>{colHeaders.map(h => <th key={h} className="px-4 py-3 text-left whitespace-nowrap">{h.replace('_', ' ')}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((r, i) => (
                  <tr key={i} className="hover:bg-gray-50">
                    {colHeaders.map(h => <td key={h} className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{String(r[h] ?? '—')}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card py-16 text-center text-gray-400">
            <BarChart2 size={36} className="mx-auto mb-3 opacity-30" />
            <p>Select a report type and click Run Report</p>
          </div>
        )
      }
    </div>
  )
}
