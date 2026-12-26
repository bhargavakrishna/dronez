import type { Detection } from '@dronez/contract'
import {
  corroborationText,
  faceText,
  formatAge,
  formatAttribute,
  formatConfidence,
  SEVERITY_COLORS,
  SEVERITY_ICON,
  type FeedHit,
} from '../../lib/detections'
import type { StreamEvent } from '../../lib/events'
import { formatClock } from '../../lib/status'

interface AnomalyLogProps {
  readonly droneId: string
  readonly hits: readonly FeedHit[]
  readonly timeS: number
  readonly events: readonly StreamEvent[]
  readonly selectedDetectionId: string | null
  readonly onSelect: (d: Detection) => void
}

/** What the AI has processed from this camera right now, plus its recent history. */
export function AnomalyLog({ droneId, hits, timeS, events, selectedDetectionId, onSelect }: AnomalyLogProps) {
  return (
    <aside className="anomaly-log" aria-label={`Processed anomalies for ${droneId}`}>
      <h3 className="panel-title">
        Processed anomalies <span className="count">{hits.length}</span>
      </h3>
      {hits.length === 0 ? (
        <p className="empty">Nothing in view. The AI is watching this feed.</p>
      ) : (
        <ul className="anomaly-items">
          {hits.map(({ detection: d, observation: o }) => (
            <li key={d.id}>
              <button
                type="button"
                className={`anomaly-item${d.id === selectedDetectionId ? ' is-selected' : ''}`}
                style={{ borderLeftColor: SEVERITY_COLORS[d.severity] }}
                onClick={() => onSelect(d)}
              >
                <span className="det-head">
                  <span style={{ color: SEVERITY_COLORS[d.severity] }} aria-label={d.severity}>
                    {SEVERITY_ICON[d.severity]}
                  </span>
                  <span className="det-label">{d.label}</span>
                  <span className="det-sensor">{d.sensor}</span>
                  <span className="det-age">{formatAge(timeS - d.firstSeenS)}</span>
                </span>
                <span className="anomaly-conf">
                  This camera <b>{formatConfidence(o.confidence)}</b> · fused <b>{formatConfidence(d.confidence)}</b>
                  {!o.bbox && <em> · no image region</em>}
                </span>
                <span className={`det-corr det-corr-${d.corroboration}`}>{corroborationText(d)}</span>
                {d.face && <span className={`det-face face-${d.face.status}`}>{faceText(d.face)}</span>}
                {(o.trail?.length ?? 0) >= 2 && (
                  <span className="det-trace">Moving · trace {o.trail!.length} points</span>
                )}
                {d.attributes && (
                  <span className="det-attrs">
                    {Object.entries(d.attributes).map(([k, v]) => (
                      <span key={k}>
                        {k}: <b>{formatAttribute(v)}</b>
                      </span>
                    ))}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <h3 className="panel-title anomaly-history-title">Recent on this drone</h3>
      {events.length === 0 ? (
        <p className="empty">No events yet.</p>
      ) : (
        <ol className="event-list compact">
          {events.slice(0, 30).map((e) => (
            <li key={e.key} className={`event event-${e.tone}`}>
              <time>{formatClock(e.t)}</time>
              <span />
              <span className="event-text">{e.text}</span>
            </li>
          ))}
        </ol>
      )}
    </aside>
  )
}
