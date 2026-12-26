import type { Command, Detection, MediaClip, SnapshotMessage } from '@dronez/contract'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { isRealDrone, pickCamera, resolveSource, SOURCE_LABEL, type CameraChoice, type CameraPick } from '../../lib/cameraSource'
import { rankFeeds, SEVERITY_ICON } from '../../lib/detections'
import type { Api } from '../../lib/api'
import type { StreamEvent } from '../../lib/events'
import { formatClock } from '../../lib/status'
import { DroneFeed } from '../feeds/DroneFeed'
import { FeedOverlay } from '../feeds/FeedOverlay'
import { SyntheticSensor } from '../feeds/SyntheticSensor'
import { AnomalyLog } from './AnomalyLog'
import { MediaPlayer } from './MediaPlayer'
import { GimbalControl } from './GimbalControl'
import { FootageVideo } from './FootageVideo'
import { ServerVideo } from './ServerVideo'
import { DroneStatusBar } from './DroneStatusBar'
import { gimbalLabel } from '../../lib/gimbal'
import { SourcePicker } from './SourcePicker'

interface CameraViewProps {
  readonly api: Api
  readonly token: string
  readonly siteId: string
  readonly snapshot: SnapshotMessage
  readonly selectedId: string | null
  readonly selectedDetectionId: string | null
  readonly events: readonly StreamEvent[]
  readonly onSelect: (droneId: string) => void
  readonly onSelectDetection: (d: Detection) => void
  readonly canControl: boolean
  readonly onCommand: (c: Command) => void
  /** Watching: only the picture and the drone's status. Camera controls stay in the full view. */
  readonly compact: boolean
  readonly onShow: (droneId: string) => void
  /** Shown under the status bar. */
  readonly activity: ReactNode
}

