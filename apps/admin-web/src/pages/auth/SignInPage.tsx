import { useState, FormEvent } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

type Mode = 'signin' | 'forgot' | 'forgot_sent'

export default function SignInPage() {
  const { signIn } = useAuth()
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSignIn(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const { error } = await signIn(email.trim().toLowerCase(), password)
    if (error) { setError(error); setLoading(false) }
  }

  async function handleForgot(e: FormEvent) {
    e.preventDefault()
    if (!email) { setError('Enter your email address first'); return }
    setError(null)
    setLoading(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    setLoading(false)
    if (error) setError(error.message)
    else setMode('forgot_sent')
  }

  return (
    <div className="min-h-full flex items-center justify-center bg-gray-50 py-12 px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-gray-900">CorpRovia</h1>
          <p className="mt-2 text-sm text-gray-500">Admin Portal</p>
        </div>

        <div className="card p-8">
          {mode === 'signin' && (
            <>
              <h2 className="text-xl font-semibold text-gray-900 mb-6">Sign in to your account</h2>
              <form onSubmit={handleSignIn} className="space-y-4">
                <div>
                  <label className="label">Email address</label>
                  <input
                    type="email" className="input" value={email}
                    onChange={e => setEmail(e.target.value)}
                    required autoComplete="email" placeholder="admin@company.com"
                  />
                </div>
                <div>
                  <label className="label">Password</label>
                  <input
                    type="password" className="input" value={password}
                    onChange={e => setPassword(e.target.value)}
                    required autoComplete="current-password"
                  />
                </div>
                {error && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>
                )}
                <button type="submit" disabled={loading} className="btn-primary w-full justify-center">
                  {loading ? <LoadingSpinner size="sm" /> : null} Sign in
                </button>
              </form>
              <button
                onClick={() => { setMode('forgot'); setError(null) }}
                className="mt-4 w-full text-center text-sm text-brand-600 hover:text-brand-700"
              >
                Forgot your password?
              </button>
            </>
          )}

          {mode === 'forgot' && (
            <>
              <h2 className="text-xl font-semibold text-gray-900 mb-2">Reset password</h2>
              <p className="text-sm text-gray-500 mb-6">Enter your email and we'll send you a reset link.</p>
              <form onSubmit={handleForgot} className="space-y-4">
                <div>
                  <label className="label">Email address</label>
                  <input
                    type="email" className="input" value={email}
                    onChange={e => setEmail(e.target.value)}
                    required placeholder="admin@company.com"
                  />
                </div>
                {error && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>
                )}
                <button type="submit" disabled={loading} className="btn-primary w-full justify-center">
                  {loading ? <LoadingSpinner size="sm" /> : null} Send reset link
                </button>
              </form>
              <button
                onClick={() => { setMode('signin'); setError(null) }}
                className="mt-4 w-full text-center text-sm text-gray-500 hover:text-gray-700"
              >
                ← Back to sign in
              </button>
            </>
          )}

          {mode === 'forgot_sent' && (
            <div className="text-center space-y-4">
              <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mx-auto">
                <span className="text-2xl">✉️</span>
              </div>
              <h2 className="text-lg font-semibold text-gray-900">Check your email</h2>
              <p className="text-sm text-gray-500">
                We sent a password reset link to <strong>{email}</strong>.
                Check your inbox and click the link to set a new password.
              </p>
              <button
                onClick={() => { setMode('signin'); setError(null) }}
                className="btn-secondary w-full justify-center"
              >
                Back to sign in
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
