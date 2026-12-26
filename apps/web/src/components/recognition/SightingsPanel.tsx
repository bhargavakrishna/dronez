import type { Sighting } from '@dronez/contract'
import { useEffect, useState } from 'react'
import { ApiError, type Api } from '../../lib/api'
import { formatConfidence } from '../../lib/detections'
import { assessmentText, REVIEW_LABEL } from '../../lib/sightings'
import { formatClock } from '../../lib/status'

type Kind = Parameters<Api['sightingImage']>[2]

function Picture({ api, token, id, kind, caption }: { api: Api; token: string; id: string; kind: Kind; caption: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let objectUrl: string | null = null
    let cancelled = false
    api.sightingImage(token, id, kind).then(
      (blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      },
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [api, token, id, kind])
  return (
    <figure>
      {url ? <img src={url} alt={caption} /> : <span className="picture-empty">{failed ? 'n/a' : '…'}</span>}
      <figcaption>{caption}</figcaption>
    </figure>
  )
}

interface SightingsPanelProps {
  readonly api: Api
  readonly token: string
  readonly sightings: readonly Sighting[]
  readonly canReview: boolean
  readonly onChanged: (s: Sighting) => void
  readonly onError: (message: string) => void
  readonly onLocate: (p: { lat: number; lon: number }) => void
}

const MAX_SHOWN = 10

/** Possible watchlist matches. The computer suggests; a person compares the pictures and decides. */
export function SightingsPanel({ api, token, sightings, canReview, onChanged, onError, onLocate }: SightingsPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const pending = sightings.filter((s) => s.status === 'pending').length

  const review = async (id: string, status: 'confirmed' | 'rejected'): Promise<void> => {
    setBusyId(id)
    try {
      onChanged(await api.reviewSighting(token, id, status))
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Could not save the decision')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="panel" aria-label="Watchlist sightings">
      <h2 className="panel-title">
        Watchlist sightings <span className="count">{pending} to review</span>
      </h2>
      {sightings.length === 0 && <p className="empty">No possible matches at this site.</p>}
      <ul className="sighting-list">
        {sightings.slice(0, MAX_SHOWN).map((s) => {
          const note = assessmentText(s)
          return (
            <li key={s.id} className={`sighting is-${s.status}`}>
              <div className="sighting-head">
                <b>{s.subjectId}</b>
                <span>{REVIEW_LABEL[s.status]}</span>
              </div>
              <p className="sighting-note">
                {s.list} · {formatConfidence(s.similarity)} similar · {s.samples} samples · {s.droneId} at{' '}
                {formatClock(s.lastSeenAt / 1000)}
              </p>
              {s.status === 'pending' && (
                <div className="sighting-pictures">
                  <Picture api={api} token={token} id={s.id} kind="image/original" caption="Camera" />
                  <Picture api={api} token={token} id={s.id} kind="image/enhanced" caption="Enhanced" />
                  {canReview && <Picture api={api} token={token} id={s.id} kind="reference" caption="On file" />}
                </div>
              )}
              {note && <p className="sighting-note">{note}</p>}
              {s.position && (
                <button type="button" className="btn-ghost small" title="The position is an estimate" onClick={() => onLocate(s.position!)}>
                  Show estimated position
                </button>
              )}
              {s.status === 'pending' && canReview && (
                <div className="sighting-actions">
                  <button type="button" className="btn-ghost is-confirm" disabled={busyId === s.id} onClick={() => void review(s.id, 'confirmed')}>
                    Same person
                  </button>
                  <button type="button" className="btn-ghost" disabled={busyId === s.id} onClick={() => void review(s.id, 'rejected')}>
                    Not this person
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
