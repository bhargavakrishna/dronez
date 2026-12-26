import type { SnapshotMessage } from '@dronez/contract'
import { isRealDrone } from '../lib/cameraSource'
import { countRoles, healthBand } from '../lib/status'

interface HealthPanelProps {
  readonly snapshot: SnapshotMessage
}

/** The one number operators watch: everything nominal hides behind it. */
export function HealthPanel({ snapshot }: HealthPanelProps) {
  const band = healthBand(snapshot.healthScore)
  const title = snapshot.drones.some(isRealDrone) ? 'Drone health' : 'Swarm health'
  const roles = countRoles(snapshot.drones)
  return (
    <section className="panel health" aria-label={title}>
      <h2 className="panel-title">{title}</h2>
      <div className={`health-score health-${band}`}>
        <span className="health-value">{snapshot.healthScore}</span>
        <span className="health-unit">/ 100</span>
      </div>
      <dl className="role-counts">
        <div>
          <dt>Active</dt>
          <dd>{roles.active}</dd>
        </div>
        <div>
          <dt>Reserve</dt>
          <dd>{roles.reserve}</dd>
        </div>
        <div>
          <dt>Returning</dt>
          <dd>{roles.returning}</dd>
        </div>
        <div>
          <dt>Alerts</dt>
          <dd>{snapshot.alerts.length}</dd>
        </div>
      </dl>
    </section>
  )
}
