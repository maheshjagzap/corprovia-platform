import { useEffect, useState, useCallback, useMemo } from 'react'
import {
  Bell, CheckCircle, AlertTriangle, Filter, Search, ExternalLink,
  RefreshCw, X, MapPin, Clock, Truck, User, Navigation, History, RotateCcw, WifiOff,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Alert, FleetFreshness } from '@/lib/types'
import { formatDateTimeInZone, formatTimeInZone } from '@/lib/time'
import { FRESHNESS_META } from '@/features/live-tracking/types'
import {
  ALERT_CATEGORY_META,
  type AlertCategory,
  type AlertDetailContext,
  type EnrichedAlert,
} from '@/features/alerts/types'
import PageHeader from '@/components/ui/PageHeader'
import StatCard from '@/components/ui/StatCard'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'
import { formatDistanceToNow } from 'date-fns'

type StatusTab = 'open' | 'acknowledged' | 'resolved' | 'auto_resolved' | 'all'

export default function AlertsPage() {
  const { profile, hasPermission, demoMode } = useAuth()
  const navigate = useNavigate()
  const tz = profile?.company.timezone ?? 'UTC'

  const canView = hasPermission('alerts', 'view')
  const canManage = hasPermission('alerts', 'manage')
  const canViewDrivers = hasPermission('drivers', 'view')
  const canViewTrips = hasPermission('trips', 'view')
  const canViewTracking = hasPermission('live_tracking', 'view')

  const [alerts, setAlerts] = useState<EnrichedAlert[]>([])
  const [openSummaryRows, setOpenSummaryRows] = useState<{ id: string; severity: string; alert_type: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Filters
  const [filterStatus, setFilterStatus] = useState<StatusTab>('open')
  const [filterType, setFilterType] = useState('')
  const [filterSeverity, setFilterSeverity] = useState('')
  const [filterVehicleId, setFilterVehicleId] = useState('')
  const [filterRouteId, setFilterRouteId] = useState('')
  const [search, setSearch] = useState('')

  // Detail Drawer
  const [detailAlert, setDetailAlert] = useState<EnrichedAlert | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailContext, setDetailContext] = useState<AlertDetailContext | null>(null)

  // Acknowledge / Resolve Modal
  const [actionModalAlert, setActionModalAlert] = useState<EnrichedAlert | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!profile || !canView) return
    setLoading(true)
    setError(null)
    try {
      const companyId = profile.company.id
      let q = supabase
        .from('alerts')
        .select(`
          *,
          vehicles(id, registration, fleet_number, vehicle_type),
          drivers(id, name, phone),
          trips(
            id, status, shift_name, scheduled_departure_at, scheduled_arrival_at, route_id,
            routes(id, name, code)
          )
        `)
        .eq('company_id', companyId)
        .order('created_at', { ascending: false })
        .limit(300)

      if (filterStatus !== 'all') q = q.eq('status', filterStatus)
      if (filterType) q = q.eq('alert_type', filterType)
      if (filterSeverity) q = q.eq('severity', filterSeverity)

      const [listRes, openRes] = await Promise.all([
        q,
        supabase
          .from('alerts')
          .select('id, severity, alert_type, dedupe_key')
          .eq('company_id', companyId)
          .eq('status', 'open'),
      ])

      if (listRes.error) throw new Error(listRes.error.message)
      if (openRes.error) throw new Error(openRes.error.message)

      // Defensive deduplication for open alerts with identical dedupe_key
      const seenOpenKeys = new Set<string>()
      const dedupedList: EnrichedAlert[] = []
      for (const row of (listRes.data ?? []) as EnrichedAlert[]) {
        if (row.status === 'open' && row.dedupe_key) {
          if (seenOpenKeys.has(row.dedupe_key)) continue
          seenOpenKeys.add(row.dedupe_key)
        }
        dedupedList.push(row)
      }

      setAlerts(dedupedList)
      setOpenSummaryRows(openRes.data ?? [])
      setDetailAlert(prev => (prev ? dedupedList.find(a => a.id === prev.id) ?? prev : null))
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load operational alerts')
    } finally {
      setLoading(false)
    }
  }, [profile, canView, filterStatus, filterType, filterSeverity])

  useEffect(() => {
    if (!profile || !canView) return
    load()
    if (demoMode) return

    const channel = supabase
      .channel(`alerts-ops-${profile.company.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'alerts',
          filter: `company_id=eq.${profile.company.id}`,
        },
        () => load(),
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [profile, canView, demoMode, load])

  const openDetailView = useCallback(async (alert: EnrichedAlert) => {
    if (!profile) return
    setDetailAlert(alert)
    setDetailLoading(true)
    setDetailContext(null)

    try {
      const companyId = profile.company.id
      const [freshRes, tripEvRes, vehHistRes, tripHistRes] = await Promise.all([
        alert.vehicle_id
          ? supabase
              .from('fleet_freshness')
              .select('*')
              .eq('company_id', companyId)
              .eq('vehicle_id', alert.vehicle_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null } as any),
        alert.trip_id
          ? supabase
              .from('trip_events')
              .select('event_type, occurred_at, event_source')
              .eq('company_id', companyId)
              .eq('trip_id', alert.trip_id)
              .order('occurred_at', { ascending: true })
          : Promise.resolve({ data: [], error: null } as any),
        alert.vehicle_id
          ? supabase
              .from('alerts')
              .select('*, vehicles(id, registration, fleet_number, vehicle_type), drivers(id, name, phone)')
              .eq('company_id', companyId)
              .eq('vehicle_id', alert.vehicle_id)
              .neq('id', alert.id)
              .order('created_at', { ascending: false })
              .limit(15)
          : Promise.resolve({ data: [], error: null } as any),
        alert.trip_id
          ? supabase
              .from('alerts')
              .select('*, vehicles(id, registration, fleet_number, vehicle_type), drivers(id, name, phone)')
              .eq('company_id', companyId)
              .eq('trip_id', alert.trip_id)
              .neq('id', alert.id)
              .order('created_at', { ascending: false })
              .limit(15)
          : Promise.resolve({ data: [], error: null } as any),
      ])

      const historyMap = new Map<string, EnrichedAlert>()
      for (const h of [...(vehHistRes.data ?? []), ...(tripHistRes.data ?? [])] as EnrichedAlert[]) {
        historyMap.set(h.id, h)
      }
      const relatedHistory = Array.from(historyMap.values()).sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
      )

      setDetailContext({
        freshness: (freshRes.data ?? null) as FleetFreshness | null,
        relatedHistory,
        tripEvents: (tripEvRes.data ?? []) as any,
      })
    } finally {
      setDetailLoading(false)
    }
  }, [profile])

  async function updateAlert(id: string, status: 'acknowledged' | 'resolved', resolutionNote?: string) {
    if (!profile || !canManage) return
    setSaving(true)
    const nowIso = new Date().toISOString()
    const payload: Partial<Alert> = {
      status,
      resolution_note: resolutionNote?.trim() || null,
    }
    if (status === 'acknowledged') {
      payload.acknowledged_at = nowIso
      payload.acknowledged_by = profile.member.user_id
    }
    if (status === 'resolved') {
      payload.resolved_at = nowIso
      payload.resolved_by = profile.member.user_id
    }

    const { error: updErr } = await supabase
      .from('alerts')
      .update(payload)
      .eq('company_id', profile.company.id)
      .eq('id', id)

    setSaving(false)
    if (updErr) {
      toast.error(updErr.message)
      return
    }
    toast.success(`Alert ${status}`)
    setActionModalAlert(null)
    await load()
    if (detailAlert?.id === id) {
      setDetailAlert(prev => (prev ? { ...prev, ...payload } as EnrichedAlert : prev))
    }
  }

  // Filter options derived from loaded alerts
  const vehicleOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const a of alerts) {
      if (a.vehicles?.id) map.set(a.vehicles.id, a.vehicles.registration)
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [alerts])

  const routeOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const a of alerts) {
      if (a.trips?.routes?.id) map.set(a.trips.routes.id, a.trips.routes.name)
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [alerts])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return alerts.filter(a => {
      if (filterVehicleId && a.vehicle_id !== filterVehicleId) return false
      if (filterRouteId && a.trips?.routes?.id !== filterRouteId) return false
      if (!q) return true
      return (
        a.title.toLowerCase().includes(q) ||
        (a.description ?? '').toLowerCase().includes(q) ||
        a.alert_type.toLowerCase().includes(q) ||
        (a.dedupe_key ?? '').toLowerCase().includes(q) ||
        (a.vehicles?.registration ?? '').toLowerCase().includes(q) ||
        (a.drivers?.name ?? '').toLowerCase().includes(q) ||
        (a.trips?.routes?.name ?? '').toLowerCase().includes(q)
      )
    })
  }, [alerts, filterVehicleId, filterRouteId, search])

  function resetFilters() {
    setFilterStatus('open')
    setFilterType('')
    setFilterSeverity('')
    setFilterVehicleId('')
    setFilterRouteId('')
    setSearch('')
  }

  if (!canView) {
    return <PermissionDeniedState area="Alerts & Operational Exceptions" roleName={profile?.role.name} />
  }

  const openTotal = openSummaryRows.length
  const openCritical = openSummaryRows.filter(a => a.severity === 'critical').length
  const openWarning = openSummaryRows.filter(a => a.severity === 'warning').length
  const openGpsIssues = openSummaryRows.filter(
    a => a.alert_type === 'gps_stale' || a.alert_type === 'gps_unavailable',
  ).length

  const severityBadge = (s: string) =>
    s === 'critical' ? 'badge-danger' : s === 'warning' ? 'badge-warning' : 'badge-info'

  const statusBadge = (s: string) =>
    s === 'open'
      ? 'badge-danger'
      : s === 'acknowledged'
      ? 'badge-warning'
      : s === 'auto_resolved'
      ? 'badge-inactive'
      : 'badge-active'

  const hasExtraFilters = Boolean(filterType || filterSeverity || filterVehicleId || filterRouteId || search.trim())

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts & Operational Exceptions"
        subtitle={`${openTotal} open alerts${openCritical > 0 ? ` · ${openCritical} critical` : ''} · ${tz}`}
        actions={(
          <button onClick={load} className="btn-secondary py-2 px-3 text-xs">
            <RefreshCw size={13} /> Refresh
          </button>
        )}
      />

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Open Alerts" value={openTotal} icon={<Bell size={20} />} color={openTotal > 0 ? 'yellow' : 'gray'} onClick={() => setFilterStatus('open')} />
        <StatCard label="Critical Open" value={openCritical} icon={<AlertTriangle size={20} />} color={openCritical > 0 ? 'red' : 'gray'} onClick={() => { setFilterStatus('open'); setFilterSeverity('critical') }} />
        <StatCard label="Warnings Open" value={openWarning} icon={<AlertTriangle size={20} />} color={openWarning > 0 ? 'yellow' : 'gray'} onClick={() => { setFilterStatus('open'); setFilterSeverity('warning') }} />
        <StatCard label="GPS Stale / Unavail." value={openGpsIssues} icon={<WifiOff size={20} />} color={openGpsIssues > 0 ? 'yellow' : 'gray'} onClick={() => { setFilterStatus('open'); setFilterType('gps_stale') }} />
      </div>

      {/* Category summary strip (all 8 categories) */}
      <div className="flex flex-wrap gap-1.5 text-xs">
        <button
          onClick={() => setFilterType('')}
          className={`px-2.5 py-1 rounded-full border transition ${
            filterType === '' ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
          }`}
        >
          All Categories ({openTotal})
        </button>
        {(Object.keys(ALERT_CATEGORY_META) as AlertCategory[]).map(cat => {
          const count = openSummaryRows.filter(r => r.alert_type === cat).length
          const meta = ALERT_CATEGORY_META[cat]
          return (
            <button
              key={cat}
              onClick={() => setFilterType(prev => (prev === cat ? '' : cat))}
              className={`px-2.5 py-1 rounded-full border transition ${
                filterType === cat
                  ? 'bg-brand-600 text-white border-brand-600'
                  : count > 0
                  ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                  : 'bg-white text-gray-500 border-gray-200 hover:bg-gray-50'
              }`}
              title={meta.description}
            >
              {meta.shortLabel} ({count})
            </button>
          )
        })}
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="flex flex-col xl:flex-row gap-6">
          {/* Main Alerts Table / History */}
          <div className={`card flex flex-col ${detailAlert ? 'flex-1 min-w-0' : 'w-full'}`}>
            {/* Status tabs + filters */}
            <div className="p-4 border-b border-gray-100 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex gap-1 flex-wrap">
                  {([
                    { id: 'open', label: 'Open' },
                    { id: 'acknowledged', label: 'Acknowledged' },
                    { id: 'resolved', label: 'Resolved History' },
                    { id: 'auto_resolved', label: 'Auto-resolved' },
                    { id: 'all', label: 'All History' },
                  ] as const).map(s => (
                    <button
                      key={s.id}
                      onClick={() => setFilterStatus(s.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                        filterStatus === s.id ? 'bg-brand-100 text-brand-700' : 'text-gray-500 hover:bg-gray-100'
                      }`}
                    >
                      {s.label}
                      {s.id === 'open' && openTotal > 0 && (
                        <span className="bg-red-500 text-white text-[10px] rounded-full px-1.5 py-0.5 leading-none">
                          {openTotal}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {hasExtraFilters && (
                  <button onClick={resetFilters} className="btn-secondary py-1 px-2.5 text-xs">
                    <RotateCcw size={12} /> Reset Filters
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px] max-w-xs">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    className="input pl-8 py-1.5 text-xs"
                    placeholder="Search title, vehicle, driver, route…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </div>
                <Filter size={14} className="text-gray-400 hidden sm:block" />
                <select className="input w-auto py-1.5 text-xs" value={filterType} onChange={e => setFilterType(e.target.value)}>
                  <option value="">All categories</option>
                  {Object.entries(ALERT_CATEGORY_META).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
                <select className="input w-auto py-1.5 text-xs" value={filterSeverity} onChange={e => setFilterSeverity(e.target.value)}>
                  <option value="">All severities</option>
                  <option value="critical">Critical</option>
                  <option value="warning">Warning</option>
                  <option value="info">Info</option>
                </select>
                <select className="input w-auto py-1.5 text-xs" value={filterVehicleId} onChange={e => setFilterVehicleId(e.target.value)}>
                  <option value="">All vehicles</option>
                  {vehicleOptions.map(([id, reg]) => (
                    <option key={id} value={id}>{reg}</option>
                  ))}
                </select>
                <select className="input w-auto py-1.5 text-xs" value={filterRouteId} onChange={e => setFilterRouteId(e.target.value)}>
                  <option value="">All routes</option>
                  {routeOptions.map(([id, name]) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
              </div>
            </div>

            {loading ? (
              <div className="flex justify-center py-16"><LoadingSpinner /></div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<Bell size={48} />}
                title="No alerts"
                description={filterStatus === 'open' ? 'All clear — no open operational alerts.' : 'No alerts match this filter.'}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-3 py-3 text-left">Severity</th>
                      <th className="px-3 py-3 text-left">Category &amp; Alert</th>
                      <th className="px-3 py-3 text-left">Vehicle</th>
                      <th className="px-3 py-3 text-left">Driver</th>
                      <th className="px-3 py-3 text-left">Route / Trip</th>
                      <th className="px-3 py-3 text-left">Created ({tz})</th>
                      <th className="px-3 py-3 text-left">Status</th>
                      <th className="px-3 py-3 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filtered.map(a => {
                      const catMeta = ALERT_CATEGORY_META[a.alert_type as AlertCategory]
                      const isSel = detailAlert?.id === a.id
                      return (
                        <tr
                          key={a.id}
                          onClick={() => openDetailView(a)}
                          className={`hover:bg-gray-50 cursor-pointer ${isSel ? 'bg-blue-50' : ''}`}
                        >
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={severityBadge(a.severity)}>{a.severity}</span>
                          </td>
                          <td className="px-3 py-3 max-w-[260px]">
                            <p className="font-semibold text-gray-900">{a.title}</p>
                            <p className="text-[11px] text-gray-500">{catMeta?.label ?? a.alert_type.replace(/_/g, ' ')}</p>
                            {a.description && <p className="text-[11px] text-gray-500 truncate mt-0.5">{a.description}</p>}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap font-mono text-gray-800">
                            {a.vehicles?.registration ?? <span className="font-sans text-gray-400">—</span>}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap text-gray-700">
                            {a.drivers?.name ?? <span className="text-gray-400">—</span>}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {a.trips ? (
                              <div>
                                <p className="text-gray-800 font-medium">{a.trips.routes?.name ?? 'Trip'}</p>
                                <p className="text-[11px] text-gray-400 capitalize">
                                  {a.trips.shift_name ? `${a.trips.shift_name} · ` : ''}
                                  {a.trips.status.replace(/_/g, ' ')}
                                </p>
                              </div>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap text-gray-600">
                            <p>{formatDateTimeInZone(a.created_at, tz)}</p>
                            <p className="text-[11px] text-gray-400">
                              {formatDistanceToNow(new Date(a.created_at), { addSuffix: true })}
                            </p>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={statusBadge(a.status)}>{a.status.replace('_', ' ')}</span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center gap-1.5">
                              {canManage && a.status === 'open' && (
                                <button
                                  className="btn-secondary py-1 px-2 text-[11px]"
                                  onClick={() => { setActionModalAlert(a); setNote('') }}
                                >
                                  <CheckCircle size={11} /> Ack / Resolve
                                </button>
                              )}
                              {canManage && a.status === 'acknowledged' && (
                                <button
                                  className="btn-primary py-1 px-2 text-[11px]"
                                  onClick={() => { setActionModalAlert(a); setNote(a.resolution_note ?? '') }}
                                >
                                  Resolve
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Alert Detail View & History */}
          {detailAlert && (
            <div className="card w-full xl:w-[440px] shrink-0 flex flex-col overflow-hidden max-h-[820px]">
              <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={severityBadge(detailAlert.severity)}>{detailAlert.severity}</span>
                    <span className={statusBadge(detailAlert.status)}>{detailAlert.status.replace('_', ' ')}</span>
                  </div>
                  <h2 className="font-bold text-gray-900 mt-1">{detailAlert.title}</h2>
                  <p className="text-xs text-gray-500">
                    {ALERT_CATEGORY_META[detailAlert.alert_type as AlertCategory]?.label ?? detailAlert.alert_type}
                  </p>
                </div>
                <button onClick={() => setDetailAlert(null)} className="text-gray-400 hover:text-gray-600 p-1">
                  <X size={18} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 text-xs space-y-4">
                {/* Summary & Dedupe */}
                <div className="p-3 bg-gray-50 rounded-lg space-y-1.5">
                  {detailAlert.description && <p className="text-gray-800 text-sm">{detailAlert.description}</p>}
                  <p className="text-gray-500">
                    Created: <strong>{formatDateTimeInZone(detailAlert.created_at, tz)}</strong>
                  </p>
                  {detailAlert.acknowledged_at && (
                    <p className="text-gray-600">
                      Acknowledged: {formatDateTimeInZone(detailAlert.acknowledged_at, tz)}
                    </p>
                  )}
                  {detailAlert.resolved_at && (
                    <p className="text-gray-600">
                      Resolved: {formatDateTimeInZone(detailAlert.resolved_at, tz)}
                    </p>
                  )}
                  {detailAlert.resolution_note && (
                    <p className="text-gray-700 italic">Note: "{detailAlert.resolution_note}"</p>
                  )}
                  {detailAlert.dedupe_key && (
                    <p className="font-mono text-[11px] text-gray-400">
                      Dedupe key: {detailAlert.dedupe_key}
                      {detailAlert.cooldown_until ? ` · Cooldown until ${formatTimeInZone(detailAlert.cooldown_until, tz)}` : ''}
                    </p>
                  )}
                </div>

                {/* Action buttons */}
                {canManage && ['open', 'acknowledged'].includes(detailAlert.status) && (
                  <div className="flex gap-2">
                    {detailAlert.status === 'open' && (
                      <button
                        className="btn-secondary py-1.5 px-3 text-xs flex-1 justify-center"
                        onClick={() => { setActionModalAlert(detailAlert); setNote('') }}
                      >
                        Acknowledge
                      </button>
                    )}
                    <button
                      className="btn-primary py-1.5 px-3 text-xs flex-1 justify-center"
                      onClick={() => { setActionModalAlert(detailAlert); setNote(detailAlert.resolution_note ?? '') }}
                    >
                      Mark Resolved
                    </button>
                  </div>
                )}

                {detailLoading ? (
                  <div className="flex justify-center py-6"><LoadingSpinner size="sm" /></div>
                ) : (
                  <>
                    {/* Related Vehicle & Truthful GPS Position (never label stale as live) */}
                    {detailAlert.vehicles && (
                      <div className="p-3 border border-gray-200 rounded-lg space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-gray-700 flex items-center gap-1">
                            <Truck size={13} /> Related Vehicle
                          </span>
                          {canViewTracking && (
                            <button onClick={() => navigate('/live-tracking')} className="text-brand-600 hover:underline inline-flex items-center gap-0.5">
                              Live Map <ExternalLink size={11} />
                            </button>
                          )}
                        </div>
                        <p className="font-mono font-semibold text-gray-900">
                          {detailAlert.vehicles.registration}
                          {detailAlert.vehicles.fleet_number ? ` (${detailAlert.vehicles.fleet_number})` : ''}
                        </p>
                        {detailContext?.freshness ? (
                          (() => {
                            const f = detailContext.freshness
                            const state = f.freshness_state ?? 'unavailable'
                            const meta = FRESHNESS_META[state]
                            const isNotLive = state !== 'live' || f.is_backfilled
                            return (
                              <div className="pt-1 space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${meta.bgClass}`}>
                                    {meta.label}
                                  </span>
                                  {isNotLive && (
                                    <span className="text-[11px] font-medium text-amber-700">
                                      Last-known position (not live)
                                    </span>
                                  )}
                                </div>
                                {f.latitude != null && f.longitude != null ? (
                                  <p className="font-mono text-gray-700">
                                    <MapPin size={11} className="inline mr-1" />
                                    {f.latitude.toFixed(5)}, {f.longitude.toFixed(5)}
                                    {f.last_captured_at ? ` · ${formatDateTimeInZone(f.last_captured_at, tz)}` : ''}
                                  </p>
                                ) : (
                                  <p className="text-gray-400">No valid GPS coordinate available.</p>
                                )}
                              </div>
                            )
                          })()
                        ) : (
                          <p className="text-gray-400">No GPS position recorded for this vehicle.</p>
                        )}
                      </div>
                    )}

                    {/* Related Driver */}
                    {detailAlert.drivers && (
                      <div className="p-3 border border-gray-200 rounded-lg space-y-1">
                        <p className="font-semibold text-gray-700 flex items-center gap-1">
                          <User size={13} /> Related Driver
                        </p>
                        <p className="font-medium text-gray-900">{detailAlert.drivers.name}</p>
                        {canViewDrivers && detailAlert.drivers.phone && (
                          <p className="text-gray-600">{detailAlert.drivers.phone}</p>
                        )}
                      </div>
                    )}

                    {/* Related Trip / Route */}
                    {detailAlert.trips && (
                      <div className="p-3 border border-gray-200 rounded-lg space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-gray-700 flex items-center gap-1">
                            <Navigation size={13} /> Related Route &amp; Trip
                          </span>
                          {canViewTrips && (
                            <button
                              onClick={() => navigate(`/trips?tripId=${detailAlert.trips!.id}`)}
                              className="text-brand-600 hover:underline inline-flex items-center gap-0.5"
                            >
                              Open Trip <ExternalLink size={11} />
                            </button>
                          )}
                        </div>
                        <p className="font-medium text-gray-900">
                          {detailAlert.trips.routes?.name ?? 'Trip'}
                          {detailAlert.trips.shift_name ? ` · ${detailAlert.trips.shift_name}` : ''}
                        </p>
                        <p className="text-gray-600 capitalize">Status: {detailAlert.trips.status.replace(/_/g, ' ')}</p>
                        <p className="text-gray-500">
                          Scheduled: {formatDateTimeInZone(detailAlert.trips.scheduled_departure_at, tz)} →{' '}
                          {formatTimeInZone(detailAlert.trips.scheduled_arrival_at, tz)}
                        </p>
                        {detailContext?.tripEvents && detailContext.tripEvents.length > 0 && (
                          <p className="text-gray-700">
                            Events: {detailContext.tripEvents.map(e => `${e.event_type} @ ${formatTimeInZone(e.occurred_at, tz)}`).join(' · ')}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Alert History for Vehicle / Trip */}
                    <div>
                      <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-2 flex items-center gap-1">
                        <History size={12} /> Related Alert History ({detailContext?.relatedHistory.length ?? 0})
                      </p>
                      {!detailContext?.relatedHistory.length ? (
                        <p className="text-gray-400">No prior alerts for this vehicle or trip.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {detailContext.relatedHistory.map(h => (
                            <div key={h.id} className="p-2.5 bg-gray-50 rounded-lg space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-gray-900">{h.title}</span>
                                <span className={statusBadge(h.status)}>{h.status.replace('_', ' ')}</span>
                              </div>
                              <p className="text-gray-500">
                                <Clock size={10} className="inline mr-1" />
                                {formatDateTimeInZone(h.created_at, tz)}
                              </p>
                              {h.resolution_note && <p className="text-gray-600 italic">"{h.resolution_note}"</p>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Acknowledge / Resolve Modal */}
      <Modal
        open={Boolean(actionModalAlert)}
        onClose={() => setActionModalAlert(null)}
        title={actionModalAlert?.status === 'open' ? 'Acknowledge or Resolve Alert' : 'Resolve Alert'}
      >
        {actionModalAlert && (
          <div className="space-y-4">
            <div className="p-3 bg-gray-50 rounded-lg text-sm space-y-1">
              <p className="font-semibold text-gray-800">{actionModalAlert.title}</p>
              {actionModalAlert.description && <p className="text-gray-600">{actionModalAlert.description}</p>}
              <div className="flex gap-2 mt-1">
                <span className={severityBadge(actionModalAlert.severity)}>{actionModalAlert.severity}</span>
                <span className="text-xs text-gray-400">
                  {formatDateTimeInZone(actionModalAlert.created_at, tz)}
                </span>
              </div>
            </div>
            <div>
              <label className="label">Resolution / Action Note (audited)</label>
              <textarea
                className="input"
                rows={3}
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="Describe action taken or resolution details…"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setActionModalAlert(null)}>Cancel</button>
              {actionModalAlert.status === 'open' && (
                <button
                  className="btn-secondary"
                  onClick={() => updateAlert(actionModalAlert.id, 'acknowledged', note)}
                  disabled={saving}
                >
                  {saving ? <LoadingSpinner size="sm" /> : null} Acknowledge
                </button>
              )}
              <button
                className="btn-primary"
                onClick={() => updateAlert(actionModalAlert.id, 'resolved', note)}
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
