import { useEffect, useState } from 'react'
import { Plus, UserCog, Mail, Clock, XCircle, Copy, CheckCircle, Bell } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { CompanyMember, Role } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import { formatDistanceToNow, format } from 'date-fns'

type MemberRow = CompanyMember & {
  roles: Role
  user_email?: string
}

interface InvitationRow {
  id: string
  email: string | null
  mobile: string | null
  status: string
  expires_at: string
  created_at: string
  roles: { name: string } | null
}

export default function AdminUsersPage() {
  const { profile, hasPermission } = useAuth()
  const [members, setMembers] = useState<MemberRow[]>([])
  const [invitations, setInvitations] = useState<InvitationRow[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<'members' | 'invitations'>('members')
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('')
  const [inviting, setInviting] = useState(false)
  const [lastInviteToken, setLastInviteToken] = useState<string | null>(null)
  const [showTokenModal, setShowTokenModal] = useState(false)
  const canManage = hasPermission('admin_users', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const [membersRes, rolesRes, invRes] = await Promise.all([
      supabase.from('company_members').select('*, roles(*)').order('created_at'),
      supabase.from('roles').select('*'),
      supabase.from('invitations_with_status')
        .select('id, email, mobile, status, expires_at, created_at, roles(name)')
        .order('created_at', { ascending: false })
        .limit(50),
    ])
    setMembers((membersRes.data ?? []) as any)
    setRoles(rolesRes.data ?? [])
    setInvitations((invRes.data ?? []) as any)
    setLoading(false)
  }

  async function sendInvitation() {
    if (!profile || !inviteEmail || !inviteRole) return
    setInviting(true)
    try {
      const response = await supabase.functions.invoke('admin-invitations', {
        body: {
          action: 'create',
          company_id: profile.company.id,
          email: inviteEmail.trim().toLowerCase(),
          role_key: inviteRole,
        },
      })
      if (response.error) throw new Error(response.error.message)
      const data = response.data as any
      if (data?.error) throw new Error(data.error)

      // Store the raw token to show to the inviter
      setLastInviteToken(data.invite_token)
      setShowInviteModal(false)
      setInviteEmail('')
      setInviteRole('')
      setShowTokenModal(true)
      load()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setInviting(false)
    }
  }

  async function revokeInvitation(id: string) {
    if (!confirm('Revoke this invitation? The link will stop working.')) return
    const res = await supabase.functions.invoke('admin-invitations', {
      body: { action: 'revoke', invitation_id: id, reason: 'Revoked by admin' },
    })
    if (res.error || res.data?.error) toast.error(res.data?.error ?? res.error?.message ?? 'Failed')
    else { toast.success('Invitation revoked'); load() }
  }

  async function toggleMemberStatus(m: MemberRow) {
    const ns = m.status === 'active' ? 'suspended' : 'active'
    const { error } = await supabase.from('company_members').update({ status: ns }).eq('id', m.id)
    if (error) toast.error(error.message)
    else { toast.success(`Member ${ns}`); load() }
  }

  function copyInviteLink(token: string) {
    const link = `${window.location.origin}/accept-invite?token=${token}`
    navigator.clipboard.writeText(link)
    toast.success('Invitation link copied to clipboard')
  }

  const statusBadge = (s: string) => {
    const map: Record<string, string> = {
      pending: 'badge-warning', accepted: 'badge-active',
      expired: 'badge-inactive', revoked: 'badge-danger',
    }
    return map[s] ?? 'badge-inactive'
  }

  return (
    <div>
      <PageHeader
        title="Admin Users"
        actions={canManage
          ? <button className="btn-primary" onClick={() => setShowInviteModal(true)}><Plus size={16} /> Invite Admin</button>
          : undefined}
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

      {loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner /></div>
      ) : activeTab === 'members' ? (
        <div className="card">
          {members.length === 0 ? (
            <EmptyState icon={<UserCog size={48} />} title="No admin users" />
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left">Email / User</th>
                  <th className="px-4 py-3 text-left">Role</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Joined</th>
                  {canManage && <th className="px-4 py-3 text-left">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {members.map((m: any) => (
                  <tr key={m.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-brand-100 flex items-center justify-center">
                          <UserCog size={13} className="text-brand-600" />
                        </div>
                        <div>
                          <p className="text-gray-800 font-medium text-xs font-mono">{m.user_id}</p>
                          <p className="text-gray-400 text-xs mt-0.5">
                            {m.user_id === profile?.member.user_id ? '(you)' : ''}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="badge-info">{m.roles?.name ?? '—'}</span>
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
                        {m.user_id !== profile?.member.user_id && (
                          <button
                            onClick={() => toggleMemberStatus(m)}
                            className="btn-secondary py-1 px-2 text-xs"
                          >
                            {m.status === 'active' ? 'Suspend' : 'Activate'}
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
      ) : (
        <div className="card">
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
                {invitations.map((inv: any) => (
                  <tr key={inv.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-700">
                      {inv.email ?? inv.mobile ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {inv.roles?.name ?? '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={statusBadge(inv.status)}>{inv.status}</span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {inv.status === 'pending'
                        ? formatDistanceToNow(new Date(inv.expires_at), { addSuffix: true })
                        : format(new Date(inv.expires_at), 'dd MMM HH:mm')}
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
      <Modal open={showInviteModal} onClose={() => setShowInviteModal(false)} title="Invite Admin User">
        <div className="space-y-4">
          <div>
            <label className="label">Email address *</label>
            <input
              type="email" className="input" value={inviteEmail}
              onChange={e => setInviteEmail(e.target.value)}
              placeholder="colleague@company.com"
            />
          </div>
          <div>
            <label className="label">Role *</label>
            <select className="input" value={inviteRole} onChange={e => setInviteRole(e.target.value)}>
              <option value="">— Select a role —</option>
              {roles.filter(r => r.key !== 'company_owner').map(r => (
                <option key={r.id} value={r.key}>{r.name}</option>
              ))}
            </select>
          </div>
          <p className="text-xs text-gray-500">
            An invitation token will be generated. Copy the link from the next screen and share it with the person. Valid for 7 days.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowInviteModal(false)}>Cancel</button>
            <button
              className="btn-primary"
              onClick={sendInvitation}
              disabled={inviting || !inviteEmail || !inviteRole}
            >
              {inviting ? <LoadingSpinner size="sm" /> : null} Create Invitation
            </button>
          </div>
        </div>
      </Modal>

      {/* Token display modal — shown once after creating an invitation */}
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
              This link is shown only once. The invitee visits it, creates or signs in with the invited email, and their membership is activated automatically.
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
