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
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  hasPermission: (area: string, action?: 'view' | 'manage') => boolean
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<MemberProfile | null>(null)
  const [loading, setLoading] = useState(true)
  // permission cache: area -> actions[]
  const [permCache, setPermCache] = useState<Record<string, string[]>>({})

  const loadProfile = useCallback(async (userId: string) => {
    // Fetch the user's active membership with role and company
    const { data: member, error } = await supabase
      .from('company_members')
      .select(`
        *,
        roles!inner(id, key, name),
        companies!inner(id, name, timezone, status)
      `)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle()

    if (error || !member) {
      setProfile(null)
      setPermCache({})
      return
    }

    const role = (member as any).roles as Role
    const company = (member as any).companies as Company

    setProfile({ member, role, company })

    // Load permission grants for this role
    const { data: perms } = await supabase
      .from('role_permissions')
      .select('area_code, actions')
      .eq('role_id', role.id)

    const cache: Record<string, string[]> = {}
    // Start with role template permissions
    for (const p of perms ?? []) {
      cache[p.area_code] = p.actions
    }
    // Apply extra_permissions (granted beyond role template)
    for (const area of member.extra_permissions ?? []) {
      if (!cache[area]) cache[area] = ['view', 'manage']
    }
    // Remove revoked_permissions
    for (const area of member.revoked_permissions ?? []) {
      delete cache[area]
    }
    setPermCache(cache)
  }, [])

  const refreshProfile = useCallback(async () => {
    if (user) await loadProfile(user.id)
  }, [user, loadProfile])

  useEffect(() => {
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
    await supabase.auth.signOut()
    setProfile(null)
    setPermCache({})
  }

  const hasPermission = (area: string, action: 'view' | 'manage' = 'view') => {
    if (!profile) return false
    // Company owners always have everything
    if (profile.role.key === 'company_owner') return true
    const actions = permCache[area]
    if (!actions) return false
    if (action === 'view') return actions.includes('view') || actions.includes('manage')
    return actions.includes('manage')
  }

  return (
    <AuthContext.Provider value={{ session, user, profile, loading, signIn, signOut, hasPermission, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
