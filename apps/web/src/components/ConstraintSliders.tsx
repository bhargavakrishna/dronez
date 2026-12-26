import { CONSTRAINT_LIMITS, type Command, type SwarmConstraints } from '@dronez/contract'
import { useEffect, useState } from 'react'
import { sameConstraints } from '../lib/status'

interface ConstraintSlidersProps {
  readonly constraints: SwarmConstraints
  readonly onCommand: (command: Command) => void
}

type Key = keyof SwarmConstraints

const SLIDERS: readonly { key: Key; label: string; format: (v: number) => string }[] = [
  { key: 'minSeparationM', label: 'Min separation', format: (v) => `${v.toFixed(0)} m` },
  { key: 'maxSpeedMps', label: 'Max speed', format: (v) => `${v.toFixed(1)} m/s` },
  { key: 'avoidance', label: 'Avoidance aggressiveness', format: (v) => `${Math.round(v * 100)}%` },
]

/** Debounce so a drag sends one command, not dozens. */
const SEND_DELAY_MS = 150
/** If the server never echoes the value (rejected or link down), fall back to its truth. */
const DRAFT_TTL_MS = 1500

export function ConstraintSliders({ constraints, onCommand }: ConstraintSlidersProps) {
  const [draft, setDraft] = useState<SwarmConstraints | null>(null)
  const shown = draft ?? constraints

  useEffect(() => {
    if (!draft) return
    const sendTimer = setTimeout(() => onCommand({ type: 'set_constraints', constraints: draft }), SEND_DELAY_MS)
    const expireTimer = setTimeout(() => setDraft(null), SEND_DELAY_MS + DRAFT_TTL_MS)
    return () => {
      clearTimeout(sendTimer)
      clearTimeout(expireTimer)
    }
  }, [draft, onCommand])

  // Drop the local draft only once the server reports the same values: no thumb snap-back.
  useEffect(() => {
    if (draft && sameConstraints(draft, constraints)) setDraft(null)
  }, [draft, constraints])

  return (
    <section className="panel" aria-label="Constraints">
      <h2 className="panel-title">Constraints</h2>
      {SLIDERS.map(({ key, label, format }) => {
        const limits = CONSTRAINT_LIMITS[key]
        return (
          <label key={key} className="slider">
            <span className="slider-head">
              <span>{label}</span>
              <output>{format(shown[key])}</output>
            </span>
            <input
              type="range"
              min={limits.min}
              max={limits.max}
              step={limits.step}
              value={shown[key]}
              onChange={(e) => setDraft({ ...shown, [key]: Number(e.target.value) })}
            />
          </label>
        )
      })}
    </section>
  )
}