const SOURCE_NAME: Record<CameraChoice['kind'], string> = {
  auto: 'drone camera',
  preview: 'preview only',
  local: 'device camera',
  custom: 'custom URL',
  footage: 'real footage',
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

/** Full-size camera for one drone with the AI's processed anomalies drawn on the live picture. */
export function CameraView({
  api,
  token,
  siteId,
  snapshot,
  selectedId,
  selectedDetectionId,
  events,
  onSelect,
  onSelectDetection,
  canControl,
  onCommand,
  compact,
  onShow,
  activity,
}: CameraViewProps) {
  const [follow, setFollow] = useState(false)
  const [choices, setChoices] = useState<ReadonlyMap<string, CameraChoice>>(new Map())
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map())
  const [picking, setPicking] = useState(false)
  const [thermal, setThermal] = useState(false)
  const [aspect, setAspect] = useState(4 / 3)
  const [clips, setClips] = useState<readonly MediaClip[]>([])

  useEffect(() => {
    let cancelled = false
    // Optional feature: a server without footage (or an older one) simply offers no clips.
    api.mediaClips(token).then(
      (list) => !cancelled && setClips(list),
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [api, token])

  const feeds = useMemo(
    () => rankFeeds(snapshot.drones, snapshot.detections, snapshot.alerts),
    [snapshot.drones, snapshot.detections, snapshot.alerts],
  )
  const pickRef = useRef<CameraPick | null>(null)
  const pick = pickCamera(
    feeds.map((f) => f.drone.id),
    selectedId ?? null,
    follow,
    pickRef.current,
    Date.now(),
  )
  useEffect(() => {
    pickRef.current = pick
  })
  const current = feeds.find((f) => f.drone.id === pick?.droneId) ?? null

  const shownId = current?.drone.id
  useEffect(() => {
    if (shownId) onShow(shownId)
  }, [shownId, onShow])

  const choose = useCallback((droneId: string, choice: CameraChoice) => {
    setChoices((m) => new Map(m).set(droneId, choice))
    setFailed((m) => {
      const next = new Map(m)
      next.delete(droneId)
      return next
    })
  }, [])

  const failFor = useCallback((id: string) => (reason: string) => setFailed((m) => new Map(m).set(id, reason)), [])
  const failCurrent = useMemo(
    () => (current ? failFor(current.drone.id) : () => undefined),
    [current?.drone.id, failFor],
  )

  if (!current)
    return (
      <section className="camera-view">
        <p className="empty">No drones airborne.</p>
      </section>
    )

  const { drone, hits, worst } = current
  const choice = choices.get(drone.id) ?? { kind: 'auto' as const }
  const failure = failed.get(drone.id) ?? null
  const real = isRealDrone(drone)
  const source = failure ? { kind: real ? ('none' as const) : ('synthetic' as const) } : resolveSource(drone, choice)
  const detIds = new Set(snapshot.detections.filter((d) => d.confirmedBy.includes(drone.id)).map((d) => d.id))
  const droneEvents = events.filter((e) => (e.ref.type === 'drone' ? e.ref.id === drone.id : detIds.has(e.ref.id)))
  const fail = failCurrent
  /** Where the camera looks: drone heading plus gimbal pan. */
  const lookDeg = (((drone.headingDeg + drone.gimbal.yawOffsetDeg) % 360) + 360) % 360

  return (
    <section className={`camera-view${compact ? ' is-compact' : ''}`} aria-label={`Camera ${drone.id}`}>
      <div className="camera-main">
        <div className={`camera-player${worst ? ` feed-${worst}` : ''}`}>
          {/* Boxes and traces must share the picture's own area, not the whole player. */}
          <div className={`camera-frame${source.kind === 'server' ? ' is-fitted' : ''}`} style={{ '--aspect': real ? aspect : 4 / 3 } as CSSProperties}>
            {source.kind === 'stream' && <MediaPlayer key={source.stream.url} source={source.stream} onFail={fail} />}
            {source.kind === 'local' && <MediaPlayer key="local" source={{ kind: 'local' }} onFail={fail} />}
            {source.kind === 'server' && (
              <ServerVideo
                api={api}
                token={token}
                siteId={siteId}
                droneId={drone.id}
                mode={thermal ? 'thermal' : 'eo'}
                onFail={fail}
                onAspect={setAspect}
              />
            )}
            {source.kind === 'none' && (
              <div className="feed-media video-loading">
                {drone.link?.online === false ? 'No contact with this drone' : 'This drone is not sending video'}
              </div>
            )}
            {source.kind === 'footage' && (
              <FootageVideo key={source.clip.id} api={api} token={token} clip={source.clip} onFail={fail} />
            )}
            {source.kind === 'synthetic' && <SyntheticSensor drone={drone} base={snapshot.base} hits={hits} />}
            {source.kind !== 'footage' && <FeedOverlay hits={hits} highlightId={selectedDetectionId} />}
          </div>
          {!compact && <span className="feed-crosshair big" aria-hidden="true" />}
          <div className="camera-hud top">
            <span className="feed-id">
              {drone.id} <em>{drone.role.toUpperCase()}</em>
            </span>
            <span className="compass" aria-label={`Camera facing ${lookDeg.toFixed(0)} degrees`}>
              {COMPASS[Math.round(lookDeg / 45) % 8]} {lookDeg.toFixed(0)}°
            </span>
            <span className="feed-live">
              <i className={source.kind === 'synthetic' || source.kind === 'none' ? 'dot sim' : 'dot live'} />
              {real && source.kind === 'server' ? 'LIVE' : SOURCE_LABEL[source.kind]} · {formatClock(snapshot.timeS)}
            </span>
          </div>
          {failure && (
            <div className="camera-fail" role="alert">
              Stream unavailable ({failure}). {real ? 'No picture.' : 'Showing synthetic view.'}{' '}
              <button type="button" onClick={() => choose(drone.id, choice)}>
                Retry
              </button>
            </div>
          )}
          {source.kind === 'footage' && (
            <span className="footage-note">
              Real footage · AI boxes off (this drone&apos;s detections are simulated; see the list)
            </span>
          )}
          {worst && !compact && source.kind !== 'footage' && (
            <span className={`camera-alert feed-count-${worst}`}>
              {SEVERITY_ICON[worst]} {hits.length} detection{hits.length === 1 ? '' : 's'} in view
            </span>
          )}
          {!compact && <div className="camera-hud bottom">
            <span>ALT {drone.position.alt.toFixed(1)} m</span>
            <span>SPD {drone.speedMps.toFixed(1)} m/s</span>
            <span>BAT {drone.battery.toFixed(0)}%</span>
            <span>GPS ±{drone.gpsErrorM.toFixed(1)} m</span>
            <span>CAM {gimbalLabel(drone.gimbal)}</span>
            <span>
              {drone.position.lat.toFixed(5)}, {drone.position.lon.toFixed(5)}
            </span>
          </div>}
        </div>
        {compact && (
          <DroneStatusBar
            drone={drone}
            problem={snapshot.alerts.find((a) => a.droneId === drone.id)?.message ?? null}
            canControl={canControl}
            onCommand={onCommand}
          />
        )}
        {!compact && <div className="camera-controls">
          <button type="button" onClick={() => setPicking((p) => !p)} aria-expanded={picking}>
            Video source: {SOURCE_NAME[choice.kind]}
          </button>
          {source.kind === 'server' && !real && (
            <div className="seg" role="radiogroup" aria-label="Camera band">
              <button
                type="button"
                role="radio"
                aria-checked={!thermal}
                className={!thermal ? 'is-active' : ''}
                onClick={() => setThermal(false)}
              >
                EO
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={thermal}
                className={thermal ? 'is-active' : ''}
                onClick={() => setThermal(true)}
              >
                IR
              </button>
            </div>
          )}
          {clips.map((clip) => {
            const on = source.kind === 'footage' && source.clip.id === clip.id
            return (
              <button
                key={clip.id}
                type="button"
                className={`footage-btn${on ? ' is-active' : ''}`}
                aria-pressed={on}
                title={clip.title}
                onClick={() => choose(drone.id, on ? { kind: 'auto' } : { kind: 'footage', clip })}
              >
                {on ? '■ Stop real video' : `▶ Real video: ${clip.title}`}
              </button>
            )
          })}
          <label className="toggle">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            Auto-follow most critical feed
          </label>
          {source.kind === 'server' && (
            <GimbalControl droneId={drone.id} current={drone.gimbal} disabled={!canControl} onCommand={onCommand} />
          )}
          {picking && (
            <SourcePicker
              drone={drone}
              choice={choice}
              onChoose={(c) => choose(drone.id, c)}
              onClose={() => setPicking(false)}
              clips={clips}
            />
          )}
        </div>}
        {feeds.length > 1 && <div className="camera-strip" aria-label="Switch camera">
          {feeds.map((f) => (
            <DroneFeed
              key={f.drone.id}
              feed={f}
              base={snapshot.base}
              timeS={snapshot.timeS}
              selected={f.drone.id === drone.id}
              highlightDetectionId={selectedDetectionId}
              onSelect={(id) => {
                setFollow(false)
                onSelect(id)
              }}
            />
          ))}
        </div>}
        {activity}
      </div>
      {!compact && <AnomalyLog
        droneId={drone.id}
        hits={hits}
        timeS={snapshot.timeS}
        events={droneEvents}
        selectedDetectionId={selectedDetectionId}
        onSelect={onSelectDetection}
      />}
    </section>
  )
}
