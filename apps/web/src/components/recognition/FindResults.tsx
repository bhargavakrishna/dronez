import type { FaceSearch } from '../../hooks/useFaceSearch'
import { formatConfidence } from '../../lib/detections'
import { appearances, formatVideoTime, isSolid, verdictOf, type SearchVerdict } from '../../lib/videoSearch'

interface FindResultsProps {
  readonly search: FaceSearch
  readonly ids: readonly string[]
  readonly photos: Readonly<Record<string, string>>
  readonly live: boolean
  readonly stepS: number
  /** Only for a video file. */
  readonly onShow: (timeS: number) => void
}

const MAX_MOMENTS = 8

const LABEL: Record<SearchVerdict, string> = {
  found: 'Likely match',
  unsure: 'Possible, seen too briefly',
  not_found: 'Not seen',
  no_faces: 'No clear face in the picture',
}

/** One card per wanted person: their photo beside the clearest look at them, and when they were seen. */
export function FindResults({ search, ids, photos, live, stepS, onShow }: FindResultsProps) {
  const running = search.status === 'running'
  const time = (s: number): string => (live ? new Date(search.startedAt + s * 1000).toLocaleTimeString() : formatVideoTime(s))
  return (
    <>
      {ids.map((id) => {
        const found = appearances(search.samples, stepS, id)
        const verdict = verdictOf(search.samples, found)
        const look = search.looks[id]
        const seen = verdict === 'found' || verdict === 'unsure'
        return (
          <section key={id} className={`panel find-result is-${verdict}`} aria-label={`Result for ${id}`}>
            <div className="sighting-head">
              <b>{id}</b>
              <span role="status">{running && !seen ? 'Looking…' : !live && !search.complete && !seen ? 'Stopped before the end' : LABEL[verdict]}</span>
            </div>
            <div className="find-compare">
              <figure>
                {photos[id] ? <img src={photos[id]} alt={`${id} on file`} /> : <span className="picture-empty">…</span>}
                <figcaption>On file</figcaption>
              </figure>
              <figure>
                {look ? <img src={look.picture} alt={`Best look at ${id}`} /> : <span className="picture-empty">Not yet</span>}
                <figcaption>{look ? `Seen, ${formatConfidence(look.similarity)} similar` : 'Seen'}</figcaption>
              </figure>
            </div>
            <ul className="subject-list">
              {[...found].reverse().slice(0, MAX_MOMENTS).map((a) => (
                <li key={a.fromS}>
                  <span>
                    {time(a.fromS)} to {time(a.toS)}
                    <p className="sighting-note">
                      {formatConfidence(a.similarity)} similar, {a.samples} {a.samples === 1 ? 'picture' : 'pictures'}
                      {isSolid(a) ? '' : ', too few to be sure'}
                    </p>
                  </span>
                  {!live && (
                    <button type="button" className="btn-ghost small" disabled={running} onClick={() => onShow(a.bestS)}>
                      Show
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {ids.length > 0 && <p className="hint">The computer suggests. Compare the two pictures yourself before acting on a match.</p>}
    </>
  )
}
