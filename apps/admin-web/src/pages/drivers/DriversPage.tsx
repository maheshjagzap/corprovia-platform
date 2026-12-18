import { useEffect, useState, useCallback, useMemo } from 'react'
import {
  Plus, Search, User as UserIcon, Edit2, AlertTriangle, X, RefreshCw,
  Send, Copy, CheckCircle, Link2, Unlink, XCircle, Calendar, Truck, Clock,
  ExternalLink, ShieldAlert,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Role } from '@/lib/types'
import { dateKeyInTimeZone, formatDateTimeInZone, formatTimeInZone } from '@/lib/time'
import {
  getLicenseWarning,
  normalizeDigits,
  ONBOARDING_META,
  type DriverAssignmentItem,
  type DriverInvitationMatch,
  type DriverListRow,
  type DriverRecentEvent,
  type OnboardingState,
} from '@/features/drivers/types'
import PageHeader from '@/components/ui/PageHeader'
import StatCard from '@/components/ui/StatCard'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'
import { formatDistanceToNow } from 'date-fns'

type DriverForm = {
  name: string
  phone: string
  email: string
  license_number: string
  license_expiry: string
  status: 'active' | 'inactive' | 'on_leave'
  notes: string
}

const blankForm: DriverForm = {
  name: '',
  phone: '',
  email: '',
  license_number: '',
  license_expiry: '',
  status: 'active',
  notes: '',
}

type DetailTab = 'assignments' | 'events' | 'onboarding'

interface DriverDetailBundle {
  currentAssignment: DriverAssignmentItem | null
  upcomingAssignments: DriverAssignmentItem[]
  historicalAssignments: DriverAssignmentItem[]
  recentEvents: DriverRecentEvent[]
}

