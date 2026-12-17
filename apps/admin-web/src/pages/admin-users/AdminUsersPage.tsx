import { useEffect, useState } from 'react'
import { Plus, UserCog } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { CompanyMember, Role } from '@/lib/types'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'

type MemberRow = CompanyMember & { roles: Role }

export default function AdminUsersPage() {
  const { profile, hasPermission } = useAuth()
  const [members, setMembers] = useState<MemberRow[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [loading, setLoading] = useState(true)
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('')
  const [inviting, setInviting] = useState(false)
  const canManage = hasPermission('admin_users', 'manage')

  useEffect(() => { if (profile) load() }, [profile])

  async function load() {
    setLoading(true)
    const [membersRes, rolesRes] = await Promise.all([
      supabase.from('company_members').select('*, roles(*)').order('created_at'),
      supabase.from('roles').select('*'),
    ])
    setMembers((membersRes.data ?? []) as any)
    setRoles(rolesRes.data ?? [])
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
          email: inviteEmail,
          role_key: inviteRole,
        },
      })
      if (response.error) throw new Error(response.error.message)
      const data = response.data as any
      if (data?.error) throw new Error(data.error)
      toast.success(`Invitation sent to ${inviteEmail}`)
      setShowInviteModal(false)
      setInviteEmail('')
      setInviteRole('')
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setInviting(false)
    }
  }

  async function toggleMemberStatus(m: MemberRow) {
    const ns = m.status === 'active' ? 'suspended' : 'active'
    const { error } = await supabase.from('company_members').update({ status: ns }).eq('id', m.id)
    if (error) toast.error(error.message)
    else { toast.success(`Member ${ns}`); load() }
  }

  return (
    <div>
      <PageHeader title="Admin Users" subtitle={`${members.length} members`} actions={canManage ? <button className="btn-primary" onClick={() => setShowInviteModal(true)}><Plus size={16} /> Invite Admin</button> : undefined} />
      <div className="card">
        {loading ? <div className="flex justify-center py-16"><LoadingSpinner /></div>
          : members.length === 0 ? <EmptyState icon={<UserCog size={48} />} title="No admin users" />
          : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left">User</th>
                  <th className="px-4 py-3 text-left">Role</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Joined</th>
                  {canManage && <th className="px-4 py-3 text-left">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {members.map((m: any) => (
                  <tr key={m.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-700 font-mono text-xs">{m.user_id}</td>
                    <td className="px-4 py-3"><span className="badge-info">{m.roles?.name ?? '—'}</span></td>
                    <td className="px-4 py-3"><span className={m.status === 'active' ? 'badge-active' : 'badge-warning'}>{m.status}</span></td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{new Date(m.created_at).toLocaleDateString()}</td>
                    {canManage && (
                      <td className="px-4 py-3">
                        {m.user_id !== profile?.member.user_id && (
                          <button onClick={() => toggleMemberStatus(m)} className="btn-secondary py-1 px-2 text-xs">{m.status === 'active' ? 'Suspend' : 'Activate'}</button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>

      <Modal open={showInviteModal} onClose={() => setShowInviteModal(false)} title="Invite Admin User">
        <div className="space-y-4">
          <div><label className="label">Email address *</label><input type="email" className="input" value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} placeholder="colleague@company.com" /></div>
          <div><label className="label">Role *</label>
            <select className="input" value={inviteRole} onChange={e => setInviteRole(e.target.value)}>
              <option value="">— Select a role —</option>
              {roles.filter(r => r.key !== 'company_owner').map(r => <option key={r.id} value={r.key}>{r.name}</option>)}
            </select>
          </div>
          <p className="text-xs text-gray-500">An invitation link will be generated and you can share it with the person. It is valid for 7 days.</p>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-secondary" onClick={() => setShowInviteModal(false)}>Cancel</button>
            <button className="btn-primary" onClick={sendInvitation} disabled={inviting || !inviteEmail || !inviteRole}>{inviting ? <LoadingSpinner size="sm" /> : null} Send Invitation</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
