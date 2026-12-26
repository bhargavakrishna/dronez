import { useState, type FormEvent } from 'react'
import { ApiError, type Api } from '../../lib/api'
import type { StoredSession } from '../../lib/session'

interface LoginPageProps {
  readonly api: Api
  readonly onSignedIn: (session: StoredSession) => void
  readonly reason: string | null
}

const LAST_TENANT_KEY = 'dronez.organisation'

/** Operator sign-in. Credentials go only to the swarm server's /api/login over the same origin. */
export function LoginPage({ api, onSignedIn, reason }: LoginPageProps) {
  const [tenant, setTenant] = useState(() => localStorage.getItem(LAST_TENANT_KEY) ?? '')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.login(tenant.trim().toLowerCase(), username, password)
      localStorage.setItem(LAST_TENANT_KEY, tenant.trim().toLowerCase())
      setPassword('')
      onSignedIn({ token: res.token, operator: res.operator, expiresAt: res.expiresAt, siteId: null })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit} aria-labelledby="login-title">
        <div className="auth-brand">
          <span className="auth-logo" aria-hidden="true">◎</span>
          <div>
            <h1 id="login-title">Dronez</h1>
            <p>Swarm operations console</p>
          </div>
        </div>
        {reason && <p className="auth-reason" role="status">{reason}</p>}
        <label className="field">
          <span>Organisation</span>
          <input autoComplete="organization" autoFocus={!tenant} required maxLength={40} autoCapitalize="none" value={tenant} onChange={(e) => setTenant(e.target.value)} />
        </label>
        <label className="field">
          <span>Username</span>
          <input autoComplete="username" autoFocus={Boolean(tenant)} required maxLength={64} value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" required maxLength={256} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="auth-foot">Authorised operators only. Sessions are logged.</p>
      </form>
    </div>
  )
}
