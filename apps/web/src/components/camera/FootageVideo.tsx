import type { MediaClip } from '@dronez/contract'
import { useEffect, useState } from 'react'
import type { Api } from '../../lib/api'

interface FootageVideoProps {
  readonly api: Api
  readonly token: string
  readonly clip: MediaClip
  readonly onFail: (reason: string) => void
}

/** A recorded real clip from the server, looped like a live feed, with its licence credit on screen. */
export function FootageVideo({ api, token, clip, onFail }: FootageVideoProps) {
  const [src, setSrc] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setSrc(null)
    api.mediaTicket(token, clip.id).then(
      (t) => !cancelled && setSrc(t.url),
      (err: unknown) => !cancelled && onFail(err instanceof Error ? err.message : 'Footage unavailable'),
    )
    return () => {
      cancelled = true
    }
  }, [api, token, clip.id, onFail])

  if (!src) return <div className="feed-media video-loading">Loading footage…</div>
  return (
    <>
      <video
        className="feed-media"
        src={src}
        autoPlay
        muted
        loop
        playsInline
        aria-label={clip.title}
        onError={() => onFail('Footage could not be played')}
        // Behave like a live broadcast: everyone joins at the same point, based on the wall clock.
        onLoadedMetadata={(e) => {
          const v = e.currentTarget
          if (Number.isFinite(v.duration) && v.duration > 0) v.currentTime = (Date.now() / 1000) % v.duration
        }}
      />
      <span className="footage-live" aria-hidden="true">
        ● LIVE REPLAY
      </span>
      <span className="footage-credit">
        {clip.credit} · {clip.license}
      </span>
    </>
  )
}
