import type { SnapshotMessage } from '@dronez/contract'
import { useMemo, useState } from 'react'
import { rankFeeds } from '../../lib/detections'
import type { Api } from '../../lib/api'
import { isRealDrone } from '../../lib/cameraSource'
import { ServerVideo } from '../camera/ServerVideo'
import { DroneFeed } from './DroneFeed'

/** The server allows four pictures per operator; one stays free for the Camera view. */
const MAX_LIVE_TILES = 3
/** Up to this many, tiles grow to fill the wall. */
const FEW_FEEDS = 4
const RETRY_VIDEO_MS = 10_000

interface FeedWallProps {
  readonly api: Api
  readonly token: string
  readonly siteId: string
  readonly snapshot: SnapshotMessage
  readonly selectedId: string | null
  readonly selectedDetectionId: string | null
  readonly onSelect: (droneId: string) => void
}

/** Every airborne sensor at once, ordered so the feeds that matter are first. */
export function FeedWall({ api, token, siteId, snapshot, selectedId, selectedDetectionId, onSelect }: FeedWallProps) {
  const [aspects, setAspects] = useState<Readonly<Record<string, number>>>({})
  const [failed, setFailed] = useState<readonly string[]>([])
  /** The tile says "no video" instead of LIVE over a broken picture, and tries again shortly. */
  const videoFailed = (droneId: string): void => {
    setFailed((ids) => [...ids, droneId])
    setTimeout(() => setFailed((ids) => ids.filter((id) => id !== droneId)), RETRY_VIDEO_MS)
  }
  const [sightingsOnly, setSightingsOnly] = useState(false)
  const feeds = useMemo(
    () => rankFeeds(snapshot.drones, snapshot.detections, snapshot.alerts),
    [snapshot.drones, snapshot.detections, snapshot.alerts],
  )
  // By id, not rank: tiles re-sort every second and must not keep reconnecting video.
  const liveIds = snapshot.drones
    .filter((d) => isRealDrone(d) && !d.stream && d.camera?.live && !failed.includes(d.id))
    .map((d) => d.id)
    .slice(0, MAX_LIVE_TILES)
  const withHits = feeds.filter((f) => f.hits.length > 0).length
  const shown = sightingsOnly ? feeds.filter((f) => f.hits.length > 0) : feeds

  return (
    <section className="feed-wall" aria-label="Live sensor feeds">
      <header className="feed-wall-head">
        <h2 className="panel-title">
          Live feeds <span className="count">{feeds.length}</span>
          <span className="feed-wall-sub">{withHits} with AI sightings</span>
        </h2>
        <label className="toggle">
          <input type="checkbox" checked={sightingsOnly} onChange={(e) => setSightingsOnly(e.target.checked)} />
          Sightings only
        </label>
      </header>
      {shown.length === 0 ? (
        <p className="empty">{sightingsOnly ? 'No drone is seeing anything right now.' : 'No drones airborne.'}</p>
      ) : (
        <div className={`feed-grid${shown.length <= FEW_FEEDS ? ' is-few' : ''}`}>
          {shown.map((f) => (
            <DroneFeed
              key={f.drone.id}
              feed={f}
              base={snapshot.base}
              timeS={snapshot.timeS}
              selected={f.drone.id === selectedId}
              highlightDetectionId={selectedDetectionId}
              onSelect={onSelect}
              {...(liveIds.includes(f.drone.id)
                ? {
                    aspect: aspects[f.drone.id],
                    camera: (
                      <ServerVideo
                        api={api}
                        token={token}
                        siteId={siteId}
                        droneId={f.drone.id}
                        mode="eo"
                        onFail={() => videoFailed(f.drone.id)}
                        onAspect={(a) => setAspects((m) => (m[f.drone.id] === a ? m : { ...m, [f.drone.id]: a }))}
                      />
                    ),
                  }
                : {})}
            />
          ))}
        </div>
      )}
    </section>
  )
}
