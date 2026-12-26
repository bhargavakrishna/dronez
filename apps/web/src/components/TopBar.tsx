import type { Operator, Site } from '@dronez/contract'
import type { ConnectionStatus } from '../hooks/useSwarmConnection'
import { missionStyle } from '../lib/missions'
import { ROLE_LABEL } from '../lib/session'
import { formatClock } from '../lib/status'

export type ViewMode = 'live' | 'map' | 'feeds' | 'camera' | 'find'

const VIEW_MODES: readonly { mode: ViewMode; label: string }[] = [
  { mode: 'live', label: 'Live' },
  { mode: 'map', label: 'Map' },
  { mode: 'feeds', label: 'All cameras' },
  { mode: 'camera', label: 'Camera control' },
  { mode: 'find', label: 'Find person' },
]

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  open: 'Connected',
  closed: 'Link lost, retrying',
}

interface TopBarProps {
  readonly site: Site
  readonly operator: Operator
  readonly timeS: number | null
  readonly notice: string | null
  readonly view: ViewMode
  readonly status: ConnectionStatus
  readonly onView: (v: ViewMode) => void
  readonly onSwitchSite: () => void
  readonly onSignOut: () => void
  /** Admins on servers with face recognition. */
  readonly onWatchlist?: () => void
  /** Admins on servers with face recognition. */
  readonly canFind: boolean
}

export function TopBar({ site, operator, timeS, notice, view, status, onView, onSwitchSite, onSignOut, onWatchlist, canFind }: TopBarProps) {
  const style = missionStyle(site.mission.kind)
  return (
    <header className="topbar">
      <h1 className="brand">Dronez</h1>
      <button type="button" className="site-badge" onClick={onSwitchSite} title="Switch site">
        <span className="site-badge-mission" style={{ color: style.hue }}>
          <span aria-hidden="true">{style.icon}</span> {site.mission.label}
        </span>
        <span className="site-badge-name">{site.name} ▾</span>
      </button>
      {timeS !== null && <span className="clock">{formatClock(timeS)}</span>}
      {notice && (
        <span className="notice" role="status">
          {notice}
        </span>
      )}
      <div className="view-switch" role="radiogroup" aria-label="Layout">
        {VIEW_MODES.filter((v) => canFind || v.mode !== 'find').map(({ mode, label }) => (
          <button key={mode} type="button" role="radio" aria-checked={view === mode} className={view === mode ? 'is-active' : ''} onClick={() => onView(mode)}>
            {label}
          </button>
        ))}
      </div>
      <span className={`link-status link-${status}`}>{STATUS_LABEL[status]}</span>
      <span className="user-chip" title={operator.username}>
        {operator.displayName} <em>{ROLE_LABEL[operator.role]}</em>
      </span>
      {onWatchlist && (
        <button type="button" className="btn-ghost small" onClick={onWatchlist}>
          Watchlist
        </button>
      )}
      <button type="button" className="btn-ghost small" onClick={onSignOut}>
        Sign out
      </button>
    </header>
  )
}
