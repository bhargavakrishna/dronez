import { MEDIA_KINDS, type DroneTelemetry, type MediaClip } from '@dronez/contract'
import { useState, type FormEvent } from 'react'
import { parseCustomStream, STREAM_KIND_LABEL, type CameraChoice } from '../../lib/cameraSource'

interface SourcePickerProps {
  readonly drone: DroneTelemetry
  readonly choice: CameraChoice
  readonly onChoose: (choice: CameraChoice) => void
  readonly onClose: () => void
  /** Recorded real clips the server offers. */
  readonly clips: readonly MediaClip[]
}

/** Where the picture comes from: the drone's published stream, any URL, or this device's camera. */
export function SourcePicker({ drone, choice, onChoose, onClose, clips }: SourcePickerProps) {
  const [kind, setKind] = useState<string>(choice.kind === 'custom' ? choice.stream.kind : 'whep')
  const [url, setUrl] = useState(choice.kind === 'custom' ? choice.stream.url : '')
  const [error, setError] = useState<string | null>(null)

  const applyCustom = (e: FormEvent): void => {
    e.preventDefault()
    const parsed = parseCustomStream(kind, url)
    if (typeof parsed === 'string') return setError(parsed)
    onChoose({ kind: 'custom', stream: parsed })
    onClose()
  }

  return (
    <div className="source-picker" role="dialog" aria-label={`Video source for ${drone.id}`}>
      <header>
        <h3>Video source · {drone.id}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <button
        type="button"
        className={`source-opt${choice.kind === 'auto' ? ' is-active' : ''}`}
        onClick={() => (onChoose({ kind: 'auto' }), onClose())}
      >
        <b>Drone camera</b>
        <span>
          {drone.stream
            ? `${STREAM_KIND_LABEL[drone.stream.kind]} published by the gateway`
            : 'Simulated camera video from the swarm server (EO / IR)'}
        </span>
      </button>
      <button
        type="button"
        className={`source-opt${choice.kind === 'preview' ? ' is-active' : ''}`}
        onClick={() => (onChoose({ kind: 'preview' }), onClose())}
      >
        <b>Preview only</b>
        <span>Lightweight drawn view in the browser, no video traffic</span>
      </button>
      {clips.map((clip) => (
        <button
          key={clip.id}
          type="button"
          className={`source-opt${choice.kind === 'footage' && choice.clip.id === clip.id ? ' is-active' : ''}`}
          onClick={() => (onChoose({ kind: 'footage', clip }), onClose())}
        >
          <b>Real footage: {clip.title}</b>
          <span>
            Recorded drone video, looped. AI boxes are hidden: the simulated detections are not from this video.
            {` ${clip.license}.`}
          </span>
        </button>
      ))}
      <button
        type="button"
        className={`source-opt${choice.kind === 'local' ? ' is-active' : ''}`}
        onClick={() => (onChoose({ kind: 'local' }), onClose())}
      >
        <b>This device&apos;s camera</b>
        <span>Test the AI overlay on real video (boxes still come from the drone)</span>
      </button>
      <form
        className={`source-opt source-custom${choice.kind === 'custom' ? ' is-active' : ''}`}
        onSubmit={applyCustom}
      >
        <b>Custom stream URL</b>
        <div className="source-row">
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Stream type">
            {MEDIA_KINDS.map((k) => (
              <option key={k} value={k}>
                {STREAM_KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <input
            type="url"
            inputMode="url"
            placeholder="http://media-gw:8889/uav-01/whep"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Stream URL"
          />
          <button type="submit">Play</button>
        </div>
        {error && <span className="auth-error">{error}</span>}
        <span className="muted">
          RTSP/SRT cameras: publish through a media gateway (e.g. MediaMTX) and use its WHEP URL.
        </span>
      </form>
    </div>
  )
}
