import type { FoundFace } from '@dronez/contract'
import { formatConfidence } from '../../lib/detections'

/** Every face gets a thin box; a wanted person gets a heavy red one with their reference. */
export function FaceBoxes({ faces }: { readonly faces: readonly FoundFace[] }) {
  return (
    <div className="find-boxes">
      {faces.map(({ bbox: b, similarity, subjectId }, i) => (
        <div
          key={i}
          className={`bbox${subjectId ? ' is-match' : ''}${b.x > 0.6 ? ' tag-left' : ''}${b.y < 0.1 ? ' tag-below' : ''}`}
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
        >
          {subjectId && (
            <span className="bbox-tag">
              {subjectId} {formatConfidence(similarity)}
            </span>
          )}
        </div>
      ))}
    </div>
  )
}
