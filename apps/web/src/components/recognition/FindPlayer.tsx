import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { FaceSearch } from '../../hooks/useFaceSearch'
import { facesAt, type VideoSample } from '../../lib/videoSearch'
import { FaceBoxes } from './FaceBoxes'

interface FindPlayerProps {
  readonly videoRef: RefObject<HTMLVideoElement | null>
  readonly url: string
  readonly samples: readonly VideoSample[]
  readonly stepS: number
  readonly status: FaceSearch['status']
  readonly readyS: number
  readonly onDuration: (s: number) => void
  readonly onUnplayable: () => void
}

/** Start with this much already looked at, so playing does not stutter. */
const HEAD_START_S = 1.2
const TOO_CLOSE_S = 0.1
const MIN_SPEED = 0.3

/** Plays the video like a live camera while the search runs just ahead of it. */
export function FindPlayer({ videoRef, url, samples, stepS, status, readyS, onDuration, onUnplayable }: FindPlayerProps) {
  const [size, setSize] = useState<{ readonly w: number; readonly h: number } | null>(null)
  const [now, setNow] = useState(0)
  const [playing, setPlaying] = useState(false)
  const readyRef = useRef(readyS)
  useEffect(() => {
    readyRef.current = readyS
  }, [readyS])

  useEffect(() => {
    let frame = 0
    const tick = (): void => {
      const video = videoRef.current
      if (video) setNow(video.currentTime)
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [videoRef])

  const running = status === 'running'
  useEffect(() => {
    const video = videoRef.current
    if (!running || !video) return
    video.pause()
    video.currentTime = 0
    const timer = setInterval(() => {
      const aheadS = readyRef.current - video.currentTime
      // Slower rather than stopping and starting when the computer cannot keep up.
      video.playbackRate = readyRef.current >= video.duration ? 1 : Math.min(1, Math.max(MIN_SPEED, aheadS / HEAD_START_S))
      if (video.paused && !video.ended && (aheadS >= HEAD_START_S || readyRef.current >= video.duration)) void video.play().catch(() => undefined)
      else if (!video.paused && aheadS < TOO_CLOSE_S && !video.ended && readyRef.current < video.duration) video.pause()
    }, 50)
    return () => {
      clearInterval(timer)
      video.playbackRate = 1
      // The search is over: play the rest without waiting for anything.
      if (videoRef.current && !video.ended) void video.play().catch(() => undefined)
    }
  }, [running, videoRef])

  return (
    <div className="find-video" style={{ '--aspect': size ? size.w / size.h : 16 / 9 } as CSSProperties}>
      <video
        ref={videoRef}
        src={url}
        muted
        playsInline
        preload="auto"
        controls={!running}
        onLoadedMetadata={(e) => {
          setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })
          onDuration(e.currentTarget.duration)
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={onUnplayable}
      />
      <FaceBoxes faces={facesAt(samples, now, stepS)} />
      {running && !playing && <span className="find-state">{readyS >= (videoRef.current?.duration ?? Infinity) ? 'Checking again…' : 'Looking…'}</span>}
    </div>
  )
}
