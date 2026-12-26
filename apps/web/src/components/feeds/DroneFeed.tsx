import type { GeoPosition } from '@dronez/contract'
import { memo, useState, type ReactNode } from 'react'
import { isRealDrone } from '../../lib/cameraSource'
import { SEVERITY_ICON, type RankedFeed } from '../../lib/detections'
import { formatClock } from '../../lib/status'
import { MediaPlayer } from '../camera/MediaPlayer'
import { FeedOverlay } from './FeedOverlay'
import { SyntheticSensor } from './SyntheticSensor'

interface DroneFeedProps {
  readonly feed: RankedFeed
  readonly base: GeoPosition
  readonly timeS: number
  readonly selected: boolean
  readonly highlightDetectionId: string | null
  readonly onSelect: (droneId: string) => void
  /** Live picture from a real drone, when this tile should play one. */
  readonly camera?: ReactNode
  readonly aspect?: number
}

/** One drone's live view: media layer (real stream or synthetic) + AI overlay + HUD. */
export const DroneFeed = memo(function DroneFeed({ feed, base, timeS, selected, highlightDetectionId, onSelect, camera, aspect }: DroneFeedProps) {
  const { drone, hits, worst, hasAlert } = feed
  const [mediaFailed, setMediaFailed] = useState(false)
  const stream = mediaFailed ? undefined : drone.stream
  const real = isRealDrone(drone)
  const showing = real ? Boolean(camera) : Boolean(stream)
  const offline = drone.link?.online === false
  const observesHighlight = highlightDetectionId !== null && hits.some((h) => h.detection.id === highlightDetectionId)
  const classes = [
    'feed',
    worst ? `feed-${worst}` : '',
    selected ? 'is-selected' : '',
    observesHighlight ? 'is-highlight' : '',
  ].join(' ')

  return (
    <button type="button" className={classes} style={aspect ? { aspectRatio: aspect } : undefined} onClick={() => onSelect(drone.id)} aria-label={`${drone.id} feed, ${hits.length} detections`}>
      {stream ? (
        <MediaPlayer source={stream} onFail={() => setMediaFailed(true)} />
      ) : real ? (
        (camera ?? (
          <span className="feed-media video-loading">{offline ? 'No contact' : drone.camera?.live ? 'Select to watch' : 'No video'}</span>
        ))
      ) : (
        <SyntheticSensor drone={drone} base={base} hits={hits} />
      )}
      <FeedOverlay hits={hits} highlightId={highlightDetectionId} />
      <span className="feed-crosshair" aria-hidden="true" />
      <div className="feed-hud top">
        <span className="feed-id">
          {drone.id}
          {drone.role === 'returning' && <em> RTB</em>}
          {hasAlert && <em className="feed-alert"> ▲ HEALTH</em>}
        </span>
        <span className="feed-live">
          <i className={showing ? 'dot live' : 'dot sim'} />
          {showing ? 'LIVE' : real ? (offline ? 'OFFLINE' : drone.camera?.live ? 'CAMERA ON' : 'NO VIDEO') : 'SIM'} {formatClock(timeS)}
        </span>
      </div>
      {worst && (
        <span className={`feed-count feed-count-${worst}`}>
          {SEVERITY_ICON[worst]} {hits.length}
        </span>
      )}
      <div className="feed-hud bottom">
        <span>ALT {drone.position.alt.toFixed(0)}m</span>
        <span>SPD {drone.speedMps.toFixed(1)}</span>
        <span>HDG {drone.headingDeg.toFixed(0)}°</span>
        <span>BAT {drone.battery.toFixed(0)}%</span>
      </div>
    </button>
  )
})
