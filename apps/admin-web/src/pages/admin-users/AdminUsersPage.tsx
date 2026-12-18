import { useEffect, useState, useCallback } from 'react'
import { Plus, UserCog, Mail, XCircle, Copy, CheckCircle, Shield } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { CompanyMember, PermissionArea, Role } from '@/lib/types'
import { formatDateTimeInZone } from '@/lib/time'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { ErrorState, PermissionDeniedState } from '@/components/states/StateViews'
import { formatDistanceToNow, format } from 'date-fns'

type MemberRow = CompanyMember & {
  roles: Role
  user_email?: string | null
  user_phone?: string | null
}

interface InvitationRow {
  id: string
  email: string | null
  mobile: string | null
  status: string
  expires_at: string
  created_at: string
  extra_permissions: string[] | null
  roles: { name: string } | null
}

const INVITE_CREATE_ERRORS: Record<string, string> = {
  already_member: 'This person is already a member of your company.',
  open_invitation_exists: 'An open pending invitation already exists for this email or mobile.',
  owner_role_not_assignable: 'Only a Company Owner can invite another Company Owner.',
  extra_permission_not_allowed: 'You cannot grant extra permissions that you do not hold yourself.',
  permission_denied: 'You do not have permission to invite admins.',
}

export default function AdminUsersPage() {
  const { profile, hasPermission } = useAuth()
  const tz = profile?.company.timezone ?? 'UTC'
  const canView = hasPermission('admin_users', 'view')
  const canManage = hasPermission('admin_users', 'manage')
  const isOwner = profile?.role.key === 'company_owner'

  const [members, setMembers] = useState<MemberRow[]>([])
  const [invitations, setInvitations] = useState<InvitationRow[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [areas, setAreas] = useState<PermissionArea[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'members' | 'invitations'>('members')

  // Invite modal
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteMobile, setInviteMobile] = useState('')
  const [inviteRole, setInviteRole] = useState('')
  const [inviteExtra, setInviteExtra] = useState<string[]>([])
  const [inviting, setInviting] = useState(false)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [lastInviteToken, setLastInviteToken] = useState<string | null>(null)
  const [showTokenModal, setShowTokenModal] = useState(false)

  // Edit member modal
  const [editingMember, setEditingMember] = useState<MemberRow | null>(null)
  const [editRoleKey, setEditRoleKey] = useState('')
  const [editExtra, setEditExtra] = useState<string[]>([])
  const [editRevoked, setEditRevoked] = useState<string[]>([])
  const [savingMember, setSavingMember] = useState(false)

  const load = useCallback(async () => {
    if (!profile || !canView) return
    setLoading(true)
    setError(null)
    try {
      const [membersRes, rolesRes, areasRes, invRes] = await Promise.all([
        supabase.functions.invoke('admin-members', {
          body: { action: 'list', company_id: profile.company.id },
        }),
        supabase.from('roles').select('*').order('name'),
        supabase.from('permission_areas').select('*').order('name'),
        supabase
          .from('invitations_with_status')
          .select('id, email, mobile, status, expires_at, created_at, extra_permissions, roles(name)')
          .eq('company_id', profile.company.id)
          .order('created_at', { ascending: false })
          .limit(50),
      ])

      if (rolesRes.error) throw new Error(rolesRes.error.message)
      if (areasRes.error) throw new Error(areasRes.error.message)
      if (invRes.error) throw new Error(invRes.error.message)

      if (membersRes.error || membersRes.data?.error) {
        // Fallback to direct read if edge function is unavailable
        const directMembers = await supabase
          .from('company_members')
          .select('*, roles(*)')
          .eq('company_id', profile.company.id)
          .order('created_at')
        if (directMembers.error) throw new Error(directMembers.error.message)
        setMembers((directMembers.data ?? []) as any)
      } else {
        setMembers((membersRes.data?.members ?? []) as MemberRow[])
      }

      setRoles(rolesRes.data ?? [])
      setAreas(areasRes.data ?? [])
      setInvitations((invRes.data ?? []) as any)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load admin users')
    } finally {
      setLoading(false)
    }
  }, [profile, canView])

  useEffect(() => {
    if (profile && canView) load()
  }, [profile, canView, load])

  async function sendInvitation() {
    if (!profile || (!inviteEmail.trim() && !inviteMobile.trim()) || !inviteRole) return
    setInviting(true)
    setInviteError(null)
    try {
      const response = await supabase.functions.invoke('admin-invitations', {
        body: {
          action: 'create',
          company_id: profile.company.id,
          email: inviteEmail.trim().toLowerCase() || undefined,
          mobile: inviteMobile.trim() || undefined,
          role_key: inviteRole,
          extra_permissions: inviteExtra,
        },
      })
      if (response.error) throw new Error(response.error.message)
      const data = response.data as any
      if (data?.error) {
        throw new Error(INVITE_CREATE_ERRORS[data.error] ?? data.error)
      }

      setLastInviteToken(data.invite_token)
      setShowInviteModal(false)
      setInviteEmail('')
      setInviteMobile('')
      setInviteRole('')
      setInviteExtra([])
      setShowTokenModal(true)
      load()
    } catch (err: any) {
      setInviteError(err.message)
    } finally {
      setInviting(false)
    }
  }

  async function revokeInvitation(id: string) {
    if (!confirm('Revoke this invitation? The link will stop working immediately.')) return
    const res = await supabase.functions.invoke('admin-invitations', {
      body: { action: 'revoke', invitation_id: id, reason: 'Revoked by admin' },
    })
    if (res.error || res.data?.error) toast.error(res.data?.error ?? res.error?.message ?? 'Failed')
    else {
      toast.success('Invitation revoked')
      load()
    }
  }

  async function toggleMemberStatus(m: MemberRow) {
    if (!profile) return
    const nextStatus = m.status === 'active' ? 'suspended' : 'active'
    const label = m.user_email ?? m.user_phone ?? m.user_id
    if (nextStatus === 'suspended' && !confirm(`Suspend access for ${label}?`)) return

    const res = await supabase.functions.invoke('admin-members', {
      body: {
        action: 'update_member',
        company_id: profile.company.id,
        member_id: m.id,
        status: nextStatus,
      },
    })
    if (res.error || res.data?.error) {
      toast.error(res.data?.message ?? res.data?.error ?? res.error?.message ?? 'Update failed')
    } else {
      toast.success(`Member ${nextStatus}`)
      load()
    }
  }

  function openEditMember(m: MemberRow) {
    setEditingMember(m)
    setEditRoleKey(m.roles?.key ?? '')
    setEditExtra(m.extra_permissions ?? [])
    setEditRevoked(m.revoked_permissions ?? [])
  }

  async function saveMemberAccess() {
    if (!profile || !editingMember) return
    setSavingMember(true)
    const res = await supabase.functions.invoke('admin-members', {
      body: {
        action: 'update_member',
        company_id: profile.company.id,
        member_id: editingMember.id,
        role_key: editRoleKey,
        extra_permissions: editExtra,
        revoked_permissions: editRevoked,
      },
    })
    setSavingMember(false)
    if (res.error || res.data?.error) {
      toast.error(res.data?.message ?? res.data?.error ?? res.error?.message ?? 'Failed to update member')
    } else {
      toast.success('Member role and permissions updated')
      setEditingMember(null)
      load()
    }
  }

  function copyInviteLink(token: string) {
    const link = `${window.location.origin}/accept-invite?token=${token}`
    navigator.clipboard.writeText(link)
    toast.success('Invitation link copied to clipboard')
  }

  if (!canView) {
    return <PermissionDeniedState area="Admin Users" roleName={profile?.role.name} />
  }

  const statusBadge = (s: string) => {
    const map: Record<string, string> = {
      pending: 'badge-warning',
      accepted: 'badge-active',
      expired: 'badge-inactive',
      revoked: 'badge-danger',
    }
    return map[s] ?? 'badge-inactive'
  }

  const manageableAreas = areas.filter(a => hasPermission(a.code, 'manage'))

  return (
    <div>
      <PageHeader
        title="Admin Users"
        subtitle="Manage team roles, permissions and tenant-scoped invitations"
        actions={canManage ? (
          <button
            className="btn-primary"
            onClick={() => {
              setInviteError(null)
              setInviteEmail('')
              setInviteMobile('')
              setInviteRole('')
              setInviteExtra([])
              setShowInviteModal(true)
            }}
          >
            <Plus size={16} /> Invite Admin
          </button>
        ) : undefined}
      />

      {/* Tabs */}
      <div className="flex gap-1 mb-4 border-b border-gray-200">
        {(['members', 'invitations'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px ${
              activeTab === tab
                ? 'border-brand-600 text-brand-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab === 'members' ? `Members (${members.length})` : `Invitations (${invitations.length})`}
          </button>
        ))}
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner /></div>
      ) : activeTab === 'members' ? (
        <div className="card overflow-x-auto">
          {members.length === 0 ? (
            <EmptyState icon={<UserCog size={48} />} title="No admin users" />
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left">User</th>
                  <th className="px-4 py-3 text-left">Role</th>
                  <th className="px-4 py-3 text-left">Custom Grants</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Joined</th>
                  {canManage && <th className="px-4 py-3 text-left">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {members.map(m => (
                  <tr key={m.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-full bg-brand-100 flex items-center justify-center shrink-0">
                          <UserCog size={13} className="text-brand-600" />
                        </div>
                        <div>
                          <p className="text-gray-900 font-medium text-sm">
                            {m.user_email ?? m.user_phone ?? m.user_id}
                            {m.user_id === profile?.member.user_id && (
                              <span className="ml-1.5 text-xs text-brand-600">(you)</span>
                            )}
                          </p>
                          {(m.user_email || m.user_phone) && (
                            <p className="text-gray-400 text-[11px] font-mono">{m.user_id}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="badge-info">{m.roles?.name ?? '—'}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500">
                      {(m.extra_permissions?.length ?? 0) > 0 && (
                        <span className="text-green-700">+{m.extra_permissions.join(', ')}</span>
                      )}
                      {(m.revoked_permissions?.length ?? 0) > 0 && (
                        <span className="text-red-600 ml-2">-{m.revoked_permissions.join(', ')}</span>
                      )}
                      {!(m.extra_permissions?.length) && !(m.revoked_permissions?.length) && 'Default'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={m.status === 'active' ? 'badge-active' : 'badge-warning'}>
                        {m.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {format(new Date(m.created_at), 'dd MMM yyyy')}
                    </td>
                    {canManage && (
                      <td className="px-4 py-3">
                        <div className="flex gap-2">
                          <button
                            onClick={() => openEditMember(m)}
                            className="btn-secondary py-1 px-2 text-xs"
                          >
                            <Shield size={12} /> Permissions
                          </button>
                          {m.user_id !== profile?.member.user_id && (
                            <button
                              onClick={() => toggleMemberStatus(m)}
                              className="btn-secondary py-1 px-2 text-xs"
                            >
                              {m.status === 'active' ? 'Suspend' : 'Activate'}
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="card overflow-x-auto">
          {invitations.length === 0 ? (
            <EmptyState
              icon={<Mail size={48} />}
              title="No invitations"
              description="Invite admins using the button above."
            />
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left">Email / Mobile</th>
                  <th className="px-4 py-3 text-left">Role</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Expires</th>
                  <th className="px-4 py-3 text-left">Sent</th>
                  {canManage && <th className="px-4 py-3 text-left">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {invitations.map(inv => (
                  <tr key={inv.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-700">{inv.email ?? inv.mobile ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{inv.roles?.name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={statusBadge(inv.status)}>{inv.status}</span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {inv.status === 'pending'
                        ? formatDistanceToNow(new Date(inv.expires_at), { addSuffix: true })
                        : formatDateTimeInZone(inv.expires_at, tz)}
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {formatDistanceToNow(new Date(inv.created_at), { addSuffix: true })}
                    </td>
                    {canManage && (
                      <td className="px-4 py-3">
                        {inv.status === 'pending' && (
                          <button
                            onClick={() => revokeInvitation(inv.id)}
                            className="btn-secondary py-1 px-2 text-xs text-red-600"
                          >
                            <XCircle size={12} /> Revoke
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Invite modal */}
      <Modal open={showInviteModal} onClose={() => setShowInviteModal(false)} title="Invite Admin User" size="lg">
        <div className="space-y-4">
          {inviteError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{inviteError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Email address</label>
              <input
                type="email"
                className="input"
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                placeholder="colleague@company.com"
              />
            </div>
            <div>
              <label className="label">Or Mobile number</label>
              <input
                type="tel"
                className="input"
                value={inviteMobile}
                onChange={e => setInviteMobile(e.target.value)}
                placeholder="+91 98765 43210"
              />
            </div>
          </div>
          <div>
            <label className="label">Role *</label>
            <select className="input" value={inviteRole} onChange={e => setInviteRole(e.target.value)}>
              <option value="">— Select a role —</option>
              {roles.filter(r => isOwner || r.key !== 'company_owner').map(r => (
                <option key={r.id} value={r.key}>{r.name}</option>
              ))}
            </select>
          </div>

          {manageableAreas.length > 0 && (
            <div>
              <label className="label">Extra Permissions (optional)</label>
              <div className="grid grid-cols-2 gap-2 p-3 bg-gray-50 rounded-lg">
                {manageableAreas.map(area => (
                  <label key={area.code} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inviteExtra.includes(area.code)}
                      onChange={e => {
                        setInviteExtra(prev =>
                          e.target.checked ? [...prev, area.code] : prev.filter(c => c !== area.code),
                        )
                      }}
                    />
                    {area.name}
                  </label>
                ))}
              </div>
            </div>
          )}

          <p className="text-xs text-gray-500">
            An invitation token will be generated (valid for 7 days). Share the link securely with the invitee.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowInviteModal(false)}>Cancel</button>
            <button
              className="btn-primary"
              onClick={sendInvitation}
              disabled={inviting || (!inviteEmail.trim() && !inviteMobile.trim()) || !inviteRole}
            >
              {inviting ? <LoadingSpinner size="sm" /> : null} Create Invitation
            </button>
          </div>
        </div>
      </Modal>

      {/* Edit member role & permissions modal */}
      <Modal open={Boolean(editingMember)} onClose={() => setEditingMember(null)} title="Edit Member Role & Permissions" size="lg">
        {editingMember && (
          <div className="space-y-4">
            <div className="p-3 bg-gray-50 rounded-lg text-sm">
              <p className="font-medium text-gray-900">{editingMember.user_email ?? editingMember.user_phone ?? editingMember.user_id}</p>
            </div>
            <div>
              <label className="label">Role</label>
              <select
                className="input"
                value={editRoleKey}
                onChange={e => setEditRoleKey(e.target.value)}
                disabled={!isOwner && editingMember.roles?.key === 'company_owner'}
              >
                {roles.filter(r => isOwner || r.key !== 'company_owner').map(r => (
                  <option key={r.id} value={r.key}>{r.name}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="label">Extra Granted Areas</label>
                <div className="space-y-1.5 p-3 bg-gray-50 rounded-lg max-h-48 overflow-y-auto">
                  {manageableAreas.map(area => (
                    <label key={area.code} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editExtra.includes(area.code)}
                        onChange={e => {
                          setEditExtra(prev =>
                            e.target.checked ? [...prev, area.code] : prev.filter(c => c !== area.code),
                          )
                          if (e.target.checked) {
                            setEditRevoked(prev => prev.filter(c => c !== area.code))
                          }
                        }}
                      />
                      {area.name}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className="label">Revoked Areas</label>
                <div className="space-y-1.5 p-3 bg-gray-50 rounded-lg max-h-48 overflow-y-auto">
                  {areas.map(area => (
                    <label key={area.code} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editRevoked.includes(area.code)}
                        onChange={e => {
                          setEditRevoked(prev =>
                            e.target.checked ? [...prev, area.code] : prev.filter(c => c !== area.code),
                          )
                          if (e.target.checked) {
                            setEditExtra(prev => prev.filter(c => c !== area.code))
                          }
                        }}
                      />
                      {area.name}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button className="btn-secondary" onClick={() => setEditingMember(null)}>Cancel</button>
              <button className="btn-primary" onClick={saveMemberAccess} disabled={savingMember}>
                {savingMember ? <LoadingSpinner size="sm" /> : null} Save Access
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Token display modal */}
      <Modal open={showTokenModal} onClose={() => { setShowTokenModal(false); setLastInviteToken(null) }} title="Share this invitation link">
        {lastInviteToken && (
          <div className="space-y-4">
            <div className="p-3 bg-green-50 border border-green-200 rounded-lg flex items-center gap-2">
              <CheckCircle size={16} className="text-green-600 shrink-0" />
              <p className="text-sm text-green-700">Invitation created. Share the link below with the invitee.</p>
            </div>

            <div>
              <label className="label">Invitation link</label>
              <div className="flex gap-2">
                <input
                  className="input flex-1 font-mono text-xs"
                  readOnly
                  value={`${window.location.origin}/accept-invite?token=${lastInviteToken}`}
                />
                <button
                  className="btn-secondary shrink-0"
                  onClick={() => copyInviteLink(lastInviteToken)}
                >
                  <Copy size={14} /> Copy
                </button>
              </div>
            </div>

            <p className="text-xs text-gray-500">
              This link is shown only once. The invitee visits it, signs up or signs in with the invited identity, and their membership is activated automatically.
            </p>

            <div className="flex justify-end">
              <button
                className="btn-primary"
                onClick={() => { copyInviteLink(lastInviteToken); setShowTokenModal(false); setLastInviteToken(null) }}
              >
                <Copy size={14} /> Copy link &amp; close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
