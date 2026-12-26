import type { Operator, Site } from '@dronez/contract'
import { useEffect, useMemo, useState } from 'react'
import { ApiError, type Api } from '../../lib/api'
import { healthBand } from '../../lib/status'
import { filterSites, missionStyle, missionsOf } from '../../lib/missions'
import { ROLE_LABEL } from '../../lib/session'

interface SitePickerProps {
  readonly api: Api
  readonly token: string
  readonly operator: Operator
  readonly onPick: (site: Site) => void
  readonly onSignOut: () => void
  readonly onUnauthorized: () => void
}

const REFRESH_MS = 5000

/** Choose a place of work. Live health and detection counts show where attention is needed. */
export function SitePicker({ api, token, operator, onPick, onSignOut, onUnauthorized }: SitePickerProps) {
  const [sites, setSites] = useState<readonly Site[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kind, setKind] = useState('all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    const load = () =>
      api.sites(token).then(
        (s) => !cancelled && (setSites(s), setError(null)),
        (err: unknown) => {
          if (cancelled) return
          if (err instanceof ApiError && err.status === 401) return onUnauthorized()
          setError(err instanceof ApiError ? err.message : 'Could not load sites')
        },
      )
    void load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [api, token, onUnauthorized])

  const missions = useMemo(() => missionsOf(sites ?? []), [sites])
  const shown = filterSites(sites ?? [], kind, query)

  return (
    <div className="picker-screen">
      <header className="picker-head">
        <div>
          <h1>Choose a site</h1>
          <p className="muted">
            Signed in as <b>{operator.displayName}</b> · {ROLE_LABEL[operator.role]}
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={onSignOut}>Sign out</button>
      </header>

      <div className="picker-filters">
        <div className="chips" role="radiogroup" aria-label="Mission type">
          <button type="button" role="radio" aria-checked={kind === 'all'} className={kind === 'all' ? 'is-active' : ''} onClick={() => setKind('all')}>
            All missions
          </button>
          {missions.map((m) => (
            <button key={m.kind} type="button" role="radio" aria-checked={kind === m.kind} className={kind === m.kind ? 'is-active' : ''} onClick={() => setKind(m.kind)}>
              <span aria-hidden="true">{missionStyle(m.kind).icon}</span> {m.label}
            </button>
          ))}
        </div>
        <input className="picker-search" type="search" placeholder="Search sites…" aria-label="Search sites" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {error && <p className="auth-error" role="alert">{error}</p>}
      {!sites && !error && <p className="muted">Loading sites…</p>}
      {sites && shown.length === 0 && <p className="muted">No sites match.</p>}

      <ul className="site-grid">
        {shown.map((s) => {
          const style = missionStyle(s.mission.kind)
          const band = healthBand(s.healthScore)
          return (
            <li key={s.id}>
              <button type="button" className="site-card" onClick={() => onPick(s)} style={{ borderTopColor: style.hue }}>
                <span className="site-mission" style={{ color: style.hue }}>
                  <span aria-hidden="true">{style.icon}</span> {s.mission.label}
                </span>
                <span className="site-name">{s.name}</span>
                <span className="site-desc">{s.description}</span>
                <span className="site-stats">
                  <span>
                    <b>{s.activeDrones}</b> active · {s.reserveDrones} reserve
                  </span>
                  <span className={`site-health health-${band}`}>Health {s.healthScore}</span>
                  <span className={s.liveDetections > 0 ? 'site-dets has-dets' : 'site-dets'}>
                    {s.liveDetections} live detection{s.liveDetections === 1 ? '' : 's'}
                  </span>
                </span>
                <span className="site-loc">
                  {s.location.lat.toFixed(4)}, {s.location.lon.toFixed(4)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
