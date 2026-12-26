import type { Sighting } from '@dronez/contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type Api } from '../lib/api'
import { mergeSighting, sortSightings } from '../lib/sightings'

export interface Sightings {
  /** False on servers without face recognition (the simulator). */
  readonly supported: boolean
  readonly list: readonly Sighting[]
  readonly apply: (s: Sighting) => void
  readonly refresh: () => void
}

const RETRY_MS = 5000

/** Sightings on record for a site, kept current by the live link and reloaded whenever that link comes back. */
export function useSightings(api: Api, token: string, siteId: string, pushed: Sighting | null, online: boolean): Sightings {
  const [supported, setSupported] = useState(false)
  const [list, setList] = useState<readonly Sighting[]>([])
  const [reload, setReload] = useState(0)
  /** Pushed while a load was under way, so newer than what that load returns. */
  const duringLoad = useRef<readonly Sighting[]>([])

  useEffect(() => {
    if (!online) return
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined
    duringLoad.current = []
    api.sightings(token, siteId).then(
      (stored) => {
        if (cancelled) return
        setSupported(true)
        setList(duringLoad.current.reduce(mergeSighting, sortSightings(stored)))
      },
      (error: unknown) => {
        // 404: this server has no face recognition. Anything else may pass.
        if (cancelled || (error instanceof ApiError && error.status === 404)) return
        retry = setTimeout(() => setReload((n) => n + 1), RETRY_MS)
      },
    )
    return () => {
      cancelled = true
      clearTimeout(retry)
    }
  }, [api, token, siteId, online, reload])

  const apply = useCallback((s: Sighting) => {
    duringLoad.current = [...duringLoad.current, s]
    setList((l) => mergeSighting(l, s))
  }, [])
  const refresh = useCallback(() => setReload((n) => n + 1), [])
  useEffect(() => {
    if (pushed) apply(pushed)
  }, [pushed, apply])
  return { supported, list, apply, refresh }
}
