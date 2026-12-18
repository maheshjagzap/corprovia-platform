import { useState } from 'react'
import { Download, BarChart2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'
import { format } from 'date-fns'
import toast from 'react-hot-toast'

type ReportType = 'trips' | 'gps_sessions' | 'alerts' | 'utilization'
type ReportRow = Record<string, string>

export default function ReportsPage() {
  const { profile, hasPermission } = useAuth()
  const canView = hasPermission('reports', 'view')
  const canExport = hasPermission('reports', 'manage')

  const [reportType, setReportType] = useState<ReportType>('trips')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [rows, setRows] = useState<ReportRow[]>([])
  const [reportTz, setReportTz] = useState<string>('')
  const [hasRun, setHasRun] = useState(false)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function runReport() {
    if (!profile || !canView) return
    if (dateFrom && dateTo && dateFrom > dateTo) {
      toast.error('"From" date must be on or before "To" date.')
      return
    }
    setLoading(true)
    setError(null)
    setRows([])
    setHasRun(true)

    const res = await supabase.functions.invoke('report-export', {
      body: {
        company_id: profile.company.id,
        report_type: reportType,
        format: 'json',
        date_from: dateFrom || null,
        date_to: dateTo || null,
        status: statusFilter || null,
      },
    })

    setLoading(false)
    if (res.error || res.data?.error) {
      setError(res.data?.error ?? res.error?.message ?? 'Failed to run report')
      return
    }

    const data = res.data as { rows?: ReportRow[]; timezone?: string }
    setRows(Array.isArray(data?.rows) ? data.rows : [])
    setReportTz(data?.timezone ?? profile.company.timezone)
  }

  async function exportCSV() {
    if (!profile || !canExport) {
      toast.error('You need reports manage permission to export CSV')
      return
    }
    setExporting(true)
    const res = await supabase.functions.invoke('report-export', {
      body: {
        company_id: profile.company.id,
        report_type: reportType,
        format: 'csv',
        date_from: dateFrom || null,
        date_to: dateTo || null,
        status: statusFilter || null,
      },
    })
    setExporting(false)
    if (res.error || res.data?.error) {
      toast.error(res.data?.error ?? res.error?.message ?? 'Export failed')
      return
    }

    const csv = typeof res.data === 'string' ? res.data : ''
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corprovia-${reportType}-${format(new Date(), 'yyyyMMdd')}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('CSV exported and audited')
  }

  if (!canView) {
    return <PermissionDeniedState area="Reports" roleName={profile?.role.name} />
  }

  const colHeaders = rows.length ? Object.keys(rows[0]) : []

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle={`Operational analytics · ${profile?.company.timezone ?? 'UTC'}`}
        actions={
          canExport && rows.length > 0 ? (
            <button className="btn-secondary" onClick={exportCSV} disabled={exporting || loading}>
              {exporting ? <LoadingSpinner size="sm" /> : <Download size={16} />} Export CSV
            </button>
          ) : undefined
        }
      />

      <div className="card p-5 mb-4">
        <div className="flex gap-3 flex-wrap items-end">
          <div>
            <label className="label">Report Type</label>
            <select
              className="input w-48"
              value={reportType}
              onChange={e => {
                setReportType(e.target.value as ReportType)
                setStatusFilter('')
                setRows([])
                setHasRun(false)
                setError(null)
              }}
            >
              <option value="trips">Daily Trips &amp; Punctuality</option>
              <option value="utilization">Vehicle Utilization</option>
              <option value="gps_sessions">GPS Sessions &amp; Availability</option>
              <option value="alerts">Alerts &amp; Exceptions</option>
            </select>
          </div>
          <div>
            <label className="label">From</label>
            <input type="date" className="input w-40" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
          </div>
          <div>
            <label className="label">To</label>
            <input type="date" className="input w-40" value={dateTo} onChange={e => setDateTo(e.target.value)} />
          </div>
          {reportType !== 'utilization' && (
            <div>
              <label className="label">Status</label>
              <input
                className="input w-36"
                placeholder="Optional…"
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
              />
            </div>
          )}
          <button className="btn-primary" onClick={runReport} disabled={loading}>
            {loading ? <LoadingSpinner size="sm" /> : <BarChart2 size={16} />}
            Run Report
          </button>
        </div>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={runReport} />
      ) : loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
      ) : rows.length > 0 ? (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 text-sm text-gray-500 flex items-center justify-between">
            <span>{rows.length} rows</span>
            {reportTz && <span className="text-xs text-gray-400">Times in {reportTz}</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  {colHeaders.map(h => (
                    <th key={h} className="px-4 py-3 text-left whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((r, i) => (
                  <tr key={i} className="hover:bg-gray-50">
                    {colHeaders.map(h => (
                      <td key={h} className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{r[h] ?? '—'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : hasRun ? (
        <div className="card">
          <EmptyState
            icon={<BarChart2 size={44} />}
            title="No matching records"
            description="Try widening your date range or clearing the status filter."
          />
        </div>
      ) : (
        <div className="card py-16 text-center text-gray-400">
          <BarChart2 size={36} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">Select a report type and date range, then click Run Report.</p>
        </div>
      )}
    </div>
  )
}
