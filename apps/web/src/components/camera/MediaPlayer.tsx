import type { DroneMediaStream } from '@dronez/contract'
import { useEffect, useRef } from 'react'
import { startWhep } from '../../lib/whep'

interface MediaPlayerProps {
  /** A published stream, or `local` for this device's camera (testing the overlay with real video). */
  readonly source: DroneMediaStream | { readonly kind: 'local' }
  readonly onFail: (reason: string) => void
  readonly className?: string
}

/** Plays any supported live source. Media elements only ever receive validated http(s) URLs. */
export function MediaPlayer({ source, onFail, className = 'feed-media' }: MediaPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const failRef = useRef(onFail)
  useEffect(() => {
    failRef.current = onFail
  }, [onFail])

  const kind = source.kind
  const url = 'url' in source ? source.url : null

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let stopped = false
    let cleanup = (): void => undefined

    if (kind === 'whep' && url) {
      startWhep(url, (stream) => {
        if (!stopped) video.srcObject = stream
      }).then(
        (session) => (stopped ? session.stop() : (cleanup = () => session.stop())),
        (err: unknown) => !stopped && failRef.current(err instanceof Error ? err.message : 'WebRTC stream failed'),
      )
    }
    if (kind === 'local') {
      if (!navigator.mediaDevices?.getUserMedia) {
        failRef.current('This browser cannot access a camera here (needs https or localhost)')
      } else {
        navigator.mediaDevices.getUserMedia({ video: true, audio: false }).then(
          (stream) => {
            if (stopped) return stream.getTracks().forEach((t) => t.stop())
            video.srcObject = stream
            cleanup = () => stream.getTracks().forEach((t) => t.stop())
          },
          () => !stopped && failRef.current('Camera permission denied or no camera found'),
        )
      }
    }
    return () => {
      stopped = true
      cleanup()
      video.srcObject = null
    }
  }, [kind, url])

  if (kind === 'mjpeg' && url) {
    return <img className={className} src={url} alt="" onError={() => onFail('MJPEG stream unreachable')} />
  }
  if (kind === 'video' && url) {
    return (
      <video
        className={className}
        src={url}
        autoPlay
        muted
        playsInline
        onError={() => onFail('Video stream unreachable')}
      />
    )
  }
  return <video ref={videoRef} className={className} autoPlay muted playsInline />
}
