import { FORMATIONS, type Command, type Formation } from '@dronez/contract'
import { FORMATION_LABELS } from '../lib/status'

interface FormationPaletteProps {
  readonly current: Formation
  /** Sites with real drones fly them one by one; formations are for swarms. */
  readonly swarm: boolean
  readonly onCommand: (command: Command) => void
}

/** Tiny glyph per formation so the palette reads at a glance. */
const GLYPHS: Record<Formation, readonly (readonly [number, number])[]> = {
  v: [[12, 5], [8, 10], [16, 10], [4, 15], [20, 15]],
  grid: [[6, 6], [12, 6], [18, 6], [6, 12], [12, 12], [18, 12], [6, 18], [12, 18], [18, 18]],
  ring: [[12, 4], [18, 7], [20, 13], [16, 19], [8, 19], [4, 13], [6, 7]],
  dispersion: [[5, 6], [14, 4], [20, 10], [9, 12], [16, 17], [4, 18], [11, 20]],
}

function Glyph({ formation }: { readonly formation: Formation }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
      {GLYPHS[formation].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.8" fill="currentColor" />
      ))}
    </svg>
  )
}

export function FormationPalette({ current, swarm, onCommand }: FormationPaletteProps) {
  if (!swarm) {
    return (
      <section className="panel" aria-label="Movement">
        <h2 className="panel-title">Movement</h2>
        <p className="hint">Right-click the map to send the drone there.</p>
      </section>
    )
  }
  return (
    <section className="panel" aria-label="Formation">
      <h2 className="panel-title">Formation</h2>
      <div className="formation-grid" role="radiogroup">
        {FORMATIONS.map((f) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={f === current}
            className={`formation-btn${f === current ? ' is-active' : ''}`}
            onClick={() => onCommand({ type: 'set_formation', formation: f })}
          >
            <Glyph formation={f} />
            <span>{FORMATION_LABELS[f]}</span>
          </button>
        ))}
      </div>
      <p className="hint">Right-click the map to move the swarm there.</p>
    </section>
  )
}
