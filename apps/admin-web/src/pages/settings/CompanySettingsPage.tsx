import { useEffect, useState, useCallback } from 'react'
import { Settings, Bell } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Company, CompanySettings } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'

const ALERT_TYPES = [
  { code: 'departure_overdue', label: 'Departure Overdue' },
  { code: 'arrival_overdue', label: 'Arrival Overdue' },
  { code: 'gps_stale', label: 'GPS Stale' },
  { code: 'gps_unavailable', label: 'GPS Unavailable' },
  { code: 'route_deviation', label: 'Route Deviation' },
  { code: 'unassigned_trip', label: 'Unassigned Trip' },
  { code: 'assignment_conflict', label: 'Assignment Conflict' },
  { code: 'missing_event', label: 'Missing Event' },
]

const CHANNELS = ['in_app', 'push', 'email'] as const

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'UTC',
]

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export default function CompanySettingsPage() {
  const { profile, hasPermission, refreshProfile } = useAuth()
  const canView = hasPermission('company_settings', 'view')
  const canManage = hasPermission('company_settings', 'manage')

  const [company, setCompany] = useState<Company | null>(null)
  const [settings, setSettings] = useState<CompanySettings | null>(null)
  const [notifPrefs, setNotifPrefs] = useState<Record<string, Record<string, boolean>>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [savingProfile, setSavingProfile] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [savingNotif, setSavingNotif] = useState(false)

  const load = useCallback(async () => {
    if (!profile || !canView) return
    setLoading(true)
    setError(null)
    const [cRes, sRes, nRes] = await Promise.all([
      supabase.from('companies').select('*').eq('id', profile.company.id).single(),
      supabase.from('company_settings').select('*').eq('company_id', profile.company.id).single(),
      supabase
        .from('notification_preferences')
        .select('alert_type, channel, enabled')
        .eq('company_id', profile.company.id)
        .eq('member_id', profile.member.id),
    ])

    if (cRes.error || sRes.error || nRes.error) {
      setError((cRes.error || sRes.error || nRes.error)!.message)
      setLoading(false)
      return
    }

    setCompany(cRes.data)
    setSettings(sRes.data)

    const prefs: Record<string, Record<string, boolean>> = {}
    for (const alertType of ALERT_TYPES) {
      prefs[alertType.code] = {}
      for (const ch of CHANNELS) prefs[alertType.code][ch] = true
    }
    for (const p of nRes.data ?? []) {
      if (!prefs[p.alert_type]) prefs[p.alert_type] = {}
      prefs[p.alert_type][p.channel] = p.enabled
    }
    setNotifPrefs(prefs)
    setLoading(false)
  }, [profile, canView])

  useEffect(() => {
    if (profile && canView) load()
  }, [profile, canView, load])

  async function saveCompany() {
    if (!company || !canManage) return
    const name = company.name.trim()
    const tz = company.timezone.trim()
    if (!name) { toast.error('Company name cannot be empty'); return }
    if (!tz || !isValidTimeZone(tz)) { toast.error('Enter a valid IANA timezone (e.g. Asia/Kolkata)'); return }

    setSavingProfile(true)
    const res = await supabase.functions.invoke('company-settings', {
      body: {
        action: 'update_company',
        company_id: company.id,
        name,
        timezone: tz,
      },
    })
    setSavingProfile(false)
    if (res.error || res.data?.error) {
      toast.error(res.data?.message ?? res.data?.error ?? res.error?.message ?? 'Failed to update company')
    } else {
      toast.success('Company profile updated')
      await refreshProfile()
    }
  }

  async function saveSettings() {
    if (!settings || !canManage) return
    if (settings.gps_live_tolerance_seconds < 10) {
      toast.error('Live tolerance must be at least 10 seconds')
      return
    }
    if (settings.gps_stale_threshold_seconds < settings.gps_live_tolerance_seconds + settings.gps_delayed_grace_seconds) {
      toast.error('Stale threshold must be >= Live tolerance + Delayed grace')
      return
    }

    setSavingSettings(true)
    const res = await supabase.functions.invoke('company-settings', {
      body: {
        action: 'update_settings',
        company_id: settings.company_id,
        gps_live_tolerance_seconds: settings.gps_live_tolerance_seconds,
        gps_delayed_grace_seconds: settings.gps_delayed_grace_seconds,
        gps_stale_threshold_seconds: settings.gps_stale_threshold_seconds,
        departure_overdue_grace_minutes: settings.departure_overdue_grace_minutes,
        arrival_overdue_threshold_minutes: settings.arrival_overdue_threshold_minutes,
        route_corridor_meters: settings.route_corridor_meters,
        stop_geofence_radius_meters: settings.stop_geofence_radius_meters,
        stop_dwell_seconds: settings.stop_dwell_seconds,
      },
    })
    setSavingSettings(false)
    if (res.error || res.data?.error) {
      toast.error(res.data?.message ?? res.data?.error ?? res.error?.message ?? 'Failed to save GPS settings')
    } else {
      toast.success('Operational thresholds saved')
    }
  }

  async function saveNotifPrefs() {
    if (!profile) return
    setSavingNotif(true)
    const rows = []
    for (const [alertType, channels] of Object.entries(notifPrefs)) {
      for (const [channel, enabled] of Object.entries(channels)) {
        rows.push({
          company_id: profile.company.id,
          member_id: profile.member.id,
          alert_type: alertType,
          channel,
          enabled,
        })
      }
    }
    const { error: upsertErr } = await supabase
      .from('notification_preferences')
      .upsert(rows, { onConflict: 'member_id,alert_type,channel' })
    setSavingNotif(false)
    if (upsertErr) toast.error(upsertErr.message)
    else toast.success('Notification preferences saved')
  }

  if (!canView) {
    return <PermissionDeniedState area="Company Settings" roleName={profile?.role.name} />
  }

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>
  if (error) return <ErrorState message={error} onRetry={load} />

  return (
    <div>
      <PageHeader title="Company Settings" subtitle="Company profile, operational GPS thresholds and notification channels" />
      <div className="max-w-3xl space-y-6">
        {/* Company Profile */}
        <div className="card p-6">
          <h2 className="text-base font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <Settings size={16} /> Company Profile
          </h2>
          <div className="space-y-4">
            <div>
              <label className="label">Company Name</label>
              <input
                className="input"
                value={company?.name ?? ''}
                onChange={e => setCompany(c => c ? { ...c, name: e.target.value } : c)}
                disabled={!canManage}
              />
            </div>
            <div>
              <label className="label">Timezone (IANA)</label>
              <input
                className="input"
                list="common-timezones"
                value={company?.timezone ?? ''}
                onChange={e => setCompany(c => c ? { ...c, timezone: e.target.value } : c)}
                disabled={!canManage}
                placeholder="Asia/Kolkata"
              />
              <datalist id="common-timezones">
                {COMMON_TIMEZONES.map(tz => <option key={tz} value={tz} />)}
              </datalist>
              <p className="text-xs text-gray-400 mt-1">
                Used for dashboard dates, trip timelines, and report exports.
              </p>
            </div>
          </div>
          {canManage && (
            <div className="mt-4 flex justify-end">
              <button className="btn-primary" onClick={saveCompany} disabled={savingProfile}>
                {savingProfile ? <LoadingSpinner size="sm" /> : null} Save Profile
              </button>
            </div>
          )}
        </div>

        {/* GPS & Operational Thresholds */}
        {settings && (
          <div className="card p-6">
            <h2 className="text-base font-semibold text-gray-900 mb-1">GPS Freshness &amp; Alert Thresholds</h2>
            <p className="text-xs text-gray-500 mb-4">
              Used server-side by the freshness engine and automated alert engine.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                ['Live Tolerance (seconds)', 'gps_live_tolerance_seconds', 'Target GPS interval (30s) plus tolerance. Within this age = Live.'],
                ['Delayed Grace (seconds)', 'gps_delayed_grace_seconds', 'Beyond Live tolerance but inside this grace = Delayed update.'],
                ['Stale Threshold (seconds)', 'gps_stale_threshold_seconds', 'Beyond this age = Stale / Last known location.'],
                ['Route Corridor (metres)', 'route_corridor_meters', 'Corridor tolerance before generating a route deviation alert.'],
                ['Stop Geofence Radius (metres)', 'stop_geofence_radius_meters', 'Radius for stop arrival/departure geofence detection.'],
                ['Stop Dwell (seconds)', 'stop_dwell_seconds', 'Minimum time inside geofence before recording stop arrival.'],
                ['Departure Grace (minutes)', 'departure_overdue_grace_minutes', 'Minutes past scheduled departure before overdue alert fires.'],
                ['Arrival Overdue (minutes)', 'arrival_overdue_threshold_minutes', 'Minutes past scheduled arrival before overdue alert fires.'],
              ].map(([label, key, hint]) => (
                <div key={key}>
                  <label className="label">{label}</label>
                  <input
                    type="number"
                    min={0}
                    className="input"
                    value={(settings as any)[key] ?? ''}
                    onChange={e => setSettings(s => s ? { ...s, [key]: parseInt(e.target.value, 10) || 0 } : s)}
                    disabled={!canManage}
                  />
                  <p className="text-xs text-gray-400 mt-0.5">{hint}</p>
                </div>
              ))}
            </div>
            {canManage && (
              <div className="mt-4 flex justify-end">
                <button className="btn-primary" onClick={saveSettings} disabled={savingSettings}>
                  {savingSettings ? <LoadingSpinner size="sm" /> : null} Save Operational Settings
                </button>
              </div>
            )}
          </div>
        )}

        {/* Notification Preferences */}
        <div className="card p-6">
          <h2 className="text-base font-semibold text-gray-900 mb-1 flex items-center gap-2">
            <Bell size={16} /> My Notification Preferences
          </h2>
          <p className="text-xs text-gray-500 mb-4">Choose which alert types you receive and through which channels.</p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className="text-left pb-2 text-gray-500 text-xs font-medium">Alert Type</th>
                  {CHANNELS.map(ch => (
                    <th key={ch} className="text-center pb-2 text-gray-500 text-xs font-medium capitalize w-20">{ch.replace('_', ' ')}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {ALERT_TYPES.map(at => (
                  <tr key={at.code}>
                    <td className="py-2.5 text-gray-700">{at.label}</td>
                    {CHANNELS.map(ch => {
                      const enabled = notifPrefs[at.code]?.[ch] ?? true
                      return (
                        <td key={ch} className="text-center py-2.5">
                          <button
                            type="button"
                            onClick={() => setNotifPrefs(prev => ({
                              ...prev,
                              [at.code]: { ...(prev[at.code] ?? {}), [ch]: !enabled },
                            }))}
                            className={`w-8 h-5 rounded-full transition-colors ${enabled ? 'bg-brand-600' : 'bg-gray-200'}`}
                            title={enabled ? 'Click to disable' : 'Click to enable'}
                            aria-label={`${at.label} ${ch}`}
                          >
                            <span className={`block w-3.5 h-3.5 rounded-full bg-white shadow transition-transform mx-auto ${enabled ? 'translate-x-1.5' : '-translate-x-1.5'}`} />
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex justify-end">
            <button className="btn-primary" onClick={saveNotifPrefs} disabled={savingNotif}>
              {savingNotif ? <LoadingSpinner size="sm" /> : <Bell size={14} />} Save Preferences
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
