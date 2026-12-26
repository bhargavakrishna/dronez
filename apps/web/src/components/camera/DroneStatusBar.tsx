import type { Command, DroneTelemetry } from '@dronez/contract'

interface DroneStatusBarProps {
  readonly drone: DroneTelemetry
  /** What needs attention on this drone, if anything. */
  readonly problem: string | null
  readonly canControl: boolean
  readonly onCommand: (c: Command) => void
}

const LOW_BATTERY = 30
const CRITICAL_BATTERY = 15

const batteryTone = (pct: number): string => (pct <= CRITICAL_BATTERY ? 'critical' : pct <= LOW_BATTERY ? 'warning' : 'good')

/** The figures an operator checks while watching, kept off the picture so nothing covers it. */
export function DroneStatusBar({ drone, problem, canControl, onCommand }: DroneStatusBarProps) {
  const facts: readonly (readonly [string, string])[] = [
    ['Altitude', `${drone.position.alt.toFixed(0)} m`],
    ['Speed', `${drone.speedMps.toFixed(1)} m/s`],
    ['Heading', `${drone.headingDeg.toFixed(0)}°`],
    ['GPS accuracy', `±${drone.gpsErrorM.toFixed(1)} m`],
    ['Position', `${drone.position.lat.toFixed(5)}, ${drone.position.lon.toFixed(5)}`],
  ]
  return (
    <section className="status-bar" aria-label={`${drone.id} status`}>
      <dl>
        <div className={`status-battery is-${batteryTone(drone.battery)}`}>
          <dt>Battery</dt>
          <dd>
            {drone.battery.toFixed(0)}%
            <progress max={100} value={drone.battery} aria-label="Battery level" />
          </dd>
        </div>
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {problem && <p className="status-problem">{problem}</p>}
      {drone.role === 'returning' ? (
        <span className="status-returning">Returning to base</span>
      ) : (
        <button type="button" className="btn-ghost" disabled={!canControl} onClick={() => onCommand({ type: 'return_to_base', droneId: drone.id })}>
          Return to base
        </button>
      )}
    </section>
  )
}
