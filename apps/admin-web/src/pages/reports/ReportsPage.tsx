import { useState } from 'react'
import { Download, BarChart2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { format } from 'date-fns'
import toast from 'react-hot-toast'

type ReportRow = Record<string, string>

export default function ReportsPage() {
  const { profile, hasPermission } = useAuth()
  const [reportType, setReportType] = useState<'trips' | 'gps_sessions' | 'alerts'>('trips')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [rows, setRows] = useState<ReportRow[]>([])
  const [loading, setLoading] = useState(false)
  const canExport = hasPermission('reports', 'manage')

  async function runReport() {
    if (!profile) return
    setLoading(true)
    setRows([])

    // Use the report-export Edge Function for authorised, server-side data
    const res = await supabase.functions.invoke('report-export', {
      body: {
        report_type: reportType,
        date_from: dateFrom || null,
        date_to: dateTo || null,
      },
    })

    if (res.error) { toast.error(res.error.message); setLoading(false); return }
    if (res.data?.error) { toast.error(res.data.error); setLoading(false); return }

    // The function returns CSV text; parse it into rows for the preview table
    const csv = typeof res.data === 'string' ? res.data : ''
    if (!csv.trim()) { setRows([]); setLoading(false); return }

    const lines = csv.trim().split('\n')
    const headers = lines[0].split(',')
    const parsed: ReportRow[] = lines.slice(1).map(line => {
      const vals = line.match(/(".*?"|[^,]+|(?<=,)(?=,)|^(?=,)|(?<=,)$)/g) ?? []
      const row: ReportRow = {}
      headers.forEach((h, i) => {
        row[h] = (vals[i] ?? '').replace(/^"|"$/g, '').replace(/""/g, '"')
      })
      return row
    })
    setRows(parsed)
    setLoading(false)
  }

  async function exportCSV() {
    if (!canExport) { toast.error('You need reports manage permission to export'); return }
    setLoading(true)

    const res = await supabase.functions.invoke('report-export', {
      body: {
        report_type: reportType,
        date_from: dateFrom || null,
        date_to: dateTo || null,
      },
    })

    setLoading(false)
    if (res.error || res.data?.error) {
      toast.error(res.error?.message ?? res.data?.error ?? 'Export failed')
      return
    }

    const csv = typeof res.data === 'string' ? res.data : ''
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corprovia-${reportType}-${format(new Date(), 'yyyyMMdd')}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('CSV downloaded')
  }

  const colHeaders = rows.length ? Object.keys(rows[0]) : []

  return (
    <div>
      <PageHeader
        title="Reports"
        actions={
          canExport && rows.length > 0
            ? <button className="btn-secondary" onClick={exportCSV} disabled={loading}><Download size={16} /> Export CSV</button>
            : undefined
        }
      />

      <div className="card p-5 mb-4">
        <div className="flex gap-3 flex-wrap items-end">
          <div>
            <label className="label">Report Type</label>
            <select className="input w-44" value={reportType} onChange={e => { setReportType(e.target.value as any); setRows([]) }}>
              <option value="trips">Trips</option>
              <option value="gps_sessions">GPS Sessions</option>
              <option value="alerts">Alerts</option>
            </select>
          </div>
          <div>
            <label className="label">From</label>
            <input type="date" className="input w-36" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
          </div>
          <div>
            <label className="label">To</label>
            <input type="date" className="input w-36" value={dateTo} onChange={e => setDateTo(e.target.value)} />
          </div>
          <button className="btn-primary" onClick={runReport} disabled={loading}>
            {loading ? <LoadingSpinner size="sm" /> : <BarChart2 size={16} />}
            Run Report
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
      ) : rows.length > 0 ? (
        <div className="card overflow-x-auto">
          <div className="px-4 py-3 border-b border-gray-100 text-sm text-gray-500">
            {rows.length} rows
          </div>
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
      ) : (
        <div className="card py-16 text-center text-gray-400">
          <BarChart2 size={36} className="mx-auto mb-3 opacity-30" />
          <p>Select a report type and click Run Report</p>
        </div>
      )}
    </div>
  )
}
