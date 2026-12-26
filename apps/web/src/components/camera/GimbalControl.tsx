import { GIMBAL_LIMITS, type Command, type Gimbal } from '@dronez/contract'
import { useEffect, useRef, useState } from 'react'
import { clampGimbal, GIMBAL_PRESETS, gimbalLabel, sameGimbal } from '../../lib/gimbal'

interface GimbalControlProps {
  readonly droneId: string
  readonly current: Gimbal
  readonly disabled: boolean
  readonly onCommand: (c: Command) => void
}

/** Slider drags send at most one command per this interval (the server limits command rate). */
const SEND_DEBOUNCE_MS = 250

/** Points the camera: tilt from straight down to the horizon, pan left/right, for one drone or the swarm. */
export function GimbalControl({ droneId, current, disabled, onCommand }: GimbalControlProps) {
  const [draft, setDraft] = useState<Gimbal>(current)
  const [allDrones, setAllDrones] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const editing = useRef(false)

  // Follow the drone's reported pose unless the operator is mid-drag.
  useEffect(() => {
    if (!editing.current) setDraft(current)
  }, [current.pitchDeg, current.yawOffsetDeg, droneId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])

  const send = (g: Gimbal, now = false) => {
    const next = clampGimbal(g)
    setDraft(next)
    if (timer.current) clearTimeout(timer.current)
    const fire = () => {
      editing.current = false
      onCommand(allDrones ? { type: 'set_gimbal', gimbal: next } : { type: 'set_gimbal', droneId, gimbal: next })
    }
    editing.current = true
    if (now) fire()
    else timer.current = setTimeout(fire, SEND_DEBOUNCE_MS)
  }

  return (
    <fieldset className="gimbal" disabled={disabled} aria-label="Camera pointing">
      <legend>
        Camera <b>{gimbalLabel(draft)}</b>
      </legend>
      <div className="gimbal-presets">
        {GIMBAL_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={sameGimbal(p.gimbal, draft) ? 'is-active' : ''}
            aria-pressed={sameGimbal(p.gimbal, draft)}
            onClick={() => send(p.gimbal, true)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <label>
        <span>Tilt</span>
        <input
          type="range"
          min={GIMBAL_LIMITS.pitchDeg.min}
          max={GIMBAL_LIMITS.pitchDeg.max}
          step={GIMBAL_LIMITS.pitchDeg.step}
          value={draft.pitchDeg}
          onChange={(e) => send({ ...draft, pitchDeg: Number(e.target.value) })}
        />
        <output>{draft.pitchDeg}°</output>
      </label>
      <label>
        <span>Pan</span>
        <input
          type="range"
          min={GIMBAL_LIMITS.yawOffsetDeg.min}
          max={GIMBAL_LIMITS.yawOffsetDeg.max}
          step={GIMBAL_LIMITS.yawOffsetDeg.step}
          value={draft.yawOffsetDeg}
          onChange={(e) => send({ ...draft, yawOffsetDeg: Number(e.target.value) })}
        />
        <output>
          {draft.yawOffsetDeg > 0 ? '+' : ''}
          {draft.yawOffsetDeg}°
        </output>
      </label>
      <label className="toggle">
        <input type="checkbox" checked={allDrones} onChange={(e) => setAllDrones(e.target.checked)} />
        Apply to every drone
      </label>
    </fieldset>
  )
}
