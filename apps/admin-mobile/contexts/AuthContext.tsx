import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

interface Company { id: string; name: string; timezone: string }
interface Role { id: string; key: string; name: string }
interface Member { id: string; company_id: string; role_id: string; status: string }

interface Profile { member: Member; role: Role; company: Company }

interface AuthCtx {
  session: Session | null
  user: User | null
  profile: Profile | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  hasPermission: (area: string, action?: 'view' | 'manage') => boolean
}

const AuthContext = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [permCache, setPermCache] = useState<Record<string, string[]>>({})
  const [loading, setLoading] = useState(true)

  const loadProfile = useCallback(async (userId: string) => {
    const { data: member } = await supabase
      .from('company_members')
      .select('*, roles!inner(id,key,name), companies!inner(id,name,timezone)')
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle()

    if (!member) { setProfile(null); setPermCache({}); return }

    const role = (member as any).roles as Role
    const company = (member as any).companies as Company
    setProfile({ member, role, company })

    const { data: perms } = await supabase
      .from('role_permissions')
      .select('area_code, actions')
      .eq('role_id', role.id)

    const cache: Record<string, string[]> = {}
    for (const p of perms ?? []) cache[p.area_code] = p.actions
    for (const a of (member as any).extra_permissions ?? []) { if (!cache[a]) cache[a] = ['view', 'manage'] }
    for (const a of (member as any).revoked_permissions ?? []) delete cache[a]
    setPermCache(cache)
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session); setUser(session?.user ?? null)
      if (session?.user) loadProfile(session.user.id).finally(() => setLoading(false))
      else setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      setSession(session); setUser(session?.user ?? null)
      if (session?.user) loadProfile(session.user.id)
      else { setProfile(null); setPermCache({}) }
    })
    return () => subscription.unsubscribe()
  }, [loadProfile])

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return { error: error?.message ?? null }
  }

  const signOut = async () => {
    await supabase.auth.signOut()
    setProfile(null); setPermCache({})
  }

  const hasPermission = (area: string, action: 'view' | 'manage' = 'view') => {
    if (!profile) return false
    if (profile.role.key === 'company_owner') return true
    const actions = permCache[area]
    if (!actions) return false
    return action === 'view' ? actions.includes('view') || actions.includes('manage') : actions.includes('manage')
  }

  return (
    <AuthContext.Provider value={{ session, user, profile, loading, signIn, signOut, hasPermission }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be inside AuthProvider')
  return ctx
}
