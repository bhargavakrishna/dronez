import type { StreamEvent, StreamEventKind } from '../lib/events'
import { formatClock } from '../lib/status'

interface EventStreamProps {
  readonly events: readonly StreamEvent[]
  readonly onFocus: (ref: StreamEvent['ref']) => void
}

const ICON: Record<StreamEventKind, string> = {
  detected: '◎',
  confirmed: '✓✓',
  lost: '○',
  reacquired: '◉',
  resolved: '✓',
  alert: '▲',
  escalated: '◆',
  cleared: '✓',
  face_match: '☺',
}

/** Chronological record of everything the AI and health monitor reported, newest first. */
export function EventStream({ events, onFocus }: EventStreamProps) {
  return (
    <section className="panel events" aria-label="Event stream">
      <h2 className="panel-title">
        Event stream <span className="count">{events.length}</span>
      </h2>
      {events.length === 0 ? (
        <p className="empty">Nothing new since you opened this site</p>
      ) : (
        <ol className="event-list" aria-live="polite">
          {events.map((e) => (
            <li key={e.key}>
              <button type="button" className={`event event-${e.tone}`} onClick={() => onFocus(e.ref)}>
                <time>{formatClock(e.t)}</time>
                <span className="event-icon" aria-hidden="true">
                  {ICON[e.kind]}
                </span>
                <span className="event-text">{e.text}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
