import type { Subject, Watchlist } from '@dronez/contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Api } from '../lib/api'

export interface Wanted {
  readonly subjects: readonly Subject[] | null
  readonly lists: readonly Watchlist[]
  /** Object URLs of the enrolled photos asked for so far, by person. */
  readonly photos: Readonly<Record<string, string>>
  readonly error: string | null
  readonly reload: () => Promise<void>
  /** Looking at a photo goes in the audit log, so ask only for those on the screen. */
  readonly showPhoto: (id: string) => void
}

/** Everyone on the watchlist, with their photos on demand. */
export function useWanted(api: Api, token: string): Wanted {
  const [subjects, setSubjects] = useState<readonly Subject[] | null>(null)
  const [lists, setLists] = useState<readonly Watchlist[]>([])
  const [photos, setPhotos] = useState<Wanted['photos']>({})
  const [error, setError] = useState<string | null>(null)
  const asked = useRef<ReadonlySet<string>>(new Set())
  const urls = useRef<readonly string[]>([])
  const open = useRef(true)

  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
      urls.current.forEach((u) => URL.revokeObjectURL(u))
      urls.current = []
      asked.current = new Set()
    }
  }, [])

  const reload = useCallback(async () => {
    try {
      const [s, w] = await Promise.all([api.subjects(token), api.watchlists(token)])
      setSubjects(s)
      setLists(w)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The watchlist could not be loaded')
    }
  }, [api, token])
  useEffect(() => void reload(), [reload])

  const showPhoto = useCallback(
    (id: string) => {
      if (asked.current.has(id)) return
      asked.current = new Set([...asked.current, id])
      api.subjectPhoto(token, id).then(
        (photo) => {
          if (!open.current) return
          const url = URL.createObjectURL(photo)
          urls.current = [...urls.current, url]
          setPhotos((p) => ({ ...p, [id]: url }))
        },
        () => (asked.current = new Set([...asked.current].filter((a) => a !== id))),
      )
    },
    [api, token],
  )
  return { subjects, lists, photos, error, reload, showPhoto }
}
