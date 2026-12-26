import type { Subject, Watchlist } from '@dronez/contract'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, type Api } from '../../lib/api'
import { EnrolForm } from './EnrolForm'

interface WatchlistDialogProps {
  readonly api: Api
  readonly token: string
  /** Removing a person also erases their sightings. */
  readonly onRemoved: () => void
  readonly onClose: () => void
}

const messageOf = (err: unknown): string => (err instanceof ApiError ? err.message : 'Something went wrong. Try again.')

/** Admins add and remove the people this organisation is allowed to look for. */
export function WatchlistDialog({ api, token, onRemoved, onClose }: WatchlistDialogProps) {
  const [lists, setLists] = useState<readonly Watchlist[]>([])
  const [subjects, setSubjects] = useState<readonly Subject[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [w, s] = await Promise.all([api.watchlists(token), api.subjects(token)])
      setLists(w)
      setSubjects(s)
    } catch (err) {
      setError(messageOf(err))
    }
  }, [api, token])
  useEffect(() => void load(), [load])

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await load()
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dialog-backdrop" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <section className="dialog" role="dialog" aria-modal="true" aria-label="Watchlist">
        <header>
          <h2>Watchlist</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <EnrolForm api={api} token={token} lists={lists} onAdded={load} />
        {error && <p className="auth-error" role="alert">{error}</p>}
        {subjects?.length === 0 && <p className="empty">Nobody is on a watchlist.</p>}
        <ul className="subject-list">
          {subjects?.map((s) => (
            <li key={s.id}>
              <span>
                <b>{s.id}</b> · {s.watchlistName}
                <p className="sighting-note">
                  {s.legalBasis} · added by {s.createdBy} · deleted {new Date(s.expiresAt).toISOString().slice(0, 10)}
                </p>
              </span>
              <button
                type="button"
                className="btn-ghost small"
                disabled={busy}
                title="Also deletes this person's sightings"
                onClick={() => void run(() => api.removeSubject(token, s.id).then(onRemoved))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
