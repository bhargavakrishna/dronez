import type { Watchlist } from '@dronez/contract'
import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, type Api } from '../../lib/api'
import { photoProblem, toBase64 } from '../../lib/photo'

interface EnrolFormProps {
  readonly api: Api
  readonly token: string
  readonly lists: readonly Watchlist[]
  /** The person is on the watchlist now. */
  readonly onAdded: (id: string) => Promise<void> | void
}

/** Adds one person to look for: a photo, a reference and the reason. */
export function EnrolForm({ api, token, lists, onAdded }: EnrolFormProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview])

  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const photo = data.get('photo')
    const problem = photoProblem(photo)
    if (problem || !(photo instanceof File)) return setError(problem)
    const id = String(data.get('id')).trim()
    setBusy(true)
    setError(null)
    try {
      await api.enrol(token, {
        id,
        watchlistId: String(data.get('watchlistId')),
        legalBasis: String(data.get('legalBasis')).trim(),
        expiresInDays: Number(data.get('expiresInDays')),
        photo: await toBase64(photo),
      })
      form.reset()
      setPreview(null)
      await onAdded(id)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="enrol-form" onSubmit={(e) => void submit(e)}>
      <label className="field wide">
        <span>Photo: one clear, front-facing person</span>
        <input
          name="photo"
          type="file"
          required
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => setPreview(e.target.files?.[0] ? URL.createObjectURL(e.target.files[0]) : null)}
        />
      </label>
      {preview && <img className="enrol-preview wide" src={preview} alt="Chosen person" />}
      <label className="field">
        <span>Case reference (not a name)</span>
        <input name="id" required maxLength={32} pattern="[A-Za-z0-9_.\-]+" placeholder="WL-0042" />
      </label>
      <label className="field">
        <span>List</span>
        <select name="watchlistId" required>
          {lists.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field wide">
        <span>Legal basis for looking for this person</span>
        <input name="legalBasis" required maxLength={200} placeholder="Trespass notice served 12 Dec 2026" />
      </label>
      <label className="field wide">
        <span>Delete after (days)</span>
        <input name="expiresInDays" type="number" required min={1} max={365} defaultValue={30} />
      </label>
      {error && <p className="auth-error wide" role="alert">{error}</p>}
      <button type="submit" className="btn-primary wide" disabled={busy || lists.length === 0}>
        {busy ? 'Saving…' : 'Add to watchlist'}
      </button>
    </form>
  )
}
