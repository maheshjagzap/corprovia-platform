import { useEffect, useState } from 'react'
import { Settings, Bell, BellOff } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Company, CompanySettings } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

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

export default function CompanySettingsPage() {
  const { profile, hasPermission, refreshProfile } = useAuth()
  const [company, setCompany] = useState<Company | null>(null)
  const [settings, setSettings] = useState<CompanySettings | null>(null)
  const [notifPrefs, setNotifPrefs] = useState<Record<string, Record<string, boolean>>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savingNotif, setSavingNotif] = useState(false)
  const canManage = hasPermission('company_settings', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const [cRes, sRes, nRes] = await Promise.all([
      supabase.from('companies').select('*').eq('id', profile!.company.id).single(),
      supabase.from('company_settings').select('*').eq('company_id', profile!.company.id).single(),
      supabase.from('notification_preferences')
        .select('alert_type, channel, enabled')
        .eq('company_id', profile!.company.id)
        .eq('member_id', profile!.member.id),
    ])
    setCompany(cRes.data)
    setSettings(sRes.data)

    // Build preference map: { alert_type: { channel: enabled } }
    const prefs: Record<string, Record<string, boolean>> = {}
    for (const alertType of ALERT_TYPES) {
      prefs[alertType.code] = {}
      for (const ch of CHANNELS) prefs[alertType.code][ch] = true // default enabled
    }
    for (const p of nRes.data ?? []) {
      if (!prefs[p.alert_type]) prefs[p.alert_type] = {}
      prefs[p.alert_type][p.channel] = p.enabled
    }
    setNotifPrefs(prefs)
    setLoading(false)
  }

  async function saveCompany() {
    if (!company) return
    setSaving(true)
    const { error } = await supabase.from('companies')
      .update({ name: company.name, timezone: company.timezone })
      .eq('id', company.id)
    if (error) toast.error(error.message)
    else { toast.success('Company updated'); refreshProfile() }
    setSaving(false)
  }

  async function saveSettings() {
    if (!settings) return
    setSaving(true)
    const { error } = await supabase.from('company_settings').update({
      gps_live_tolerance_seconds: settings.gps_live_tolerance_seconds,
      gps_delayed_grace_seconds: settings.gps_delayed_grace_seconds,
      gps_stale_threshold_seconds: settings.gps_stale_threshold_seconds,
      departure_overdue_grace_minutes: settings.departure_overdue_grace_minutes,
      arrival_overdue_threshold_minutes: settings.arrival_overdue_threshold_minutes,
      route_corridor_meters: settings.route_corridor_meters,
      stop_geofence_radius_meters: settings.stop_geofence_radius_meters,
      stop_dwell_seconds: settings.stop_dwell_seconds,
    }).eq('company_id', settings.company_id)
    if (error) toast.error(error.message)
    else toast.success('GPS settings saved')
    setSaving(false)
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
    const { error } = await supabase.from('notification_preferences')
      .upsert(rows, { onConflict: 'member_id,alert_type,channel' })
    if (error) toast.error(error.message)
    else toast.success('Notification preferences saved')
    setSavingNotif(false)
  }

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>

  return (
    <div>
      <PageHeader title="Company Settings" />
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
                value={company?.timezone ?? ''}
                onChange={e => setCompany(c => c ? { ...c, timezone: e.target.value } : c)}
                disabled={!canManage}
                placeholder="Asia/Kolkata"
              />
              <p className="text-xs text-gray-400 mt-1">Used for dashboard dates and scheduled times. Example: Asia/Kolkata, Asia/Dubai, Europe/London</p>
            </div>
          </div>
          {canManage && (
            <div className="mt-4 flex justify-end">
              <button className="btn-primary" onClick={saveCompany} disabled={saving}>
                {saving ? <LoadingSpinner size="sm" /> : null} Save Profile
              </button>
            </div>
          )}
        </div>

        {/* GPS Thresholds */}
        {settings && (
          <div className="card p-6">
            <h2 className="text-base font-semibold text-gray-900 mb-1">GPS Freshness Thresholds</h2>
            <p className="text-xs text-gray-500 mb-4">
              Controls when a vehicle position is shown as Live, Delayed, or Stale. Tune after field testing.
            </p>
            <div className="grid grid-cols-2 gap-4">
              {[
                ['Live Tolerance (seconds)', 'gps_live_tolerance_seconds', 'Target GPS interval (30s) plus tolerance. Position within this age = Live.'],
                ['Delayed Grace (seconds)', 'gps_delayed_grace_seconds', 'Beyond Live tolerance but within this grace = Delayed update.'],
                ['Stale Threshold (seconds)', 'gps_stale_threshold_seconds', 'Beyond this age = Stale / Last known location.'],
                ['Route Corridor (metres)', 'route_corridor_meters', 'Vehicle must be outside this distance for a route deviation alert.'],
                ['Stop Geofence Radius (metres)', 'stop_geofence_radius_meters', 'Radius for stop arrival/departure detection.'],
                ['Stop Dwell (seconds)', 'stop_dwell_seconds', 'Time inside geofence before a stop event is recorded.'],
                ['Departure Grace (minutes)', 'departure_overdue_grace_minutes', 'Minutes after scheduled departure before an overdue alert fires.'],
                ['Arrival Overdue (minutes)', 'arrival_overdue_threshold_minutes', 'Minutes after expected arrival before an overdue alert fires.'],
              ].map(([label, key, hint]) => (
                <div key={key as string}>
                  <label className="label">{label as string}</label>
                  <input
                    type="number"
                    className="input"
                    value={(settings as any)[key as string] ?? ''}
                    onChange={e => setSettings(s => s ? { ...s, [key as string]: parseInt(e.target.value) || 0 } : s)}
                    disabled={!canManage}
                  />
                  <p className="text-xs text-gray-400 mt-0.5">{hint as string}</p>
                </div>
              ))}
            </div>
            {canManage && (
              <div className="mt-4 flex justify-end">
                <button className="btn-primary" onClick={saveSettings} disabled={saving}>
                  {saving ? <LoadingSpinner size="sm" /> : null} Save GPS Settings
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
                            onClick={() => setNotifPrefs(prev => ({
                              ...prev,
                              [at.code]: { ...(prev[at.code] ?? {}), [ch]: !enabled },
                            }))}
                            className={`w-8 h-5 rounded-full transition-colors ${enabled ? 'bg-brand-600' : 'bg-gray-200'}`}
                            title={enabled ? 'Click to disable' : 'Click to enable'}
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
