import { faceTag, formatConfidence, SEVERITY_COLORS, type FeedHit } from '../../lib/detections'

interface FeedOverlayProps {
  readonly hits: readonly FeedHit[]
  readonly highlightId: string | null
}

/**
 * AI boxes over any media (synthetic, MJPEG or video). Solid = swarm-verified, dashed = single source.
 * Positioned in % so it scales with the tile. Labels are plain text, never HTML.
 * Moving tracks get a live trace (where they have been, in this camera) and people a face result.
 */
export function FeedOverlay({ hits, highlightId }: FeedOverlayProps) {
  const boxed = hits.filter((h) => h.observation.bbox)
  const unboxed = hits.filter((h) => !h.observation.bbox)
  const traced = boxed.filter((h) => (h.observation.trail?.length ?? 0) >= 2)
  return (
    <div className="feed-overlay">
      {traced.length > 0 && (
        <svg className="feed-trails" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {traced.map(({ detection: d, observation: o }) => {
            const pts = o.trail!
            return (
              <g key={d.id} style={{ color: SEVERITY_COLORS[d.severity] }}>
                <polyline points={pts.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')} />
                {pts.map((p, i) => (
                  <circle key={i} cx={p.x * 100} cy={p.y * 100} r={0.6} opacity={0.25 + (0.75 * i) / pts.length} />
                ))}
              </g>
            )
          })}
        </svg>
      )}
      {boxed.map(({ detection: d, observation: o }) => {
        const b = o.bbox!
        // Keep the tag inside the tile: flip it left near the right edge, below near the top.
        const flip = `${b.x + b.w / 2 > 0.55 ? ' tag-left' : ''}${b.y < 0.18 ? ' tag-below' : ''}`
        return (
          <div
            key={d.id}
            className={`bbox bbox-${d.corroboration}${flip}${d.id === highlightId ? ' is-highlight' : ''}`}
            style={{
              left: `${b.x * 100}%`,
              top: `${b.y * 100}%`,
              width: `${b.w * 100}%`,
              height: `${b.h * 100}%`,
              color: SEVERITY_COLORS[d.severity],
            }}
          >
            {/* A name matters more than "face", and two tags on one box hide the person. */}
            {d.face?.status !== 'match' && (
              <span className="bbox-tag" title={`${d.label} ${formatConfidence(o.confidence)} (${d.corroboration})`}>
                {d.label} {formatConfidence(o.confidence)}
                {d.corroboration === 'swarm' && <b> · SWARM</b>}
              </span>
            )}
            {d.face && (
              <span className={`face-tag face-${d.face.status}`} title={`Face: ${faceTag(d.face)}`}>
                {faceTag(d.face)}
              </span>
            )}
          </div>
        )
      })}
      {unboxed.length > 0 && (
        <ul className="feed-chips">
          {unboxed.map(({ detection: d, observation: o }) => (
            <li key={d.id} style={{ borderColor: SEVERITY_COLORS[d.severity] }}>
              {d.sensor.toUpperCase()} · {d.label} {formatConfidence(o.confidence)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
