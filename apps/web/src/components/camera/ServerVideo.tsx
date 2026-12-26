import { useEffect, useRef, useState } from 'react'
import type { Api } from '../../lib/api'

interface ServerVideoProps {
  readonly api: Api
  readonly token: string
  readonly siteId: string
  readonly droneId: string
  readonly mode: 'eo' | 'thermal'
  readonly onFail: (reason: string) => void
  /** Width / height of the picture, so overlays can line up with it. */
  readonly onAspect?: (aspect: number) => void
}

const MAX_RETRIES = 3

/**
 * The swarm server's simulated camera for one drone. Each connection needs a fresh single-use
 * ticket, so a dropped stream re-fetches one (a few times) before giving up.
 */
export function ServerVideo({ api, token, siteId, droneId, mode, onFail, onAspect }: ServerVideoProps) {
  const [src, setSrc] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** Failures in a row; a stream that recovered gets its retries back. */
  const failuresRef = useRef(0)
  /** Until the first picture arrives an empty frame would look like a live, black camera. */
  const [playing, setPlaying] = useState(false)

  const failRef = useRef(onFail)
  useEffect(() => {
    failRef.current = onFail
  }, [onFail])

  useEffect(() => {
    let cancelled = false
    setSrc(null)
    setPlaying(false)
    api.videoTicket(token, siteId, droneId).then(
      (t) => !cancelled && setSrc(`${t.url}&mode=${mode}`),
      (err: unknown) => !cancelled && failRef.current(err instanceof Error ? err.message : 'Video unavailable'),
    )
    return () => {
      cancelled = true
    }
  }, [api, token, siteId, droneId, mode, attempt])

  const connecting = <div className="feed-media video-loading">Connecting camera…</div>
  if (!src) return connecting
  const dropped = (): void => {
    failuresRef.current += 1
    if (failuresRef.current >= MAX_RETRIES) onFail('Camera stream dropped')
    else setAttempt((a) => a + 1)
  }
  return (
    <>
      {!playing && connecting}
      <img
        className="feed-media"
        hidden={!playing}
        src={src}
        alt={`${droneId} camera`}
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget
          failuresRef.current = 0
          setPlaying(true)
          if (w > 0 && h > 0) onAspect?.(w / h)
        }}
        onError={dropped}
      />
    </>
  )
}