export default function DriversPage() {
  const { profile, hasPermission } = useAuth()
  const navigate = useNavigate()
  const tz = profile?.company.timezone ?? 'UTC'

  const canView = hasPermission('drivers', 'view')
  const canManage = hasPermission('drivers', 'manage')
  const canManageInvites = hasPermission('admin_users', 'manage')
  const canViewTrips = hasPermission('trips', 'view')

  const [drivers, setDrivers] = useState<DriverListRow[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'on_leave' | 'inactive'>('')
  const [onboardingFilter, setOnboardingFilter] = useState<'' | OnboardingState>('')

  // Add / Edit modal
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<DriverListRow | null>(null)
  const [form, setForm] = useState<DriverForm>(blankForm)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Driver onboarding / invitation modal
  const [inviteDriver, setInviteDriver] = useState<DriverListRow | null>(null)
  const [inviteChannel, setInviteChannel] = useState<'mobile' | 'email'>('mobile')
  const [inviteContact, setInviteContact] = useState('')
  const [inviteRoleKey, setInviteRoleKey] = useState('operations_staff')
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [inviting, setInviting] = useState(false)
  const [issuedToken, setIssuedToken] = useState<string | null>(null)

  // Driver detail panel
  const [selectedDriver, setSelectedDriver] = useState<DriverListRow | null>(null)
  const [detailTab, setDetailTab] = useState<DetailTab>('assignments')
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailBundle, setDetailBundle] = useState<DriverDetailBundle | null>(null)

  const todayStr = useMemo(() => dateKeyInTimeZone(new Date(), tz), [tz])
  const soonStr = useMemo(() => {
    const d = new Date(Date.now() + 30 * 86_400_000)
    return dateKeyInTimeZone(d, tz)
  }, [tz])

  const load = useCallback(async () => {
    if (!profile || !canView) return
    setLoading(true)
    setError(null)
    try {
      const companyId = profile.company.id
      const [drvRes, assignRes, invRes, rolesRes] = await Promise.all([
        supabase.from('drivers').select('*').eq('company_id', companyId).order('name'),
        supabase
          .from('trip_assignments')
          .select(`
            id, status, assigned_at, driver_id, vehicle_id,
            vehicles(id, registration, fleet_number, vehicle_type),
            trips!inner(id, status, trip_type, shift_name, scheduled_departure_at, scheduled_arrival_at, routes(name, code))
          `)
          .eq('company_id', companyId)
          .eq('status', 'active'),
        supabase
          .from('invitations_with_status')
          .select('id, email, mobile, status, expires_at, created_at, accepted_at, accepted_by, roles(name)')
          .eq('company_id', companyId)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase.from('roles').select('*').order('name'),
      ])

      const firstErr = drvRes.error || assignRes.error || invRes.error || rolesRes.error
      if (firstErr) throw new Error(firstErr.message)

      const roleList = (rolesRes.data ?? []) as Role[]
      setRoles(roleList)

      // Map invitations for matching by phone digits or lowercased email
      const invitations = ((invRes.data ?? []) as any[]).map(inv => ({
        id: inv.id,
        email: inv.email,
        mobile: inv.mobile,
        status: inv.status ?? 'pending',
        expires_at: inv.expires_at,
        created_at: inv.created_at,
        accepted_at: inv.accepted_at,
        accepted_by: inv.accepted_by,
        role_name: inv.roles?.name ?? null,
      })) as DriverInvitationMatch[]

      const assignmentsByDriver = new Map<string, DriverAssignmentItem[]>()
      for (const raw of (assignRes.data ?? []) as any[]) {
        const trip = Array.isArray(raw.trips) ? raw.trips[0] : raw.trips
        const veh = Array.isArray(raw.vehicles) ? raw.vehicles[0] : raw.vehicles
        if (!trip || !veh || ['completed', 'cancelled'].includes(trip.status)) continue

        const item: DriverAssignmentItem = {
          assignment_id: raw.id,
          assignment_status: raw.status,
          assigned_at: raw.assigned_at,
          trip_id: trip.id,
          trip_status: trip.status,
          trip_type: trip.trip_type,
          shift_name: trip.shift_name,
          scheduled_departure_at: trip.scheduled_departure_at,
          scheduled_arrival_at: trip.scheduled_arrival_at,
          actual_departure_at: null,
          actual_arrival_at: null,
          route_name: trip.routes?.name ?? null,
          route_code: trip.routes?.code ?? null,
          vehicle_id: veh.id,
          vehicle_registration: veh.registration,
          vehicle_fleet_number: veh.fleet_number,
          vehicle_type: veh.vehicle_type,
        }
        const list = assignmentsByDriver.get(raw.driver_id) ?? []
        list.push(item)
        assignmentsByDriver.set(raw.driver_id, list)
      }

      const rows: DriverListRow[] = (drvRes.data ?? []).map(d => {
        const drvAssigns = (assignmentsByDriver.get(d.id) ?? []).sort((a, b) => {
          const rank = (s: string) => (s === 'in_progress' ? 0 : s === 'arrived' ? 1 : 2)
          const rDiff = rank(a.trip_status) - rank(b.trip_status)
          if (rDiff !== 0) return rDiff
          return (
            (a.scheduled_departure_at ? Date.parse(a.scheduled_departure_at) : Infinity) -
            (b.scheduled_departure_at ? Date.parse(b.scheduled_departure_at) : Infinity)
          )
        })

        const phoneDigits = normalizeDigits(d.phone)
        const emailLower = (d.email ?? '').trim().toLowerCase()
        const matchingInvite =
          invitations.find(inv => {
            if (d.user_id && inv.accepted_by === d.user_id) return true
            if (phoneDigits && inv.mobile && normalizeDigits(inv.mobile) === phoneDigits) return true
            if (emailLower && inv.email && inv.email.trim().toLowerCase() === emailLower) return true
            return false
          }) ?? null

        let onboardingState: OnboardingState = 'not_invited'
        if (d.user_id) {
          onboardingState = 'linked'
        } else if (matchingInvite) {
          if (matchingInvite.status === 'accepted' && matchingInvite.accepted_by) onboardingState = 'ready_to_link'
          else if (matchingInvite.status === 'pending') onboardingState = 'pending'
          else if (matchingInvite.status === 'expired') onboardingState = 'expired'
          else if (matchingInvite.status === 'revoked') onboardingState = 'revoked'
        }

        const primaryAssignment = drvAssigns[0] ?? null
        const upcomingCount = drvAssigns.filter(a => a.trip_status !== 'in_progress').length

        return {
          ...d,
          onboardingState,
          latestInvitation: matchingInvite,
          currentAssignment: primaryAssignment,
          upcomingCount,
          licenseWarning: getLicenseWarning(d.license_expiry, todayStr, soonStr),
        }
      })

      setDrivers(rows)
      setSelectedDriver(prev => (prev ? rows.find(r => r.id === prev.id) ?? null : null))
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load drivers')
    } finally {
      setLoading(false)
    }
  }, [profile, canView, todayStr, soonStr])

  useEffect(() => {
    if (profile && canView) load()
  }, [profile, canView, load])

  const loadDriverDetail = useCallback(async (driver: DriverListRow) => {
    if (!profile) return
    setSelectedDriver(driver)
    setDetailLoading(true)
    setDetailBundle(null)
    try {
      const companyId = profile.company.id
      const { data: assignRows, error: aErr } = await supabase
        .from('trip_assignments')
        .select(`
          id, status, assigned_at,
          vehicles(id, registration, fleet_number, vehicle_type),
          trips!inner(
            id, status, trip_type, shift_name, scheduled_departure_at, scheduled_arrival_at,
            routes(name, code),
            trip_events(id, trip_id, event_type, event_source, occurred_at, notes)
          )
        `)
        .eq('company_id', companyId)
        .eq('driver_id', driver.id)
        .order('assigned_at', { ascending: false })
        .limit(100)

      if (aErr) throw new Error(aErr.message)

      const mapped: DriverAssignmentItem[] = []
      const recentEvents: DriverRecentEvent[] = []

      for (const raw of (assignRows ?? []) as any[]) {
        const trip = Array.isArray(raw.trips) ? raw.trips[0] : raw.trips
        const veh = Array.isArray(raw.vehicles) ? raw.vehicles[0] : raw.vehicles
        if (!trip || !veh) continue
        const events = Array.isArray(trip.trip_events) ? trip.trip_events : []
        const depEv = events.find((e: any) => e.event_type === 'departure')
        const arrEv = events.find((e: any) => e.event_type === 'arrival')

        for (const ev of events) {
          recentEvents.push({
            id: ev.id,
            trip_id: trip.id,
            event_type: ev.event_type,
            event_source: ev.event_source,
            occurred_at: ev.occurred_at,
            notes: ev.notes,
            route_name: trip.routes?.name ?? null,
          })
        }

        mapped.push({
          assignment_id: raw.id,
          assignment_status: raw.status,
          assigned_at: raw.assigned_at,
          trip_id: trip.id,
          trip_status: trip.status,
          trip_type: trip.trip_type,
          shift_name: trip.shift_name,
          scheduled_departure_at: trip.scheduled_departure_at,
          scheduled_arrival_at: trip.scheduled_arrival_at,
          actual_departure_at: depEv?.occurred_at ?? null,
          actual_arrival_at: arrEv?.occurred_at ?? null,
          route_name: trip.routes?.name ?? null,
          route_code: trip.routes?.code ?? null,
          vehicle_id: veh.id,
          vehicle_registration: veh.registration,
          vehicle_fleet_number: veh.fleet_number,
          vehicle_type: veh.vehicle_type,
        })
      }

      recentEvents.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))

      const currentAssignment =
        mapped.find(a => a.assignment_status === 'active' && a.trip_status === 'in_progress') ??
        mapped.find(a => a.assignment_status === 'active' && !['completed', 'cancelled'].includes(a.trip_status)) ??
        null

      const upcomingAssignments = mapped.filter(
        a =>
          a.assignment_status === 'active' &&
          a.assignment_id !== currentAssignment?.assignment_id &&
          ['draft', 'scheduled', 'assigned', 'awaiting_departure'].includes(a.trip_status),
      )

      const historicalAssignments = mapped.filter(
        a =>
          a.assignment_status !== 'active' ||
          ['arrived', 'completed', 'cancelled'].includes(a.trip_status),
      )

      setDetailBundle({
        currentAssignment,
        upcomingAssignments,
        historicalAssignments,
        recentEvents: recentEvents.slice(0, 30),
      })
    } catch (err: any) {
      toast.error(err?.message ?? 'Failed to load driver details')
    } finally {
      setDetailLoading(false)
    }
  }, [profile])

  function openCreate() {
    setEditing(null)
    setForm(blankForm)
    setFormError(null)
    setShowModal(true)
  }

  function openEdit(d: DriverListRow) {
    setEditing(d)
    setForm({
      name: d.name,
      phone: d.phone ?? '',
      email: d.email ?? '',
      license_number: d.license_number ?? '',
      license_expiry: d.license_expiry ?? '',
      status: d.status as 'active' | 'inactive' | 'on_leave',
      notes: d.notes ?? '',
    })
    setFormError(null)
    setShowModal(true)
  }

  async function saveDriver() {
    if (!profile) return
    setFormError(null)
    if (!form.name.trim()) {
      setFormError('Driver full name is required.')
      return
    }
    if (editing && form.status !== 'active' && editing.currentAssignment?.trip_status === 'in_progress') {
      setFormError(
        `Cannot set ${editing.name} to ${form.status} while assigned to an in-progress trip.`,
      )
      return
    }

    setSaving(true)
    const payload = {
      company_id: profile.company.id,
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim().toLowerCase() || null,
      license_number: form.license_number.trim() || null,
      license_expiry: form.license_expiry || null,
      status: form.status,
      notes: form.notes.trim() || null,
    }

    const { error: saveErr } = editing
      ? await supabase.from('drivers').update(payload).eq('id', editing.id)
      : await supabase.from('drivers').insert(payload)

    setSaving(false)
    if (saveErr) {
      setFormError(saveErr.message)
    } else {
      toast.success(editing ? 'Driver profile updated (audited)' : 'Driver added (audited)')
      setShowModal(false)
      load()
    }
  }

  function openInviteModal(d: DriverListRow) {
    setInviteDriver(d)
    const hasPhone = Boolean(d.phone?.trim())
    setInviteChannel(hasPhone ? 'mobile' : 'email')
    setInviteContact(hasPhone ? d.phone ?? '' : d.email ?? '')
    setInviteRoleKey(roles.some(r => r.key === 'operations_staff') ? 'operations_staff' : (roles[0]?.key ?? 'operations_staff'))
    setInviteError(null)
    setIssuedToken(null)
  }

  async function sendDriverInvitation() {
    if (!profile || !inviteDriver) return
    setInviteError(null)
    const contact = inviteContact.trim()
    if (!contact) {
      setInviteError(`Please provide a valid ${inviteChannel === 'mobile' ? 'mobile number' : 'email address'}.`)
      return
    }

    setInviting(true)
    const res = await supabase.functions.invoke('admin-invitations', {
      body: {
        action: 'create',
        company_id: profile.company.id,
        mobile: inviteChannel === 'mobile' ? contact : undefined,
        email: inviteChannel === 'email' ? contact.toLowerCase() : undefined,
        role_key: inviteRoleKey,
      },
    })
    setInviting(false)

    if (res.error || res.data?.error) {
      const errCode = res.data?.error ?? res.error?.message
      const friendly: Record<string, string> = {
        open_invitation_exists: 'An open invitation already exists for this phone or email. Revoke it first to reissue.',
        already_member: 'This contact is already an active member account.',
        permission_denied: 'Creating onboarding invitations requires admin_users manage permission.',
      }
      setInviteError(friendly[errCode] ?? errCode ?? 'Failed to create onboarding invitation')
      return
    }

    setIssuedToken(res.data?.invite_token ?? null)
    toast.success('Driver onboarding invitation created')
    load()
  }

  async function revokeDriverInvitation(invitationId: string) {
    if (!confirm('Revoke this pending onboarding invitation?')) return
    const res = await supabase.functions.invoke('admin-invitations', {
      body: { action: 'revoke', invitation_id: invitationId, reason: 'Revoked from Driver Management' },
    })
    if (res.error || res.data?.error) {
      toast.error(res.data?.error ?? res.error?.message ?? 'Failed to revoke invitation')
    } else {
      toast.success('Invitation revoked')
      load()
    }
  }

  async function linkVerifiedAccount(driver: DriverListRow, userId: string) {
    const { error: linkErr } = await supabase
      .from('drivers')
      .update({ user_id: userId })
      .eq('id', driver.id)
    if (linkErr) {
      toast.error(
        linkErr.code === '23505'
          ? 'This verified user account is already linked to another driver in this company.'
          : linkErr.message,
      )
    } else {
      toast.success(`Linked verified account to ${driver.name}`)
      load()
    }
  }

  async function unlinkAccount(driver: DriverListRow) {
    if (!confirm(`Unlink the Driver App account from ${driver.name}?`)) return
    const { error: err } = await supabase
      .from('drivers')
      .update({ user_id: null })
      .eq('id', driver.id)
    if (err) toast.error(err.message)
    else {
      toast.success('Driver account unlinked')
      load()
    }
  }

  function copyInviteLink(token: string) {
    const url = `${window.location.origin}/accept-invite?token=${token}`
    navigator.clipboard.writeText(url)
    toast.success('Onboarding link copied to clipboard')
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return drivers.filter(d => {
      if (statusFilter && d.status !== statusFilter) return false
      if (onboardingFilter && d.onboardingState !== onboardingFilter) return false
      if (!q) return true
      return (
        d.name.toLowerCase().includes(q) ||
        (d.phone ?? '').toLowerCase().includes(q) ||
        (d.email ?? '').toLowerCase().includes(q) ||
        (d.license_number ?? '').toLowerCase().includes(q) ||
        (d.currentAssignment?.vehicle_registration ?? '').toLowerCase().includes(q)
      )
    })
  }, [drivers, search, statusFilter, onboardingFilter])

  if (!canView) {
    return <PermissionDeniedState area="Drivers" roleName={profile?.role.name} />
  }

  const linkedCount = drivers.filter(d => d.onboardingState === 'linked').length
  const pendingInviteCount = drivers.filter(
    d => d.onboardingState === 'pending' || d.onboardingState === 'ready_to_link',
  ).length
  const docWarningCount = drivers.filter(d => d.licenseWarning !== null).length
  const onTripCount = drivers.filter(d => d.currentAssignment?.trip_status === 'in_progress').length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Driver Management"
        subtitle={`${filtered.length} of ${drivers.length} drivers · Per-shift vehicle assignments`}
        actions={(
          <div className="flex items-center gap-2">
            <button onClick={load} className="btn-secondary py-2 px-3 text-xs">
              <RefreshCw size={13} /> Refresh
            </button>
            {canManage && (
              <button className="btn-primary" onClick={openCreate}>
                <Plus size={16} /> Add Driver
              </button>
            )}
          </div>
        )}
      />

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Drivers" value={drivers.length} icon={<UserIcon size={20} />} color="blue" />
        <StatCard label="On Active Trips" value={onTripCount} icon={<Truck size={20} />} color="green" />
        <StatCard
          label="App Linked / Pending"
          value={`${linkedCount} / ${pendingInviteCount}`}
          icon={<CheckCircle size={20} />}
          color="blue"
        />
        <StatCard
          label="License Expiry Warnings"
          value={docWarningCount}
          icon={<AlertTriangle size={20} />}
          color={docWarningCount > 0 ? 'yellow' : 'gray'}
        />
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="flex flex-col xl:flex-row gap-6">
          {/* 1. Driver List */}
          <div className={`card flex flex-col ${selectedDriver ? 'flex-1 min-w-0' : 'w-full'}`}>
            <div className="p-4 border-b border-gray-100 flex flex-wrap gap-2.5 items-center">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  className="input pl-9 py-1.5 text-sm"
                  placeholder="Search name, phone, license, vehicle…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              <select className="input w-auto py-1.5 text-sm" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)}>
                <option value="">All op. statuses</option>
                <option value="active">Active</option>
                <option value="on_leave">On leave</option>
                <option value="inactive">Inactive</option>
              </select>
              <select className="input w-auto py-1.5 text-sm" value={onboardingFilter} onChange={e => setOnboardingFilter(e.target.value as any)}>
                <option value="">All onboarding states</option>
                {Object.entries(ONBOARDING_META).map(([k, m]) => (
                  <option key={k} value={k}>{m.label}</option>
                ))}
              </select>
            </div>

            {loading ? (
              <div className="flex justify-center py-16"><LoadingSpinner /></div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<UserIcon size={48} />}
                title="No drivers found"
                description={drivers.length === 0 ? 'Add drivers to onboard them and assign them to shifts and trips.' : 'No drivers match your active filters.'}
                action={canManage && drivers.length === 0 ? <button className="btn-primary" onClick={openCreate}><Plus size={16} /> Add Driver</button> : undefined}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-3 py-3 text-left">Name</th>
                      <th className="px-3 py-3 text-left">Phone / Email</th>
                      <th className="px-3 py-3 text-left">Onboarding</th>
                      <th className="px-3 py-3 text-left">License &amp; Expiry</th>
                      <th className="px-3 py-3 text-left">Status</th>
                      <th className="px-3 py-3 text-left">Current Vehicle</th>
                      <th className="px-3 py-3 text-left">Current Trip / Shift</th>
                      <th className="px-3 py-3 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filtered.map(d => {
                      const onb = ONBOARDING_META[d.onboardingState]
                      const isSel = selectedDriver?.id === d.id
                      return (
                        <tr
                          key={d.id}
                          onClick={() => loadDriverDetail(d)}
                          className={`hover:bg-gray-50 cursor-pointer ${isSel ? 'bg-blue-50' : ''}`}
                        >
                          <td className="px-3 py-3 font-semibold text-sm text-gray-900 whitespace-nowrap">
                            {d.name}
                          </td>
                          <td className="px-3 py-3 text-gray-600 whitespace-nowrap">
                            <p>{d.phone ?? '—'}</p>
                            {d.email && <p className="text-[11px] text-gray-400">{d.email}</p>}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={onb.badgeClass}>{onb.label}</span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <p className="font-mono text-gray-800">{d.license_number ?? '—'}</p>
                            {d.license_expiry ? (
                              <p
                                className={`text-[11px] inline-flex items-center gap-1 ${
                                  d.licenseWarning === 'expired'
                                    ? 'text-red-600 font-semibold'
                                    : d.licenseWarning === 'expiring_soon'
                                    ? 'text-amber-600 font-medium'
                                    : 'text-gray-400'
                                }`}
                              >
                                {d.licenseWarning && <AlertTriangle size={11} />}
                                {d.license_expiry}
                                {d.licenseWarning === 'expired'
                                  ? ' (Expired)'
                                  : d.licenseWarning === 'expiring_soon'
                                  ? ' (Expiring soon)'
                                  : ''}
                              </p>
                            ) : (
                              <p className="text-[11px] text-gray-400">No expiry</p>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span
                              className={
                                d.status === 'active'
                                  ? 'badge-active'
                                  : d.status === 'on_leave'
                                  ? 'badge-warning'
                                  : 'badge-inactive'
                              }
                            >
                              {d.status.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {d.currentAssignment ? (
                              <span className="font-mono font-medium text-gray-900">
                                {d.currentAssignment.vehicle_registration}
                              </span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {d.currentAssignment ? (
                              <div>
                                <p className="font-medium text-gray-800">
                                  {d.currentAssignment.route_name ?? 'Ad-hoc Trip'}
                                </p>
                                <p className="text-[11px] text-gray-500 capitalize">
                                  {d.currentAssignment.shift_name ? `${d.currentAssignment.shift_name} · ` : ''}
                                  {d.currentAssignment.trip_status.replace(/_/g, ' ')}
                                </p>
                              </div>
                            ) : (
                              <span className="text-gray-400">Unassigned</span>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center gap-1.5">
                              {canManage && (
                                <button
                                  onClick={() => openEdit(d)}
                                  className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                                  title="Edit driver"
                                >
                                  <Edit2 size={14} />
                                </button>
                              )}
                              {canManage && d.onboardingState === 'ready_to_link' && d.latestInvitation?.accepted_by && (
                                <button
                                  onClick={() => linkVerifiedAccount(d, d.latestInvitation!.accepted_by!)}
                                  className="btn-primary py-1 px-2 text-[11px]"
                                >
                                  <Link2 size={11} /> Link Account
                                </button>
                              )}
                              {canManageInvites && !d.user_id && d.onboardingState !== 'ready_to_link' && (
                                <button
                                  onClick={() => openInviteModal(d)}
                                  className="btn-secondary py-1 px-2 text-[11px]"
                                  title="Start invitation / OTP onboarding"
                                >
                                  <Send size={11} /> {d.onboardingState === 'pending' ? 'Reissue' : 'Onboard'}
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

          {/* 4. Driver Detail Panel */}
          {selectedDriver && (
            <div className="card w-full xl:w-[460px] shrink-0 flex flex-col overflow-hidden max-h-[820px]">
              <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-bold text-gray-900">{selectedDriver.name}</h2>
                    <span className={ONBOARDING_META[selectedDriver.onboardingState].badgeClass}>
                      {ONBOARDING_META[selectedDriver.onboardingState].label}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {selectedDriver.phone ?? 'No phone'}
                    {selectedDriver.email ? ` · ${selectedDriver.email}` : ''}
                  </p>
                </div>
                <button onClick={() => setSelectedDriver(null)} className="text-gray-400 hover:text-gray-600 p-1">
                  <X size={18} />
                </button>
              </div>

              {/* License Expiry Warning Banner (warning only, does not block) */}
              {selectedDriver.licenseWarning && (
                <div
                  className={`px-4 py-2.5 border-b text-xs flex items-start gap-2 ${
                    selectedDriver.licenseWarning === 'expired'
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>
                    {selectedDriver.licenseWarning === 'expired'
                      ? `Driving license (${selectedDriver.license_number ?? 'on record'}) expired on ${selectedDriver.license_expiry}. Renew documentation promptly.`
                      : `Driving license expires soon on ${selectedDriver.license_expiry}.`}
                  </span>
                </div>
              )}

              <div className="px-4 border-b border-gray-100 flex gap-4 text-xs font-medium overflow-x-auto shrink-0">
                {([
                  { id: 'assignments', label: 'Trips & Vehicles' },
                  { id: 'events', label: 'Recent Events' },
                  { id: 'onboarding', label: 'Account & Onboarding' },
                ] as const).map(t => (
                  <button
                    key={t.id}
                    onClick={() => setDetailTab(t.id)}
                    className={`py-2.5 border-b-2 whitespace-nowrap transition ${
                      detailTab === t.id
                        ? 'border-brand-600 text-brand-600'
                        : 'border-transparent text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-4 text-xs space-y-4">
                {detailLoading || !detailBundle ? (
                  <div className="flex justify-center py-10"><LoadingSpinner /></div>
                ) : (
                  <>
                    {detailTab === 'assignments' && (
                      <>
                        {/* Current Trip & Assigned Vehicle */}
                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5">
                            Current Trip &amp; Assigned Vehicle
                          </p>
                          {detailBundle.currentAssignment ? (
                            <div className="p-3 bg-blue-50/70 border border-blue-100 rounded-lg space-y-1">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-gray-900">
                                  {detailBundle.currentAssignment.route_name ?? 'Ad-hoc Trip'}
                                </span>
                                <span className="badge-info capitalize">
                                  {detailBundle.currentAssignment.trip_status.replace(/_/g, ' ')}
                                </span>
                              </div>
                              <p className="text-gray-800 font-mono">
                                🚌 {detailBundle.currentAssignment.vehicle_registration}
                                <span className="font-sans text-gray-500 ml-1.5 capitalize">
                                  ({detailBundle.currentAssignment.vehicle_type})
                                </span>
                              </p>
                              <p className="text-gray-600">
                                Shift: {detailBundle.currentAssignment.shift_name ?? '—'} ·{' '}
                                {formatDateTimeInZone(detailBundle.currentAssignment.scheduled_departure_at, tz)}
                              </p>
                              {canViewTrips && (
                                <button
                                  onClick={() => navigate(`/trips?tripId=${detailBundle.currentAssignment!.trip_id}`)}
                                  className="text-brand-600 hover:underline inline-flex items-center gap-1 pt-0.5"
                                >
                                  Open trip <ExternalLink size={11} />
                                </button>
                              )}
                            </div>
                          ) : (
                            <p className="text-gray-400">No active trip assigned right now.</p>
                          )}
                        </div>

                        {/* Upcoming Trips */}
                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5 flex items-center gap-1">
                            <Calendar size={12} /> Upcoming Trips ({detailBundle.upcomingAssignments.length})
                          </p>
                          {detailBundle.upcomingAssignments.length === 0 ? (
                            <p className="text-gray-400">No upcoming shift assignments.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {detailBundle.upcomingAssignments.map(a => (
                                <div key={a.assignment_id} className="p-2.5 bg-gray-50 rounded-lg flex items-center justify-between gap-2">
                                  <div>
                                    <p className="font-medium text-gray-900">
                                      {a.route_name ?? 'Ad-hoc Trip'}{a.shift_name ? ` · ${a.shift_name}` : ''}
                                    </p>
                                    <p className="text-gray-500">
                                      <span className="font-mono">{a.vehicle_registration}</span> ·{' '}
                                      {formatDateTimeInZone(a.scheduled_departure_at, tz)}
                                    </p>
                                  </div>
                                  {canViewTrips && (
                                    <button onClick={() => navigate(`/trips?tripId=${a.trip_id}`)} className="text-brand-600 hover:underline">
                                      Trip
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Historical Assignments (multi-vehicle across shifts) */}
                        <div>
                          <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-1.5">
                            Historical Assignments ({detailBundle.historicalAssignments.length})
                          </p>
                          {detailBundle.historicalAssignments.length === 0 ? (
                            <p className="text-gray-400">No historical assignments recorded.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {detailBundle.historicalAssignments.slice(0, 20).map(a => (
                                <div key={a.assignment_id} className="p-2.5 bg-gray-50 rounded-lg space-y-0.5">
                                  <div className="flex items-center justify-between">
                                    <span className="font-medium text-gray-900">
                                      {a.route_name ?? 'Ad-hoc'}{a.shift_name ? ` (${a.shift_name})` : ''}
                                    </span>
                                    <span className="badge-inactive capitalize">{a.trip_status.replace(/_/g, ' ')}</span>
                                  </div>
                                  <p className="text-gray-600">
                                    Vehicle: <span className="font-mono">{a.vehicle_registration}</span> ·{' '}
                                    {formatDateTimeInZone(a.scheduled_departure_at, tz)}
                                  </p>
                                  {(a.actual_departure_at || a.actual_arrival_at) && (
                                    <p className="text-gray-500">
                                      Actual: {formatTimeInZone(a.actual_departure_at, tz)} → {formatTimeInZone(a.actual_arrival_at, tz)}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {detailTab === 'events' && (
                      <div>
                        <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] mb-2 flex items-center gap-1">
                          <Clock size={12} /> Recent Trip Events ({detailBundle.recentEvents.length})
                        </p>
                        {detailBundle.recentEvents.length === 0 ? (
                          <p className="text-gray-400">No trip events recorded for this driver yet.</p>
                        ) : (
                          <div className="space-y-2">
                            {detailBundle.recentEvents.map(ev => (
                              <div key={ev.id} className="p-2.5 bg-gray-50 rounded-lg flex items-start justify-between gap-2">
                                <div>
                                  <p className="font-semibold text-gray-900 capitalize">
                                    {ev.event_type.replace(/_/g, ' ')}
                                  </p>
                                  <p className="text-gray-500">
                                    {ev.route_name ?? 'Trip'} · via {ev.event_source.replace(/_/g, ' ')}
                                  </p>
                                  {ev.notes && <p className="text-gray-600 italic mt-0.5">"{ev.notes}"</p>}
                                </div>
                                <span className="text-gray-400 shrink-0">{formatDateTimeInZone(ev.occurred_at, tz)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {detailTab === 'onboarding' && (
                      <div className="space-y-3">
                        <div className="p-3 bg-gray-50 rounded-lg space-y-1.5">
                          <p className="font-semibold text-gray-700">Driver App Account Association</p>
                          {selectedDriver.user_id ? (
                            <>
                              <p className="text-green-700 font-medium flex items-center gap-1">
                                <CheckCircle size={13} /> Verified account linked
                              </p>
                              <p className="font-mono text-[11px] text-gray-500 break-all">
                                Auth User ID: {selectedDriver.user_id}
                              </p>
                              {canManage && (
                                <button onClick={() => unlinkAccount(selectedDriver)} className="btn-secondary py-1 px-2.5 text-xs mt-1">
                                  <Unlink size={12} /> Unlink Account
                                </button>
                              )}
                            </>
                          ) : selectedDriver.onboardingState === 'ready_to_link' && selectedDriver.latestInvitation?.accepted_by ? (
                            <>
                              <p className="text-blue-700 font-medium">
                                Driver verified identity and accepted invitation. Ready to link account.
                              </p>
                              {canManage && (
                                <button
                                  onClick={() => linkVerifiedAccount(selectedDriver, selectedDriver.latestInvitation!.accepted_by!)}
                                  className="btn-primary py-1.5 px-3 text-xs mt-1"
                                >
                                  <Link2 size={13} /> Link Verified Account
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              <p className="text-gray-600">
                                {selectedDriver.latestInvitation
                                  ? `Latest invitation (${selectedDriver.latestInvitation.mobile ?? selectedDriver.latestInvitation.email}) is ${selectedDriver.latestInvitation.status}.`
                                  : 'No Driver App account or invitation linked yet.'}
                              </p>
                              {selectedDriver.latestInvitation?.status === 'pending' && (
                                <p className="text-gray-400">
                                  Expires {formatDistanceToNow(new Date(selectedDriver.latestInvitation.expires_at), { addSuffix: true })}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-2 pt-1">
                                {canManageInvites && (
                                  <button onClick={() => openInviteModal(selectedDriver)} className="btn-primary py-1.5 px-3 text-xs">
                                    <Send size={12} /> Send Onboarding Invite
                                  </button>
                                )}
                                {canManageInvites && selectedDriver.latestInvitation?.status === 'pending' && (
                                  <button
                                    onClick={() => revokeDriverInvitation(selectedDriver.latestInvitation!.id)}
                                    className="btn-secondary py-1.5 px-3 text-xs text-red-600"
                                  >
                                    <XCircle size={12} /> Revoke Pending
                                  </button>
                                )}
                                {!canManageInvites && (
                                  <span className="text-gray-400 inline-flex items-center gap-1">
                                    <ShieldAlert size={12} /> Invitation creation requires admin_users permission
                                  </span>
                                )}
                              </div>
                            </>
                          )}
                        </div>

                        <div className="p-3 border border-gray-200 rounded-lg text-gray-600 space-y-1">
                          <p className="font-semibold text-gray-800">Role &amp; Assignment Controls</p>
                          <p>
                            Drivers are assigned per trip/shift via the Trips Operations Board and may drive different buses or cabs across shifts. Drivers cannot change their assigned vehicle, route, shift, or passenger list independently.
                          </p>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Driver Modal */}
      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Edit Driver Profile' : 'Add Driver'}>
        <div className="space-y-4">
          {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{formError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Full Name *</label>
              <input className="input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
            </div>
            <div>
              <label className="label">Operational Status</label>
              <select className="input" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value as any }))}>
                <option value="active">Active</option>
                <option value="on_leave">On leave</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label">Phone (for OTP / verification)</label><input className="input" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+91 98765 43210" /></div>
            <div><label className="label">Email</label><input type="email" className="input" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label">License Number</label><input className="input" value={form.license_number} onChange={e => setForm(f => ({ ...f, license_number: e.target.value }))} /></div>
            <div><label className="label">License Expiry</label><input type="date" className="input" value={form.license_expiry} onChange={e => setForm(f => ({ ...f, license_expiry: e.target.value }))} /></div>
          </div>
          <div><label className="label">Notes</label><textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={saveDriver} disabled={saving || !form.name.trim()}>
              {saving ? <LoadingSpinner size="sm" /> : null}
              {editing ? 'Save Changes' : 'Add Driver'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Driver Onboarding Invitation Modal */}
      <Modal
        open={Boolean(inviteDriver)}
        onClose={() => { setInviteDriver(null); setIssuedToken(null) }}
        title={`Onboard Driver: ${inviteDriver?.name ?? ''}`}
      >
        {inviteDriver && (
          <div className="space-y-4">
            {issuedToken ? (
              <>
                <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-800 flex items-start gap-2">
                  <CheckCircle size={16} className="shrink-0 mt-0.5" />
                  <span>
                    Onboarding invitation created. Share this single-use link with <strong>{inviteDriver.name}</strong> so they can verify their {inviteChannel === 'mobile' ? 'phone' : 'email'} and activate their account.
                  </span>
                </div>
                <div>
                  <label className="label">Single-use Onboarding Link</label>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      className="input flex-1 font-mono text-xs"
                      value={`${window.location.origin}/accept-invite?token=${issuedToken}`}
                    />
                    <button onClick={() => copyInviteLink(issuedToken)} className="btn-secondary shrink-0">
                      <Copy size={14} /> Copy
                    </button>
                  </div>
                </div>
                <p className="text-xs text-gray-500">
                  Once the driver verifies and accepts, return here to click <strong>Link Account</strong> to bind their verified user ID to this driver profile.
                </p>
                <div className="flex justify-end">
                  <button className="btn-primary" onClick={() => { copyInviteLink(issuedToken); setInviteDriver(null); setIssuedToken(null) }}>
                    Copy &amp; Close
                  </button>
                </div>
              </>
            ) : (
              <>
                {inviteError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{inviteError}</div>}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => { setInviteChannel('mobile'); setInviteContact(inviteDriver.phone ?? '') }}
                    className={`py-2 px-3 rounded-lg text-xs font-medium border ${
                      inviteChannel === 'mobile' ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-700 border-gray-300'
                    }`}
                  >
                    Phone / OTP Invite
                  </button>
                  <button
                    type="button"
                    onClick={() => { setInviteChannel('email'); setInviteContact(inviteDriver.email ?? '') }}
                    className={`py-2 px-3 rounded-lg text-xs font-medium border ${
                      inviteChannel === 'email' ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-700 border-gray-300'
                    }`}
                  >
                    Email Invite
                  </button>
                </div>
                <div>
                  <label className="label">{inviteChannel === 'mobile' ? 'Driver Mobile Number *' : 'Driver Email Address *'}</label>
                  <input
                    type={inviteChannel === 'mobile' ? 'tel' : 'email'}
                    className="input"
                    value={inviteContact}
                    onChange={e => setInviteContact(e.target.value)}
                    placeholder={inviteChannel === 'mobile' ? '+91 98765 43210' : 'driver@company.com'}
                  />
                </div>
                <div>
                  <label className="label">Role Template</label>
                  <select className="input" value={inviteRoleKey} onChange={e => setInviteRoleKey(e.target.value)}>
                    {roles.filter(r => r.key !== 'company_owner').map(r => (
                      <option key={r.id} value={r.key}>{r.name}</option>
                    ))}
                  </select>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button className="btn-secondary" onClick={() => setInviteDriver(null)}>Cancel</button>
                  <button className="btn-primary" onClick={sendDriverInvitation} disabled={inviting || !inviteContact.trim()}>
                    {inviting ? <LoadingSpinner size="sm" /> : <Send size={14} />} Send Invitation
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
