import type { Site } from '@dronez/contract'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { App } from './App'
import { LoginPage } from './components/auth/LoginPage'
import { SitePicker } from './components/auth/SitePicker'
import { appConfig } from './config'
import { api as createApi, ApiError } from './lib/api'
import { clearSession, loadSession, saveSession, type StoredSession } from './lib/session'

/** Sign in → choose a site → console. Each step can send you back. */
export function Root() {
  const api = useMemo(() => createApi(appConfig.apiBase), [])
  const [session, setSession] = useState<StoredSession | null>(() => loadSession(sessionStorage))
  const [site, setSite] = useState<Site | null>(null)
  const [reason, setReason] = useState<string | null>(null)

  const update = useCallback((next: StoredSession | null) => {
    setSession(next)
    if (next) saveSession(sessionStorage, next)
    else clearSession(sessionStorage)
  }, [])

  const expire = useCallback(() => {
    update(null)
    setSite(null)
    setReason('Your session ended. Please sign in again.')
  }, [update])

  const signOut = useCallback(() => {
    if (session) void api.logout(session.token)
    update(null)
    setSite(null)
    setReason(null)
  }, [api, session, update])

  // Restore the last site after a reload (the token is re-validated by the server).
  useEffect(() => {
    if (!session?.siteId || site) return
    let cancelled = false
    api.sites(session.token).then(
      (sites) => {
        if (cancelled) return
        const found = sites.find((s) => s.id === session.siteId)
        if (found) setSite(found)
        else update({ ...session, siteId: null }) // site was removed: back to the picker
      },
      (err: unknown) => !cancelled && err instanceof ApiError && err.status === 401 && expire(),
    )
    return () => {
      cancelled = true
    }
  }, [api, session, site, expire, update])

  const pick = useCallback(
    (s: Site) => {
      if (session) update({ ...session, siteId: s.id })
      setSite(s)
    },
    [session, update],
  )

  const leaveSite = useCallback(() => {
    if (session) update({ ...session, siteId: null })
    setSite(null)
  }, [session, update])

  if (!session) {
    return (
      <LoginPage
        api={api}
        reason={reason}
        onSignedIn={(s) => {
          setReason(null)
          update(s)
        }}
      />
    )
  }
  if (!site) {
    return session.siteId ? (
      <div className="picker-screen"><p className="muted">Reconnecting to your site…</p></div>
    ) : (
      <SitePicker api={api} token={session.token} operator={session.operator} onPick={pick} onSignOut={signOut} onUnauthorized={expire} />
    )
  }
  return (
    <App
      key={site.id}
      api={api}
      session={session}
      site={site}
      onSwitchSite={leaveSite}
      onSignOut={signOut}
      onUnauthorized={expire}
    />
  )
}
