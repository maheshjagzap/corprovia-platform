import { useEffect, useState, useCallback, useMemo } from 'react'
import {
  Plus, Search, Users, Edit2, Car, Sparkles, CheckCircle, XCircle,
  MapPin, Clock, RefreshCw, ExternalLink, AlertTriangle,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { CabRequest, Driver, Employee, PoolingProposal, Route, Stop, Vehicle } from '@/lib/types'
import { formatDateTimeInZone, formatTimeInZone, fromDateTimeLocalValue, toDateTimeLocalValue } from '@/lib/time'
import PageHeader from '@/components/ui/PageHeader'
import StatCard from '@/components/ui/StatCard'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'

type PageTab = 'roster' | 'requests' | 'pooling'

type EmpForm = {
  employee_ref: string
  name: string
  department: string
  email: string
  phone: string
  default_route_id: string
  default_stop_id: string
  shared_ride_preference: string
  pickup_instructions: string
  dropoff_instructions: string
  status: 'active' | 'inactive'
}

const blankEmpForm: EmpForm = {
  employee_ref: '',
  name: '',
  department: '',
  email: '',
  phone: '',
  default_route_id: '',
  default_stop_id: '',
  shared_ride_preference: 'any',
  pickup_instructions: '',
  dropoff_instructions: '',
  status: 'active',
}

type CabRequestForm = {
  employee_id: string
  pickup_address: string
  pickup_latitude: string
  pickup_longitude: string
  destination_address: string
  destination_latitude: string
  destination_longitude: string
  requested_departure_at: string
  latest_arrival_at: string
  passenger_count: string
  shared_ride_preference: string
  max_detour_minutes: string
}

const blankRequestForm: CabRequestForm = {
  employee_id: '',
  pickup_address: '',
  pickup_latitude: '',
  pickup_longitude: '',
  destination_address: '',
  destination_latitude: '',
  destination_longitude: '',
  requested_departure_at: '',
  latest_arrival_at: '',
  passenger_count: '1',
  shared_ride_preference: 'any',
  max_detour_minutes: '20',
}

interface EnrichedEmployee extends Employee {
  routes?: { name: string } | null
  stops?: { name: string } | null
}

interface EnrichedCabRequest extends CabRequest {
  employees?: { id: string; name: string; employee_ref: string | null; department: string | null; phone: string | null } | null
}

interface PickupSequenceStop {
  order: number
  request_id: string
  employee_id: string
  employee_name: string
  pickup_address: string | null
  pickup_latitude: number | null
  pickup_longitude: number | null
  passenger_count: number
}

interface MatchingExplanation {
  summary?: string
  pickup_spread_km?: number
  destination_spread_km?: number
  direction_angle_deg?: number | null
  time_window_minutes?: number
  max_allowed_detour_minutes?: number
  capacity_used?: string
  reasons?: string[]
}

const REQUEST_STATUS_BADGE: Record<string, string> = {
  pending: 'badge-warning',
  matched: 'badge-info',
  confirmed: 'badge-active',
  in_progress: 'badge-active',
  completed: 'badge-active',
  cancelled: 'badge-inactive',
  no_match: 'badge-danger',
}

const PROPOSAL_STATUS_BADGE: Record<string, string> = {
  pending: 'badge-warning',
  accepted: 'badge-active',
  partial: 'badge-info',
  rejected: 'badge-danger',
  expired: 'badge-inactive',
  superseded: 'badge-inactive',
}

export default function EmployeesPage() {
  const { profile, hasPermission } = useAuth()
  const navigate = useNavigate()
  const tz = profile?.company.timezone ?? 'UTC'

  const canViewEmployees = hasPermission('employees', 'view')
  const canManageEmployees = hasPermission('employees', 'manage')
  const canViewTrips = hasPermission('trips', 'view')
  const canManageTrips = hasPermission('trips', 'manage')

  const [activeTab, setActiveTab] = useState<PageTab>('roster')

  const [employees, setEmployees] = useState<EnrichedEmployee[]>([])
  const [routes, setRoutes] = useState<Route[]>([])
  const [stops, setStops] = useState<Stop[]>([])
  const [cabRequests, setCabRequests] = useState<EnrichedCabRequest[]>([])
  const [proposals, setProposals] = useState<PoolingProposal[]>([])
  const [cabs, setCabs] = useState<Vehicle[]>([])
  const [drivers, setDrivers] = useState<Driver[]>([])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Filters
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'inactive'>('')
  const [deptFilter, setDeptFilter] = useState('')
  const [routeFilter, setRouteFilter] = useState('')
  const [reqStatusFilter, setReqStatusFilter] = useState('')

  // Employee modal
  const [showEmpModal, setShowEmpModal] = useState(false)
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null)
  const [empForm, setEmpForm] = useState<EmpForm>(blankEmpForm)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Cab Request modal
  const [showReqModal, setShowReqModal] = useState(false)
  const [reqForm, setReqForm] = useState<CabRequestForm>(blankRequestForm)
  const [reqError, setReqError] = useState<string | null>(null)

  // Pooling state
  const [generatingPools, setGeneratingPools] = useState(false)
  const [approvingProposal, setApprovingProposal] = useState<PoolingProposal | null>(null)
  const [approveVehicleId, setApproveVehicleId] = useState('')
  const [approveDriverId, setApproveDriverId] = useState('')
  const [approveNotes, setApproveNotes] = useState('')
  const [approveError, setApproveError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!profile || !canViewEmployees) return
    setLoading(true)
    setError(null)
    try {
      const companyId = profile.company.id
      const [empRes, routeRes, reqRes, propRes, cabRes, drvRes] = await Promise.all([
        supabase
          .from('employees')
          .select('*, routes:default_route_id(name), stops:default_stop_id(name)')
          .eq('company_id', companyId)
          .order('name'),
        supabase
          .from('routes')
          .select('*')
          .eq('company_id', companyId)
          .eq('status', 'active')
          .order('name'),
        supabase
          .from('cab_requests')
          .select('*, employees(id, name, employee_ref, department, phone)')
          .eq('company_id', companyId)
          .order('requested_departure_at', { ascending: true })
          .limit(200),
        supabase
          .from('pooling_proposals')
          .select('*')
          .eq('company_id', companyId)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('vehicles')
          .select('*')
          .eq('company_id', companyId)
          .eq('vehicle_type', 'cab')
          .eq('status', 'active')
          .order('registration'),
        supabase
          .from('drivers')
          .select('*')
          .eq('company_id', companyId)
          .eq('status', 'active')
          .order('name'),
      ])

      const firstErr =
        empRes.error || routeRes.error || reqRes.error || propRes.error || cabRes.error || drvRes.error
      if (firstErr) throw new Error(firstErr.message)

      setEmployees((empRes.data ?? []) as EnrichedEmployee[])
      setRoutes((routeRes.data ?? []) as Route[])
      setCabRequests((reqRes.data ?? []) as EnrichedCabRequest[])
      setProposals((propRes.data ?? []) as PoolingProposal[])
      setCabs((cabRes.data ?? []) as Vehicle[])
      setDrivers((drvRes.data ?? []) as Driver[])
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load employees and cab requests')
    } finally {
      setLoading(false)
    }
  }, [profile, canViewEmployees])

  useEffect(() => {
    if (profile && canViewEmployees) load()
  }, [profile, canViewEmployees, load])

  async function loadStopsForRoute(routeId: string) {
    if (!routeId) { setStops([]); return }
    const { data } = await supabase
      .from('stops')
      .select('*')
      .eq('route_id', routeId)
      .order('sequence_order')
    setStops((data ?? []) as Stop[])
  }

  async function saveEmployee() {
    if (!profile) return
    setFormError(null)
    if (!empForm.name.trim()) {
      setFormError('Employee full name is required.')
      return
    }
    setSaving(true)
    const payload = {
      company_id: profile.company.id,
      name: empForm.name.trim(),
      employee_ref: empForm.employee_ref.trim() || null,
      department: empForm.department.trim() || null,
      email: empForm.email.trim().toLowerCase() || null,
      phone: empForm.phone.trim() || null,
      default_route_id: empForm.default_route_id || null,
      default_stop_id: empForm.default_stop_id || null,
      shared_ride_preference: empForm.shared_ride_preference as any,
      pickup_instructions: empForm.pickup_instructions.trim() || null,
      dropoff_instructions: empForm.dropoff_instructions.trim() || null,
      status: empForm.status,
    }
    const { error: saveErr } = editingEmp
      ? await supabase.from('employees').update(payload).eq('id', editingEmp.id)
      : await supabase.from('employees').insert(payload)

    setSaving(false)
    if (saveErr) {
      setFormError(
        saveErr.code === '23505'
          ? 'An employee with this reference ID already exists in this company.'
          : saveErr.message,
      )
    } else {
      toast.success(editingEmp ? 'Employee updated' : 'Employee added')
      setShowEmpModal(false)
      load()
    }
  }

  async function toggleEmployeeStatus(e: Employee) {
    const ns = e.status === 'active' ? 'inactive' : 'active'
    const { error: updErr } = await supabase.from('employees').update({ status: ns }).eq('id', e.id)
    if (updErr) toast.error(updErr.message)
    else {
      toast.success(`Employee marked ${ns}`)
      load()
    }
  }

  async function createCabRequest() {
    if (!profile) return
    setReqError(null)
    if (!reqForm.employee_id) {
      setReqError('Select an active employee.')
      return
    }
    const depIso = fromDateTimeLocalValue(reqForm.requested_departure_at)
    const arrIso = fromDateTimeLocalValue(reqForm.latest_arrival_at)
    if (!depIso) {
      setReqError('Requested pickup time is required.')
      return
    }
    if (arrIso && Date.parse(arrIso) <= Date.parse(depIso)) {
      setReqError('Latest arrival time must be after requested pickup time.')
      return
    }
    if (!reqForm.pickup_address.trim() || !reqForm.destination_address.trim()) {
      setReqError('Pickup location and destination are required.')
      return
    }

    const pLat = reqForm.pickup_latitude.trim() ? parseFloat(reqForm.pickup_latitude) : null
    const pLng = reqForm.pickup_longitude.trim() ? parseFloat(reqForm.pickup_longitude) : null
    const dLat = reqForm.destination_latitude.trim() ? parseFloat(reqForm.destination_latitude) : null
    const dLng = reqForm.destination_longitude.trim() ? parseFloat(reqForm.destination_longitude) : null
    const pax = parseInt(reqForm.passenger_count, 10) || 1
    const maxDetour = parseInt(reqForm.max_detour_minutes, 10) || 20

    setSaving(true)
    const { error: insErr } = await supabase.from('cab_requests').insert({
      company_id: profile.company.id,
      employee_id: reqForm.employee_id,
      pickup_address: reqForm.pickup_address.trim(),
      pickup_latitude: pLat,
      pickup_longitude: pLng,
      destination_address: reqForm.destination_address.trim(),
      destination_latitude: dLat,
      destination_longitude: dLng,
      requested_departure_at: depIso,
      latest_arrival_at: arrIso,
      passenger_count: Math.min(10, Math.max(1, pax)),
      shared_ride_preference: reqForm.shared_ride_preference,
      max_detour_minutes: Math.max(0, maxDetour),
      status: 'pending',
      employee_acceptance_status: 'not_required',
    })
    setSaving(false)

    if (insErr) setReqError(insErr.message)
    else {
      toast.success('Cab request created')
      setShowReqModal(false)
      load()
    }
  }

  async function cancelCabRequest(req: EnrichedCabRequest) {
    const reason = prompt('Reason for cancelling this cab request:')
    if (reason === null) return
    const { error: updErr } = await supabase
      .from('cab_requests')
      .update({ status: 'cancelled', cancellation_reason: reason.trim() || 'Cancelled by admin' })
      .eq('id', req.id)
    if (updErr) toast.error(updErr.message)
    else {
      toast.success('Cab request cancelled')
      load()
    }
  }

  async function updateEmployeeAcceptance(req: EnrichedCabRequest, nextAcc: 'accepted' | 'declined') {
    const { error: updErr } = await supabase
      .from('cab_requests')
      .update({ employee_acceptance_status: nextAcc })
      .eq('id', req.id)
    if (updErr) toast.error(updErr.message)
    else {
      toast.success(`Employee confirmation recorded as ${nextAcc}`)
      load()
    }
  }

  async function runSmartPooling() {
    if (!profile) return
    setGeneratingPools(true)
    const res = await supabase.functions.invoke('cab-pooling', {
      body: {
        action: 'generate_proposals',
        company_id: profile.company.id,
      },
    })
    setGeneratingPools(false)
    if (res.error || res.data?.error) {
      toast.error(res.data?.message ?? res.data?.error ?? res.error?.message ?? 'Failed to run smart pooling')
      return
    }
    const created = res.data?.proposals_created ?? 0
    if (created === 0) {
      toast('No new compatible shared-cab groups found among pending requests.')
    } else {
      toast.success(`Generated ${created} smart cab pooling proposal(s)`)
      setActiveTab('pooling')
    }
    load()
  }

  function openApproveModal(p: PoolingProposal) {
    setApprovingProposal(p)
    setApproveVehicleId(p.proposed_vehicle_id ?? cabs[0]?.id ?? '')
    setApproveDriverId('')
    setApproveNotes(p.admin_notes ?? '')
    setApproveError(null)
  }

  async function confirmApproveProposal() {
    if (!profile || !approvingProposal || !approveVehicleId) return
    setApproveError(null)

    const chosenCab = cabs.find(c => c.id === approveVehicleId)
    if (chosenCab?.capacity != null && approvingProposal.total_passengers > chosenCab.capacity) {
      setApproveError(
        `Capacity exceeded: ${chosenCab.registration} seats ${chosenCab.capacity}, proposal requires ${approvingProposal.total_passengers}.`,
      )
      return
    }

    setSaving(true)
    const res = await supabase.functions.invoke('cab-pooling', {
      body: {
        action: 'approve_proposal',
        company_id: profile.company.id,
        proposal_id: approvingProposal.id,
        vehicle_id: approveVehicleId,
        driver_id: approveDriverId || null,
        admin_notes: approveNotes.trim() || null,
      },
    })
    setSaving(false)

    if (res.error || res.data?.error) {
      setApproveError(res.data?.message ?? res.data?.error ?? res.error?.message ?? 'Approval failed')
      return
    }

    toast.success('Shared cab trip confirmed and assigned')
    setApprovingProposal(null)
    load()
  }

  async function rejectProposal(proposalId: string) {
    if (!profile) return
    const reason = prompt('Reason for rejecting this pooling proposal (requests will return to pending):')
    if (reason === null) return
    const res = await supabase.functions.invoke('cab-pooling', {
      body: {
        action: 'reject_proposal',
        company_id: profile.company.id,
        proposal_id: proposalId,
        reason: reason.trim() || null,
      },
    })
    if (res.error || res.data?.error) {
      toast.error(res.data?.error ?? res.error?.message ?? 'Failed to reject proposal')
    } else {
      toast.success('Proposal rejected; requests returned to pending')
      load()
    }
  }

  const departments = useMemo(
    () => Array.from(new Set(employees.map(e => e.department).filter(Boolean) as string[])).sort(),
    [employees],
  )

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase()
    return employees.filter(e => {
      if (statusFilter && e.status !== statusFilter) return false
      if (deptFilter && (e.department ?? '') !== deptFilter) return false
      if (routeFilter && e.default_route_id !== routeFilter) return false
      if (!q) return true
      return (
        e.name.toLowerCase().includes(q) ||
        (e.employee_ref ?? '').toLowerCase().includes(q) ||
        (e.department ?? '').toLowerCase().includes(q) ||
        (e.email ?? '').toLowerCase().includes(q) ||
        (e.phone ?? '').toLowerCase().includes(q)
      )
    })
  }, [employees, search, statusFilter, deptFilter, routeFilter])

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase()
    return cabRequests.filter(r => {
      if (reqStatusFilter && r.status !== reqStatusFilter) return false
      if (!q) return true
      return (
        (r.employees?.name ?? '').toLowerCase().includes(q) ||
        (r.employees?.employee_ref ?? '').toLowerCase().includes(q) ||
        (r.pickup_address ?? '').toLowerCase().includes(q) ||
        (r.destination_address ?? '').toLowerCase().includes(q)
      )
    })
  }, [cabRequests, reqStatusFilter, search])

  const requestById = useMemo(
    () => new Map(cabRequests.map(r => [r.id, r])),
    [cabRequests],
  )
  const cabById = useMemo(() => new Map(cabs.map(c => [c.id, c])), [cabs])

  if (!canViewEmployees) {
    return <PermissionDeniedState area="Employees & Cab Pooling" roleName={profile?.role.name} />
  }

  const pendingReqCount = cabRequests.filter(r => r.status === 'pending').length
  const pendingProposalCount = proposals.filter(p => p.status === 'pending').length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees & Smart Cab Pooling"
        subtitle={`${employees.length} employees · ${cabRequests.length} cab requests · ${pendingProposalCount} pending pooling proposals`}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={load} className="btn-secondary py-2 px-3 text-xs">
              <RefreshCw size={13} /> Refresh
            </button>
            {(canManageEmployees || canManageTrips) && (
              <button
                onClick={runSmartPooling}
                disabled={generatingPools || pendingReqCount < 2}
                className="btn-secondary py-2 px-3 text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                title={pendingReqCount < 2 ? 'Need at least 2 pending cab requests to match' : 'Identify compatible shared rides'}
              >
                {generatingPools ? <LoadingSpinner size="sm" /> : <Sparkles size={14} />}
                Match Pooling Proposals ({pendingReqCount})
              </button>
            )}
            {(canManageEmployees || canManageTrips) && (
              <button
                className="btn-secondary py-2 px-3 text-xs"
                onClick={() => {
                  setReqForm({
                    ...blankRequestForm,
                    requested_departure_at: toDateTimeLocalValue(new Date(Date.now() + 3_600_000).toISOString()),
                  })
                  setReqError(null)
                  setShowReqModal(true)
                }}
              >
                <Car size={14} /> New Cab Request
              </button>
            )}
            {canManageEmployees && (
              <button
                className="btn-primary"
                onClick={() => {
                  setEditingEmp(null)
                  setEmpForm(blankEmpForm)
                  setFormError(null)
                  setStops([])
                  setShowEmpModal(true)
                }}
              >
                <Plus size={16} /> Add Employee
              </button>
            )}
          </div>
        )}
      />

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Active Employees" value={employees.filter(e => e.status === 'active').length} icon={<Users size={20} />} color="blue" />
        <StatCard label="Pending Cab Requests" value={pendingReqCount} icon={<Car size={20} />} color={pendingReqCount > 0 ? 'yellow' : 'gray'} onClick={() => setActiveTab('requests')} />
        <StatCard label="Pending Pool Proposals" value={pendingProposalCount} icon={<Sparkles size={20} />} color={pendingProposalCount > 0 ? 'blue' : 'gray'} onClick={() => setActiveTab('pooling')} />
        <StatCard label="Active Cabs Available" value={cabs.length} icon={<CheckCircle size={20} />} color="green" />
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200 overflow-x-auto">
        {([
          { id: 'roster', label: `Employee Roster (${employees.length})` },
          { id: 'requests', label: `Cab Requests (${cabRequests.length})` },
          { id: 'pooling', label: `Smart Cab Pooling (${proposals.length})` },
        ] as const).map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap transition-colors -mb-px ${
              activeTab === tab.id
                ? 'border-brand-600 text-brand-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
      ) : activeTab === 'roster' ? (
        /* ── TAB 1: EMPLOYEE ROSTER ───────────────────────────────────────────── */
        <div className="card">
          <div className="p-4 border-b border-gray-100 flex flex-wrap gap-2.5">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input className="input pl-9 py-1.5 text-sm" placeholder="Search name, ref, dept, contact…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <select className="input w-auto py-1.5 text-sm" value={deptFilter} onChange={e => setDeptFilter(e.target.value)}>
              <option value="">All departments</option>
              {departments.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <select className="input w-auto py-1.5 text-sm" value={routeFilter} onChange={e => setRouteFilter(e.target.value)}>
              <option value="">All default routes</option>
              {routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <select className="input w-auto py-1.5 text-sm" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)}>
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          {filteredEmployees.length === 0 ? (
            <EmptyState
              icon={<Users size={48} />}
              title="No employees"
              description={employees.length === 0 ? 'Add employee transport profiles to manage route/stop assignments and cab pooling.' : 'No employees match your active filters.'}
              action={canManageEmployees && employees.length === 0 ? (
                <button className="btn-primary" onClick={() => { setEditingEmp(null); setEmpForm(blankEmpForm); setFormError(null); setShowEmpModal(true) }}>
                  <Plus size={16} /> Add Employee
                </button>
              ) : undefined}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3 text-left">Ref</th>
                    <th className="px-3 py-3 text-left">Name</th>
                    <th className="px-3 py-3 text-left">Phone / Email</th>
                    <th className="px-3 py-3 text-left">Department</th>
                    <th className="px-3 py-3 text-left">Default Route / Stop</th>
                    <th className="px-3 py-3 text-left">Sharing Pref</th>
                    <th className="px-3 py-3 text-left">Pickup Notes</th>
                    <th className="px-3 py-3 text-left">Status</th>
                    {canManageEmployees && <th className="px-3 py-3 text-left">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredEmployees.map(e => (
                    <tr key={e.id} className="hover:bg-gray-50">
                      <td className="px-3 py-3 font-mono text-gray-500 whitespace-nowrap">{e.employee_ref ?? '—'}</td>
                      <td className="px-3 py-3 font-semibold text-sm text-gray-900 whitespace-nowrap">{e.name}</td>
                      <td className="px-3 py-3 text-gray-600 whitespace-nowrap">
                        <p>{e.phone ?? '—'}</p>
                        {e.email && <p className="text-[11px] text-gray-400">{e.email}</p>}
                      </td>
                      <td className="px-3 py-3 text-gray-700 whitespace-nowrap">{e.department ?? '—'}</td>
                      <td className="px-3 py-3 text-gray-600 whitespace-nowrap">
                        {e.routes?.name ? (
                          <>
                            <p className="font-medium text-gray-800">{e.routes.name}</p>
                            {e.stops?.name && <p className="text-[11px] text-gray-400">{e.stops.name}</p>}
                          </>
                        ) : '—'}
                      </td>
                      <td className="px-3 py-3 capitalize text-gray-600 whitespace-nowrap">
                        {e.shared_ride_preference.replace('_', ' ')}
                      </td>
                      <td className="px-3 py-3 text-gray-500 max-w-[180px] truncate" title={e.pickup_instructions ?? ''}>
                        {e.pickup_instructions ?? '—'}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className={e.status === 'active' ? 'badge-active' : 'badge-inactive'}>{e.status}</span>
                      </td>
                      {canManageEmployees && (
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="flex gap-1.5">
                            <button
                              onClick={() => {
                                setEditingEmp(e)
                                setFormError(null)
                                setEmpForm({
                                  employee_ref: e.employee_ref ?? '',
                                  name: e.name,
                                  department: e.department ?? '',
                                  email: e.email ?? '',
                                  phone: e.phone ?? '',
                                  default_route_id: e.default_route_id ?? '',
                                  default_stop_id: e.default_stop_id ?? '',
                                  shared_ride_preference: e.shared_ride_preference,
                                  pickup_instructions: e.pickup_instructions ?? '',
                                  dropoff_instructions: e.dropoff_instructions ?? '',
                                  status: e.status as 'active' | 'inactive',
                                })
                                if (e.default_route_id) loadStopsForRoute(e.default_route_id)
                                else setStops([])
                                setShowEmpModal(true)
                              }}
                              className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                              title="Edit"
                            >
                              <Edit2 size={14} />
                            </button>
                            <button onClick={() => toggleEmployeeStatus(e)} className="btn-secondary py-1 px-2 text-[11px]">
                              {e.status === 'active' ? 'Deactivate' : 'Activate'}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : activeTab === 'requests' ? (
        /* ── TAB 2: EMPLOYEE CAB REQUESTS ────────────────────────────────────── */
        <div className="card">
          <div className="p-4 border-b border-gray-100 flex flex-wrap gap-2.5 items-center justify-between">
            <div className="flex flex-wrap gap-2.5">
              <div className="relative min-w-[200px]">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input className="input pl-9 py-1.5 text-sm" placeholder="Search employee, pickup, destination…" value={search} onChange={e => setSearch(e.target.value)} />
              </div>
              <select className="input w-auto py-1.5 text-sm" value={reqStatusFilter} onChange={e => setReqStatusFilter(e.target.value)}>
                <option value="">All request statuses</option>
                {['pending', 'matched', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_match'].map(s => (
                  <option key={s} value={s}>{s.replace('_', ' ')}</option>
                ))}
              </select>
            </div>
            {(canManageEmployees || canManageTrips) && pendingReqCount >= 2 && (
              <button onClick={runSmartPooling} disabled={generatingPools} className="btn-primary py-1.5 px-3 text-xs">
                {generatingPools ? <LoadingSpinner size="sm" /> : <Sparkles size={14} />}
                Find Compatible Shared Rides
              </button>
            )}
          </div>

          {filteredRequests.length === 0 ? (
            <EmptyState
              icon={<Car size={48} />}
              title="No cab requests"
              description="Employee cab ride requests appear here for Smart Cab Pooling and trip allocation."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3 text-left">Employee</th>
                    <th className="px-3 py-3 text-left">Pickup Location</th>
                    <th className="px-3 py-3 text-left">Destination</th>
                    <th className="px-3 py-3 text-left">Pickup Window ({tz})</th>
                    <th className="px-3 py-3 text-left">Pax / Detour</th>
                    <th className="px-3 py-3 text-left">Sharing Pref</th>
                    <th className="px-3 py-3 text-left">Acceptance</th>
                    <th className="px-3 py-3 text-left">Status</th>
                    <th className="px-3 py-3 text-left">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredRequests.map(r => (
                    <tr key={r.id} className="hover:bg-gray-50">
                      <td className="px-3 py-3 whitespace-nowrap">
                        <p className="font-semibold text-gray-900">{r.employees?.name ?? 'Employee'}</p>
                        <p className="text-[11px] text-gray-400">
                          {r.employees?.employee_ref ?? ''}{r.employees?.department ? ` · ${r.employees.department}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-3 max-w-[180px]">
                        <p className="text-gray-800 truncate">{r.pickup_address ?? '—'}</p>
                        {r.pickup_latitude != null && r.pickup_longitude != null && (
                          <p className="text-[10px] font-mono text-gray-400">
                            {Number(r.pickup_latitude).toFixed(4)}, {Number(r.pickup_longitude).toFixed(4)}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3 max-w-[180px]">
                        <p className="text-gray-800 truncate">{r.destination_address ?? '—'}</p>
                        {r.destination_latitude != null && r.destination_longitude != null && (
                          <p className="text-[10px] font-mono text-gray-400">
                            {Number(r.destination_latitude).toFixed(4)}, {Number(r.destination_longitude).toFixed(4)}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <p className="text-gray-800 font-medium">{formatDateTimeInZone(r.requested_departure_at, tz)}</p>
                        {r.latest_arrival_at && (
                          <p className="text-[11px] text-gray-400">Latest arr: {formatTimeInZone(r.latest_arrival_at, tz)}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-gray-600">
                        {r.passenger_count} pax · ≤{r.max_detour_minutes ?? 20}m
                      </td>
                      <td className="px-3 py-3 capitalize whitespace-nowrap">
                        <span className={r.shared_ride_preference === 'private_only' || r.shared_ride_preference === 'prefer_private' ? 'badge-warning' : 'badge-info'}>
                          {r.shared_ride_preference.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-3 capitalize whitespace-nowrap">
                        <span className={
                          r.employee_acceptance_status === 'accepted' ? 'badge-active' :
                          r.employee_acceptance_status === 'declined' ? 'badge-danger' :
                          r.employee_acceptance_status === 'pending' ? 'badge-warning' : 'badge-inactive'
                        }>
                          {r.employee_acceptance_status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className={REQUEST_STATUS_BADGE[r.status] ?? 'badge-inactive'}>
                          {r.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {r.allocated_trip_id && canViewTrips && (
                            <button
                              onClick={() => navigate(`/trips?tripId=${r.allocated_trip_id}`)}
                              className="text-brand-600 hover:underline inline-flex items-center gap-0.5"
                            >
                              Trip <ExternalLink size={11} />
                            </button>
                          )}
                          {(canManageEmployees || canManageTrips) && r.status === 'matched' && (
                            <>
                              <button
                                onClick={() => updateEmployeeAcceptance(r, 'accepted')}
                                className="btn-secondary py-0.5 px-2 text-[11px]"
                                title="Mark employee accepted"
                              >
                                Accept
                              </button>
                              <button
                                onClick={() => updateEmployeeAcceptance(r, 'declined')}
                                className="btn-secondary py-0.5 px-2 text-[11px] text-red-600"
                                title="Mark employee declined"
                              >
                                Decline
                              </button>
                            </>
                          )}
                          {(canManageEmployees || canManageTrips) && ['pending', 'matched'].includes(r.status) && (
                            <button
                              onClick={() => cancelCabRequest(r)}
                              className="btn-secondary py-0.5 px-2 text-[11px] text-red-600"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* ── TAB 3: SMART CAB POOLING PROPOSALS ──────────────────────────────── */
        <div className="space-y-4">
          <div className="card p-4 bg-indigo-50/70 border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-indigo-950 space-y-0.5">
              <p className="font-semibold flex items-center gap-1.5">
                <Sparkles size={14} className="text-indigo-600" /> Smart Cab Pooling Engine (V1)
              </p>
              <p className="text-indigo-800">
                Matches pending ride requests by pickup proximity, destination corridor/direction, pickup time window, cab seat capacity, detour budget, and employee sharing preferences. Requests marked <em>private only</em> or <em>prefer private</em> are never pooled. Admin confirms final vehicle &amp; driver assignments.
              </p>
            </div>
            {(canManageEmployees || canManageTrips) && (
              <button onClick={runSmartPooling} disabled={generatingPools || pendingReqCount < 2} className="btn-primary shrink-0 text-xs">
                {generatingPools ? <LoadingSpinner size="sm" /> : <Sparkles size={14} />}
                Run Matching ({pendingReqCount} pending)
              </button>
            )}
          </div>

          {proposals.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<Sparkles size={48} />}
                title="No pooling proposals yet"
                description="Create compatible employee cab requests and run Smart Cab Pooling to generate shared cab groups."
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {proposals.map(p => {
                const proposedCab = p.proposed_vehicle_id ? cabById.get(p.proposed_vehicle_id) : null
                const explanation = (p.matching_explanation ?? {}) as MatchingExplanation
                const pickupSeq = Array.isArray(p.proposed_pickup_sequence)
                  ? (p.proposed_pickup_sequence as unknown as PickupSequenceStop[])
                  : []
                const memberRequests = p.request_ids
                  .map(rid => requestById.get(rid))
                  .filter(Boolean) as EnrichedCabRequest[]
                const hasDeclined = memberRequests.some(r => r.employee_acceptance_status === 'declined')

                return (
                  <div key={p.id} className="card p-5 space-y-4 flex flex-col">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-semibold text-gray-900">
                            Pooled Cab Proposal · {p.request_ids.length} requests ({p.total_passengers} pax)
                          </h3>
                          <span className={PROPOSAL_STATUS_BADGE[p.status] ?? 'badge-inactive'}>
                            {p.status}
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {proposedCab
                            ? `Proposed Cab: ${proposedCab.registration} (${proposedCab.capacity ?? '?'} seats)`
                            : 'Proposed Cab: Select on confirmation'}
                          {p.estimated_detour_minutes != null ? ` · Est. detour +${p.estimated_detour_minutes}m` : ''}
                          {p.estimated_arrival_at ? ` · Est. arrival ${formatTimeInZone(p.estimated_arrival_at, tz)}` : ''}
                        </p>
                      </div>
                      {p.trip_id && canViewTrips && (
                        <button
                          onClick={() => navigate(`/trips?tripId=${p.trip_id}`)}
                          className="btn-secondary py-1 px-2.5 text-xs shrink-0"
                        >
                          <ExternalLink size={12} /> Open Trip
                        </button>
                      )}
                    </div>

                    {/* Matching Explanation */}
                    <div className="p-3 bg-gray-50 rounded-lg text-xs space-y-1.5">
                      <p className="font-semibold text-gray-700">Matching Explanation</p>
                      {explanation.summary && <p className="text-gray-800 font-medium">{explanation.summary}</p>}
                      {Array.isArray(explanation.reasons) && explanation.reasons.length > 0 && (
                        <ul className="list-disc pl-4 text-gray-600 space-y-0.5">
                          {explanation.reasons.map((reason, idx) => (
                            <li key={idx}>{reason}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Proposed Pickup Sequence & Employee Acceptance */}
                    <div className="space-y-1.5 text-xs">
                      <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px]">
                        Proposed Pickup Sequence &amp; Employee Acceptance
                      </p>
                      {pickupSeq.length > 0 ? (
                        <div className="space-y-1.5">
                          {pickupSeq.map(stop => {
                            const req = requestById.get(stop.request_id)
                            return (
                              <div key={stop.request_id} className="p-2 bg-gray-50 rounded flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px]">
                                    {stop.order}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="font-medium text-gray-900 truncate">
                                      {stop.employee_name} ({stop.passenger_count} pax)
                                    </p>
                                    <p className="text-gray-500 truncate">
                                      <MapPin size={10} className="inline mr-0.5" />
                                      {stop.pickup_address ?? 'Pickup'}
                                      {req ? ` · ${formatTimeInZone(req.requested_departure_at, tz)}` : ''}
                                    </p>
                                  </div>
                                </div>
                                {req && (
                                  <span
                                    className={`shrink-0 ${
                                      req.employee_acceptance_status === 'accepted'
                                        ? 'badge-active'
                                        : req.employee_acceptance_status === 'declined'
                                        ? 'badge-danger'
                                        : 'badge-warning'
                                    }`}
                                  >
                                    {req.employee_acceptance_status.replace('_', ' ')}
                                  </span>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {memberRequests.map((req, idx) => (
                            <div key={req.id} className="p-2 bg-gray-50 rounded flex items-center justify-between">
                              <span>{idx + 1}. {req.employees?.name ?? 'Employee'} — {req.pickup_address ?? '—'}</span>
                              <span className="badge-inactive">{req.employee_acceptance_status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {hasDeclined && p.status === 'pending' && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
                        <AlertTriangle size={14} className="shrink-0" />
                        One or more employees declined this shared ride proposal. Reject to return remaining requests to pending.
                      </div>
                    )}

                    {/* Admin Final Assignment Actions */}
                    {p.status === 'pending' && canManageTrips && (
                      <div className="pt-2 border-t border-gray-100 flex justify-end gap-2 mt-auto">
                        <button
                          onClick={() => rejectProposal(p.id)}
                          className="btn-secondary py-1.5 px-3 text-xs text-red-600"
                        >
                          <XCircle size={13} /> Reject
                        </button>
                        <button
                          onClick={() => openApproveModal(p)}
                          disabled={hasDeclined}
                          className="btn-primary py-1.5 px-3 text-xs"
                        >
                          <CheckCircle size={13} /> Confirm &amp; Assign Cab
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Employee Modal */}
      <Modal open={showEmpModal} onClose={() => setShowEmpModal(false)} title={editingEmp ? 'Edit Employee' : 'Add Employee'} size="lg">
        <div className="space-y-4">
          {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{formError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="label">Employee Ref</label><input className="input" value={empForm.employee_ref} onChange={e => setEmpForm(f => ({ ...f, employee_ref: e.target.value }))} placeholder="EMP-001" /></div>
            <div><label className="label">Full Name *</label><input className="input" value={empForm.name} onChange={e => setEmpForm(f => ({ ...f, name: e.target.value }))} /></div>
            <div><label className="label">Department</label><input className="input" value={empForm.department} onChange={e => setEmpForm(f => ({ ...f, department: e.target.value }))} placeholder="Engineering" /></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label">Phone</label><input className="input" value={empForm.phone} onChange={e => setEmpForm(f => ({ ...f, phone: e.target.value }))} /></div>
            <div><label className="label">Email</label><input type="email" className="input" value={empForm.email} onChange={e => setEmpForm(f => ({ ...f, email: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Default Route</label>
              <select
                className="input"
                value={empForm.default_route_id}
                onChange={e => {
                  setEmpForm(f => ({ ...f, default_route_id: e.target.value, default_stop_id: '' }))
                  loadStopsForRoute(e.target.value)
                }}
              >
                <option value="">— None —</option>
                {routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Default Stop</label>
              <select
                className="input"
                value={empForm.default_stop_id}
                onChange={e => setEmpForm(f => ({ ...f, default_stop_id: e.target.value }))}
                disabled={!stops.length}
              >
                <option value="">— None —</option>
                {stops.map(s => <option key={s.id} value={s.id}>{s.sequence_order}. {s.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Shared Ride Preference</label>
              <select className="input" value={empForm.shared_ride_preference} onChange={e => setEmpForm(f => ({ ...f, shared_ride_preference: e.target.value }))}>
                <option value="any">Any</option>
                <option value="prefer_shared">Prefer Shared</option>
                <option value="prefer_private">Prefer Private</option>
                <option value="private_only">Private Only</option>
              </select>
            </div>
            <div>
              <label className="label">Status</label>
              <select className="input" value={empForm.status} onChange={e => setEmpForm(f => ({ ...f, status: e.target.value as any }))}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label">Pickup Instructions</label><textarea className="input" rows={2} value={empForm.pickup_instructions} onChange={e => setEmpForm(f => ({ ...f, pickup_instructions: e.target.value }))} /></div>
            <div><label className="label">Drop-off Instructions</label><textarea className="input" rows={2} value={empForm.dropoff_instructions} onChange={e => setEmpForm(f => ({ ...f, dropoff_instructions: e.target.value }))} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowEmpModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={saveEmployee} disabled={saving || !empForm.name.trim()}>
              {saving ? <LoadingSpinner size="sm" /> : null}
              {editingEmp ? 'Save Changes' : 'Add Employee'}
            </button>
          </div>
        </div>
      </Modal>

      {/* New Cab Request Modal */}
      <Modal open={showReqModal} onClose={() => setShowReqModal(false)} title="Create Cab Ride Request" size="lg">
        <div className="space-y-4">
          {reqError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{reqError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Employee *</label>
              <select
                className="input"
                value={reqForm.employee_id}
                onChange={e => {
                  const emp = employees.find(item => item.id === e.target.value)
                  setReqForm(f => ({
                    ...f,
                    employee_id: e.target.value,
                    shared_ride_preference: emp?.shared_ride_preference ?? f.shared_ride_preference,
                  }))
                }}
              >
                <option value="">— Select active employee —</option>
                {employees.filter(e => e.status === 'active').map(e => (
                  <option key={e.id} value={e.id}>
                    {e.name}{e.department ? ` · ${e.department}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Sharing Preference</label>
              <select className="input" value={reqForm.shared_ride_preference} onChange={e => setReqForm(f => ({ ...f, shared_ride_preference: e.target.value }))}>
                <option value="any">Any</option>
                <option value="prefer_shared">Prefer Shared</option>
                <option value="prefer_private">Prefer Private</option>
                <option value="private_only">Private Only</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1"><label className="label">Pickup Address *</label><input className="input" value={reqForm.pickup_address} onChange={e => setReqForm(f => ({ ...f, pickup_address: e.target.value }))} placeholder="Hinjewadi Phase 2" /></div>
            <div><label className="label">Pickup Lat</label><input type="number" step="any" className="input" value={reqForm.pickup_latitude} onChange={e => setReqForm(f => ({ ...f, pickup_latitude: e.target.value }))} placeholder="18.5913" /></div>
            <div><label className="label">Pickup Lng</label><input type="number" step="any" className="input" value={reqForm.pickup_longitude} onChange={e => setReqForm(f => ({ ...f, pickup_longitude: e.target.value }))} placeholder="73.7389" /></div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1"><label className="label">Destination Address *</label><input className="input" value={reqForm.destination_address} onChange={e => setReqForm(f => ({ ...f, destination_address: e.target.value }))} placeholder="Corporate Campus" /></div>
            <div><label className="label">Dest Lat</label><input type="number" step="any" className="input" value={reqForm.destination_latitude} onChange={e => setReqForm(f => ({ ...f, destination_latitude: e.target.value }))} placeholder="18.5523" /></div>
            <div><label className="label">Dest Lng</label><input type="number" step="any" className="input" value={reqForm.destination_longitude} onChange={e => setReqForm(f => ({ ...f, destination_longitude: e.target.value }))} placeholder="73.9365" /></div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="label">Pickup Time *</label>
              <input type="datetime-local" className="input" value={reqForm.requested_departure_at} onChange={e => setReqForm(f => ({ ...f, requested_departure_at: e.target.value }))} />
            </div>
            <div>
              <label className="label">Latest Arrival</label>
              <input type="datetime-local" className="input" value={reqForm.latest_arrival_at} onChange={e => setReqForm(f => ({ ...f, latest_arrival_at: e.target.value }))} />
            </div>
            <div>
              <label className="label">Passengers</label>
              <input type="number" min={1} max={10} className="input" value={reqForm.passenger_count} onChange={e => setReqForm(f => ({ ...f, passenger_count: e.target.value }))} />
            </div>
            <div>
              <label className="label">Max Detour (min)</label>
              <input type="number" min={0} max={90} className="input" value={reqForm.max_detour_minutes} onChange={e => setReqForm(f => ({ ...f, max_detour_minutes: e.target.value }))} />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowReqModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={createCabRequest} disabled={saving}>
              {saving ? <LoadingSpinner size="sm" /> : null} Submit Cab Request
            </button>
          </div>
        </div>
      </Modal>

      {/* Approve Pooling Proposal & Confirm Assignment Modal */}
      <Modal
        open={Boolean(approvingProposal)}
        onClose={() => setApprovingProposal(null)}
        title="Confirm Pooled Cab Assignment"
      >
        {approvingProposal && (
          <div className="space-y-4">
            <div className="p-3 bg-gray-50 rounded-lg text-xs text-gray-700 space-y-1">
              <p className="font-semibold text-gray-900">
                {approvingProposal.request_ids.length} compatible requests · {approvingProposal.total_passengers} total passengers
              </p>
              <p>
                Estimated detour: +{approvingProposal.estimated_detour_minutes ?? 0}m · Est. arrival:{' '}
                {formatDateTimeInZone(approvingProposal.estimated_arrival_at, tz)}
              </p>
            </div>

            {approveError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                {approveError}
              </div>
            )}

            <div>
              <label className="label">Assigned Cab (Capacity ≥ {approvingProposal.total_passengers} seats) *</label>
              <select className="input" value={approveVehicleId} onChange={e => setApproveVehicleId(e.target.value)}>
                <option value="">— Select active cab —</option>
                {cabs.map(c => (
                  <option key={c.id} value={c.id} disabled={c.capacity != null && c.capacity < approvingProposal.total_passengers}>
                    {c.registration}{c.fleet_number ? ` (${c.fleet_number})` : ''} · {c.capacity ?? '?'} seats
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="label">Driver (Optional — leave blank to schedule unassigned)</label>
              <select className="input" value={approveDriverId} onChange={e => setApproveDriverId(e.target.value)}>
                <option value="">— Schedule without driver for now —</option>
                {drivers.map(d => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="label">Admin Notes</label>
              <textarea className="input" rows={2} value={approveNotes} onChange={e => setApproveNotes(e.target.value)} placeholder="Optional dispatch note…" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button className="btn-secondary" onClick={() => setApprovingProposal(null)}>Cancel</button>
              <button
                className="btn-primary"
                onClick={confirmApproveProposal}
                disabled={saving || !approveVehicleId}
              >
                {saving ? <LoadingSpinner size="sm" /> : <Clock size={14} className="hidden" />}
                Confirm &amp; Create Trip
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
