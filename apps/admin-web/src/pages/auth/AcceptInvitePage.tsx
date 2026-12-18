// Invitation acceptance page.
// URL: /accept-invite?token=<raw_token>
// The raw token comes from the invitation link. This page passes it to
// the admin-invitations Edge Function to verify identity and create membership.

import { useState, useEffect, FormEvent } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

type Step = 'loading' | 'sign_up' | 'sign_in' | 'accepting' | 'done' | 'error'

const INVITE_ERRORS: Record<string, string> = {
  invalid_token: 'This invitation link is invalid or could not be found.',
  invitation_revoked: 'This invitation has been revoked by an administrator.',
  already_accepted: 'This invitation has already been accepted.',
  invitation_expired: 'This invitation link has expired. Ask an administrator for a new invite.',
  identity_unverified: 'Your email or phone must be verified before accepting this invitation.',
  identity_mismatch: 'The signed-in account does not match the invited email or mobile number.',
  already_member: 'This account is already a member of the company.',
}

export default function AcceptInvitePage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { refreshProfile } = useAuth()
  const token = params.get('token') ?? ''

  const [step, setStep] = useState<Step>('loading')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [loading, setLoading] = useState(false)
  const [hasSession, setHasSession] = useState(false)

  useEffect(() => {
    if (!token) {
      setStep('error')
      setErrorMsg('No invitation token in the URL.')
      return
    }
    supabase.auth.getSession().then(({ data: { session } }) => {
      setHasSession(Boolean(session))
      if (session) setStep('accepting')
      else setStep('sign_up')
    })
  }, [token])

  useEffect(() => {
    if (step === 'accepting') acceptInvitation()
  }, [step])

  async function acceptInvitation() {
    setLoading(true)
    const res = await supabase.functions.invoke('admin-invitations', {
      body: { action: 'accept', token },
    })
    setLoading(false)
    const code = res.data?.error as string | undefined
    if (res.error || code) {
      setStep('error')
      setErrorMsg((code && INVITE_ERRORS[code]) ?? code ?? res.error?.message ?? 'Invitation acceptance failed')
    } else {
      await refreshProfile()
      setStep('done')
      setTimeout(() => navigate('/'), 1500)
    }
  }

  async function handleSignUp(e: FormEvent) {
    e.preventDefault()
    if (password.length < 8) { setErrorMsg('Password must be at least 8 characters'); return }
    setErrorMsg('')
    setLoading(true)
    const { data, error } = await supabase.auth.signUp({ email: email.trim().toLowerCase(), password })
    setLoading(false)
    if (error) { setErrorMsg(error.message); return }
    if (!data.session) {
      setStep('error')
      setErrorMsg('Please verify your email address using the confirmation link sent to your inbox, then reopen this invitation link.')
      return
    }
    setHasSession(true)
    setStep('accepting')
  }

  async function handleSignIn(e: FormEvent) {
    e.preventDefault()
    setErrorMsg('')
    setLoading(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
    setLoading(false)
    if (error) { setErrorMsg(error.message); return }
    setHasSession(true)
    setStep('accepting')
  }

  async function switchAccount() {
    await supabase.auth.signOut()
    setHasSession(false)
    setErrorMsg('')
    setStep('sign_in')
  }

  return (
    <div className="min-h-full flex items-center justify-center bg-gray-50 py-12 px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-gray-900">CorpRovia</h1>
          <p className="mt-1 text-sm text-gray-500">You've been invited to join as an Admin</p>
        </div>

        <div className="card p-8">
          {(step === 'loading' || step === 'accepting') && (
            <div className="flex flex-col items-center gap-4 py-6">
              <LoadingSpinner size="lg" />
              <p className="text-sm text-gray-500">{step === 'loading' ? 'Loading invitation…' : 'Accepting invitation…'}</p>
            </div>
          )}

          {step === 'done' && (
            <div className="text-center space-y-4">
              <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mx-auto text-2xl">🎉</div>
              <h2 className="text-lg font-semibold text-gray-900">Welcome to CorpRovia!</h2>
              <p className="text-sm text-gray-500">Your membership is active. Redirecting to the dashboard…</p>
            </div>
          )}

          {step === 'error' && (
            <div className="text-center space-y-4">
              <div className="w-14 h-14 bg-red-100 rounded-full flex items-center justify-center mx-auto text-2xl">❌</div>
              <h2 className="text-lg font-semibold text-gray-900">Invitation error</h2>
              <p className="text-sm text-red-600">{errorMsg}</p>
              {hasSession && (
                <button onClick={switchAccount} className="btn-secondary w-full justify-center">
                  Sign in with a different account
                </button>
              )}
            </div>
          )}

          {(step === 'sign_up' || step === 'sign_in') && (
            <>
              <div className="flex border border-gray-200 rounded-lg p-1 mb-6 gap-1">
                <button
                  className={`flex-1 py-2 text-sm font-medium rounded-md transition ${step === 'sign_up' ? 'bg-brand-600 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
                  onClick={() => { setStep('sign_up'); setErrorMsg('') }}
                >
                  New account
                </button>
                <button
                  className={`flex-1 py-2 text-sm font-medium rounded-md transition ${step === 'sign_in' ? 'bg-brand-600 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
                  onClick={() => { setStep('sign_in'); setErrorMsg('') }}
                >
                  Existing account
                </button>
              </div>

              <form onSubmit={step === 'sign_up' ? handleSignUp : handleSignIn} className="space-y-4">
                <div>
                  <label className="label">Email address</label>
                  <input
                    type="email" className="input" value={email}
                    onChange={e => setEmail(e.target.value)}
                    required placeholder="Must match the invited email"
                  />
                </div>
                <div>
                  <label className="label">Password</label>
                  <input
                    type="password" className="input" value={password}
                    onChange={e => setPassword(e.target.value)}
                    required minLength={step === 'sign_up' ? 8 : 1}
                    placeholder={step === 'sign_up' ? 'At least 8 characters' : 'Your password'}
                  />
                </div>
                {errorMsg && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{errorMsg}</div>
                )}
                <button type="submit" disabled={loading} className="btn-primary w-full justify-center">
                  {loading ? <LoadingSpinner size="sm" /> : null}
                  {step === 'sign_up' ? 'Create account & accept' : 'Sign in & accept'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
