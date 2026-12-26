import type { Command, DroneTelemetry } from '@dronez/contract'
import type { TelemetrySample } from '../lib/history'
import { Sparkline } from './Sparkline'

interface DroneInspectorProps {
  readonly drone: DroneTelemetry
  readonly onClose: () => void
  readonly onCommand: (command: Command) => void
  readonly history: readonly TelemetrySample[]
}

const TREND = '#4fc3f7'

/** Full telemetry for one unit, shown only when the operator asks for it. */
export function DroneInspector({ drone, onClose, onCommand, history }: DroneInspectorProps) {
  const motorKnown = !drone.unreported?.includes('motorHealth')
  const rows: readonly (readonly [string, string])[] = [
    ['Role', drone.role],
    ['Altitude', `${drone.position.alt.toFixed(1)} m`],
    ['Speed', `${drone.speedMps.toFixed(1)} m/s`],
    ['Heading', `${drone.headingDeg.toFixed(0)}°`],
    ['Battery', `${drone.battery.toFixed(0)}%`],
    ['GPS error', `±${drone.gpsErrorM.toFixed(1)} m`],
    ['Motor health', motorKnown ? `${Math.round(drone.motorHealth * 100)}%` : 'n/a'],
    ...(drone.link && !drone.link.online
      ? [['Last contact', `${new Date(drone.link.lastSeenAt).toISOString().slice(11, 19)}Z`] as const]
      : []),
  ]
  return (
    <section className="inspector" aria-label={`${drone.id} telemetry`}>
      <header className="inspector-head">
        <h2>{drone.id}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <dl className="inspector-grid">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="sparks" aria-label="Telemetry trends, last 30 seconds">
        <Sparkline label="Battery" values={history.map((h) => h.battery)} domain={[0, 100]} format={(v) => `${v.toFixed(0)}%`} color={TREND} />
        <Sparkline label="GPS err" values={history.map((h) => h.gpsErrorM)} domain={[0, 15]} format={(v) => `±${v.toFixed(1)}m`} color={TREND} />
        {motorKnown && (
          <Sparkline label="Motor" values={history.map((h) => h.motorHealth * 100)} domain={[0, 100]} format={(v) => `${v.toFixed(0)}%`} color={TREND} />
        )}
        <Sparkline label="Speed" values={history.map((h) => h.speedMps)} domain={[0, 25]} format={(v) => `${v.toFixed(1)}m/s`} color={TREND} />
      </div>
      {drone.role === 'active' && (
        <div className="inspector-actions">
          {!drone.link && (
            <button type="button" onClick={() => onCommand({ type: 'swap_with_reserve', droneId: drone.id })}>
              Swap with reserve
            </button>
          )}
          <button type="button" onClick={() => onCommand({ type: 'return_to_base', droneId: drone.id })}>
            Return to base
          </button>
        </div>
      )}
    </section>
  )
}
