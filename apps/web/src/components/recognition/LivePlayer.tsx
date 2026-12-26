import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { FaceSearch } from '../../hooks/useFaceSearch'
import { facesAt, nextDelay } from '../../lib/videoSearch'
import { FaceBoxes } from './FaceBoxes'

/** Longer than any delay: nothing new is coming in. */
const NO_PICTURE_AFTER_S = 7

/** Shows a live source a moment late, so that every box is ready when its picture is shown. */
export function LivePlayer({ search }: { readonly search: FaceSearch }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [aspect, setAspect] = useState(16 / 9)
  const [shownS, setShownS] = useState(0)
  const [delayS, setDelayS] = useState(0)
  const [hasPicture, setHasPicture] = useState(false)
  const readyRef = useRef(0)
  useEffect(() => {
    readyRef.current = search.readyS
  }, [search.readyS])

  const { frames, startedAt } = search
  const running = search.status === 'running'
  useEffect(() => {
    if (!running) return
    let frame = 0
    let delay = 0
    let playheadS = 0
    let lastS = 0
    const tick = (): void => {
      const nowS = (Date.now() - startedAt) / 1000
      delay = nextDelay(delay, nowS - readyRef.current, nowS - lastS)
      lastS = nowS
      playheadS = Math.max(playheadS, nowS - delay)
      const picture = frames.at(playheadS)
      const canvas = canvasRef.current
      if (picture && canvas && picture.width > 0) {
        if (canvas.width !== picture.width || canvas.height !== picture.height) {
          canvas.width = picture.width
          canvas.height = picture.height
          setAspect(picture.width / picture.height)
        }
        canvas.getContext('2d')?.drawImage(picture, 0, 0)
        setHasPicture(true)
      }
      setShownS(playheadS)
      setDelayS(delay)
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [running, frames, startedAt])

  const waiting = running && (!hasPicture || shownS + delayS - search.readyS > NO_PICTURE_AFTER_S)
  return (
    <div className="find-video" style={{ '--aspect': aspect } as CSSProperties}>
      <canvas ref={canvasRef} />
      <FaceBoxes faces={facesAt(search.samples.slice(-20), shownS, 0.4)} />
      {running && (
        <span className={`find-state${waiting ? '' : ' is-live'}`}>{waiting ? 'Waiting for a picture…' : `LIVE · ${delayS.toFixed(1)} s behind`}</span>
      )}
    </div>
  )
}
