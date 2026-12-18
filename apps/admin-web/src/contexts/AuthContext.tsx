import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { Company, CompanyMember, Role } from '@/lib/types'

interface MemberProfile {
  member: CompanyMember
  role: Role
  company: Company
}

interface AuthContextValue {
  session: Session | null
  user: User | null
  profile: MemberProfile | null
  loading: boolean
  profileLoading: boolean
  profileError: string | null
  demoMode: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  hasPermission: (area: string, action?: 'view' | 'manage') => boolean
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true'

const demoProfile: MemberProfile = {
  member: {
    id: '00000000-0000-4000-8000-000000000001',
    company_id: '00000000-0000-4000-8000-000000000002',
    role_id: '00000000-0000-4000-8000-000000000003',
    user_id: '00000000-0000-4000-8000-000000000004',
    status: 'active',
    extra_permissions: [],
    revoked_permissions: [],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
  role: {
    id: '00000000-0000-4000-8000-000000000003',
    key: 'company_owner',
    name: 'Company Admin',
    description: 'Demo company administrator',
  },
  company: {
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Demo Transport Company',
    timezone: 'Asia/Kolkata',
    status: 'active',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<MemberProfile | null>(DEMO_MODE ? demoProfile : null)
  const [loading, setLoading] = useState(!DEMO_MODE)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  // permission cache: area -> actions[]
  const [permCache, setPermCache] = useState<Record<string, string[]>>({})

  const loadProfile = useCallback(async (userId: string) => {
    setProfileLoading(true)
    setProfileError(null)
    try {
      const { data: member, error } = await supabase
        .from('company_members')
        .select(`
          *,
          roles!inner(id, key, name, description),
          companies!inner(id, name, timezone, status, created_at, updated_at)
        `)
        .eq('user_id', userId)
        .eq('status', 'active')
        .limit(1)
        .maybeSingle()

      if (error) {
        setProfile(null)
        setPermCache({})
        setProfileError(error.message)
        return
      }

      if (!member) {
        setProfile(null)
        setPermCache({})
        setProfileError('No active company membership was found for this account.')
        return
      }

      const role = (member as any).roles as Role
      const company = (member as any).companies as Company

      if (company.status === 'suspended') {
        setProfile(null)
        setPermCache({})
        setProfileError('This company account is currently suspended.')
        return
      }

      setProfile({ member, role, company })

      const { data: perms, error: permErr } = await supabase
        .from('role_permissions')
        .select('area_code, actions')
        .eq('role_id', role.id)

      if (permErr) {
        setProfileError(permErr.message)
        setPermCache({})
        return
      }

      const cache: Record<string, string[]> = {}
      for (const p of perms ?? []) {
        cache[p.area_code] = p.actions
      }
      for (const area of member.extra_permissions ?? []) {
        cache[area] = ['view', 'manage']
      }
      for (const area of member.revoked_permissions ?? []) {
        delete cache[area]
      }
      setPermCache(cache)
    } catch (err: any) {
      setProfile(null)
      setPermCache({})
      setProfileError(err?.message ?? 'Failed to load company profile.')
    } finally {
      setProfileLoading(false)
    }
  }, [])

  const refreshProfile = useCallback(async () => {
    if (DEMO_MODE) return
    const targetUserId = user?.id ?? (await supabase.auth.getSession()).data.session?.user?.id
    if (targetUserId) {
      await loadProfile(targetUserId)
    }
  }, [user, loadProfile])

  useEffect(() => {
    if (DEMO_MODE) {
      setLoading(false)
      return
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setUser(session?.user ?? null)
      if (session?.user) {
        loadProfile(session.user.id).finally(() => setLoading(false))
      } else {
        setLoading(false)
      }
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
      setUser(session?.user ?? null)
      if (session?.user) {
        loadProfile(session.user.id)
      } else {
        setProfile(null)
        setProfileError(null)
        setPermCache({})
      }
    })

    return () => subscription.unsubscribe()
  }, [loadProfile])

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) return { error: error.message }
    return { error: null }
  }

  const signOut = async () => {
    if (DEMO_MODE) return
    await supabase.auth.signOut()
    setProfile(null)
    setProfileError(null)
    setPermCache({})
  }

  const hasPermission = (area: string, action: 'view' | 'manage' = 'view') => {
    if (DEMO_MODE) return true
    if (!profile) return false
    if (profile.role.key === 'company_owner' && !profile.member.revoked_permissions?.includes(area)) {
      return true
    }
    const actions = permCache[area]
    if (!actions) return false
    if (action === 'view') return actions.includes('view') || actions.includes('manage')
    return actions.includes('manage')
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        loading,
        profileLoading,
        profileError,
        demoMode: DEMO_MODE,
        signIn,
        signOut,
        hasPermission,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
