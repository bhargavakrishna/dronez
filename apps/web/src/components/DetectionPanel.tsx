import type { Detection } from '@dronez/contract'
import {
  corroborationText,
  faceText,
  formatAge,
  formatAttribute,
  formatConfidence,
  SEVERITY_COLORS,
  SEVERITY_ICON,
  summarizeDetections,
} from '../lib/detections'

interface DetectionPanelProps {
  readonly detections: readonly Detection[]
  readonly timeS: number
  readonly selectedId: string | null
  readonly onSelect: (detection: Detection) => void
  readonly onSelectDrone: (droneId: string) => void
}

function DetectionRow({
  d,
  timeS,
  selected,
  onSelect,
  onSelectDrone,
}: {
  readonly d: Detection
  readonly timeS: number
  readonly selected: boolean
  readonly onSelect: (d: Detection) => void
  readonly onSelectDrone: (id: string) => void
}) {
  const live = new Set(d.observers.map((o) => o.droneId))
  const lost = d.status === 'lost'
  return (
    <li
      className={`det det-${d.severity}${lost ? ' is-lost' : ''}${selected ? ' is-selected' : ''}`}
      style={{ borderLeftColor: SEVERITY_COLORS[d.severity] }}
    >
      <button type="button" className="det-body" onClick={() => onSelect(d)}>
        <span className="det-head">
          <span className="det-sev" style={{ color: SEVERITY_COLORS[d.severity] }} aria-label={d.severity}>
            {SEVERITY_ICON[d.severity]}
          </span>
          <span className="det-label">{d.label}</span>
          <span className="det-sensor">{d.sensor}</span>
          <span className="det-age">
            {lost ? `lost ${formatAge(timeS - d.lastSeenS)}` : `${formatAge(timeS - d.firstSeenS)}`}
          </span>
        </span>
        <span className="det-meter" aria-label={`Confidence ${formatConfidence(d.confidence)}`}>
          <span
            className="det-meter-fill"
            style={{ width: `${d.confidence * 100}%`, background: SEVERITY_COLORS[d.severity] }}
          />
          <span className="det-meter-value">{formatConfidence(d.confidence)}</span>
        </span>
        <span className={`det-corr det-corr-${d.corroboration}`}>
          {d.corroboration === 'swarm' ? '✓✓ ' : '✓ '}
          {corroborationText(d)}
        </span>
        {d.face && <span className={`det-face face-${d.face.status}`}>{faceText(d.face)}</span>}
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
      <span className="det-observers">
        {d.confirmedBy.map((id) => (
          <button
            key={id}
            type="button"
            className={`chip${live.has(id) ? ' is-live' : ''}`}
            onClick={() => onSelectDrone(id)}
            title={live.has(id) ? 'Seeing it now' : 'Saw it earlier'}
          >
            {id}
          </button>
        ))}
      </span>
    </li>
  )
}

/** The AI's findings: every anomaly track, whether one drone saw it or the swarm confirmed it. */
export function DetectionPanel({ detections, timeS, selectedId, onSelect, onSelectDrone }: DetectionPanelProps) {
  const s = summarizeDetections(detections)
  return (
    <section className="panel detections" aria-label="AI detections">
      <h2 className="panel-title">
        AI detections <span className="count">{s.live}</span>
      </h2>
      <dl className="det-summary">
        <div>
          <dt>Swarm-verified</dt>
          <dd className="good">{s.swarm}</dd>
        </div>
        <div>
          <dt>Single source</dt>
          <dd className="warn">{s.single}</dd>
        </div>
        <div>
          <dt>Critical</dt>
          <dd className="crit">{s.critical}</dd>
        </div>
        <div>
          <dt>Lost</dt>
          <dd>{s.lost}</dd>
        </div>
      </dl>
      {detections.length === 0 ? (
        <p className="empty">Nothing detected yet. Move the swarm over the area to search.</p>
      ) : (
        <ul className="det-list">
          {detections.map((d) => (
            <DetectionRow
              key={d.id}
              d={d}
              timeS={timeS}
              selected={d.id === selectedId}
              onSelect={onSelect}
              onSelectDrone={onSelectDrone}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
