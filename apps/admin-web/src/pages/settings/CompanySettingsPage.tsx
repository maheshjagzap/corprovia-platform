import { useEffect, useState } from 'react'
import { Settings } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Company, CompanySettings } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

export default function CompanySettingsPage() {
  const { profile, hasPermission, refreshProfile } = useAuth()
  const [company, setCompany] = useState<Company | null>(null)
  const [settings, setSettings] = useState<CompanySettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const canManage = hasPermission('company_settings', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const [cRes, sRes] = await Promise.all([
      supabase.from('companies').select('*').eq('id', profile!.company.id).single(),
      supabase.from('company_settings').select('*').eq('company_id', profile!.company.id).single(),
    ])
    setCompany(cRes.data)
    setSettings(sRes.data)
    setLoading(false)
  }

  async function saveCompany() {
    if (!company) return
    setSaving(true)
    const { error } = await supabase.from('companies').update({ name: company.name, timezone: company.timezone }).eq('id', company.id)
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
    }).eq('company_id', settings.company_id)
    if (error) toast.error(error.message)
    else toast.success('Settings saved')
    setSaving(false)
  }

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>

  return (
    <div>
      <PageHeader title="Company Settings" />
      <div className="max-w-2xl space-y-6">
        {/* Company profile */}
        <div className="card p-6">
          <h2 className="text-base font-semibold text-gray-900 mb-4 flex items-center gap-2"><Settings size={16} /> Company Profile</h2>
          <div className="space-y-4">
            <div><label className="label">Company Name</label><input className="input" value={company?.name ?? ''} onChange={e => setCompany(c => c ? { ...c, name: e.target.value } : c)} disabled={!canManage} /></div>
            <div><label className="label">Timezone (IANA)</label><input className="input" value={company?.timezone ?? ''} onChange={e => setCompany(c => c ? { ...c, timezone: e.target.value } : c)} disabled={!canManage} placeholder="Asia/Kolkata" /></div>
          </div>
          {canManage && <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={saveCompany} disabled={saving}>{saving ? <LoadingSpinner size="sm" /> : null} Save Profile</button></div>}
        </div>

        {/* GPS thresholds */}
        {settings && (
          <div className="card p-6">
            <h2 className="text-base font-semibold text-gray-900 mb-1">GPS Freshness Thresholds</h2>
            <p className="text-xs text-gray-500 mb-4">Tune after field testing. All values in seconds unless noted.</p>
            <div className="grid grid-cols-2 gap-4">
              {[
                ['GPS Live Tolerance (s)', 'gps_live_tolerance_seconds'],
                ['Delayed Grace (s)', 'gps_delayed_grace_seconds'],
                ['Stale Threshold (s)', 'gps_stale_threshold_seconds'],
                ['Route Corridor (m)', 'route_corridor_meters'],
                ['Stop Geofence Radius (m)', 'stop_geofence_radius_meters'],
                ['Departure Overdue Grace (min)', 'departure_overdue_grace_minutes'],
                ['Arrival Overdue Threshold (min)', 'arrival_overdue_threshold_minutes'],
              ].map(([label, key]) => (
                <div key={key}>
                  <label className="label">{label}</label>
                  <input type="number" className="input" value={(settings as any)[key] ?? ''} onChange={e => setSettings(s => s ? { ...s, [key]: parseInt(e.target.value) } : s)} disabled={!canManage} />
                </div>
              ))}
            </div>
            {canManage && <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={saveSettings} disabled={saving}>{saving ? <LoadingSpinner size="sm" /> : null} Save Settings</button></div>}
          </div>
        )}
      </div>
    </div>
  )
}
