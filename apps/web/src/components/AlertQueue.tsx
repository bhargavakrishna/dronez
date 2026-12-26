import type { Alert, Command } from '@dronez/contract'

interface AlertQueueProps {
  readonly alerts: readonly Alert[]
  readonly selectedId: string | null
  readonly onSelect: (droneId: string) => void
  readonly onCommand: (command: Command) => void
}

/** Management by exception: only drones that need a decision appear here. */
export function AlertQueue({ alerts, selectedId, onSelect, onCommand }: AlertQueueProps) {
  return (
    <section className="panel alert-queue" aria-label="Alert queue">
      <h2 className="panel-title">
        Exceptions <span className="count">{alerts.length}</span>
      </h2>
      {alerts.length === 0 ? (
        <p className="empty">All units nominal.</p>
      ) : (
        <ul className="alert-list">
          {alerts.map((a) => (
            <li
              key={a.id}
              className={`alert alert-${a.severity}${a.droneId === selectedId ? ' is-selected' : ''}`}
            >
              <button type="button" className="alert-body" onClick={() => onSelect(a.droneId)}>
                <span className="alert-drone">{a.droneId}</span>
                <span className="alert-message">{a.message}</span>
              </button>
              {a.action && (
                <button type="button" className="alert-action" onClick={() => a.action && onCommand(a.action.command)}>
                  {a.action.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
