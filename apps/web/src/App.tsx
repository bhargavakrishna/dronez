import type { Command, Detection, GeoPosition, Site } from '@dronez/contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertQueue } from './components/AlertQueue'
import { CameraView } from './components/camera/CameraView'
import { ConstraintSliders } from './components/ConstraintSliders'
import { DetectionPanel } from './components/DetectionPanel'
import { DistancePanel } from './components/DistancePanel'
import { DroneInspector } from './components/DroneInspector'
import { EventStream } from './components/EventStream'
import { FeedWall } from './components/feeds/FeedWall'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FormationPalette } from './components/FormationPalette'
import { HealthPanel } from './components/HealthPanel'
import { SightingsPanel } from './components/recognition/SightingsPanel'
import { FindPage } from './components/recognition/FindPage'
import { WatchlistDialog } from './components/recognition/WatchlistDialog'
import { TopBar, type ViewMode } from './components/TopBar'
import { Viewport } from './components/Viewport'
import { appConfig } from './config'
import { useDistanceTool } from './hooks/useDistanceTool'
import { useLiveStreams } from './hooks/useLiveStreams'
import { isRealDrone } from './lib/cameraSource'
import { useSightings } from './hooks/useSightings'
import { useSwarmConnection } from './hooks/useSwarmConnection'
import { ApiError, type Api } from './lib/api'
import type { StreamEvent } from './lib/events'
import { canCommand, type StoredSession } from './lib/session'

const NOTICE_TTL_MS = 4000


interface AppProps {
  readonly api: Api
  readonly session: StoredSession
  readonly site: Site
  readonly onSwitchSite: () => void
  readonly onSignOut: () => void
  readonly onUnauthorized: () => void
}

/** If the live link stays down this long, ask the API whether the session is still valid. */
const SESSION_CHECK_MS = 3000

export function App({ api, session, site, onSwitchSite, onSignOut, onUnauthorized }: AppProps) {
  const { snapshot, status, stale, notice, sighting, send } = useSwarmConnection({
    url: appConfig.simUrl,
    token: session.token,
    siteId: site.id,
    onUnauthorized,
  })
  const mayCommand = canCommand(session.operator)
  const sightings = useSightings(api, session.token, site.id, sighting, status === 'open')
  const [editingWatchlist, setEditingWatchlist] = useState(false)
  const canFind = sightings.supported && session.operator.role === 'admin'
  const { history, events } = useLiveStreams(snapshot)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedDetectionId, setSelectedDetectionId] = useState<string | null>(null)
  const [focus, setFocus] = useState<{
    key: number
    position: GeoPosition
  } | null>(null)
  const [view, setView] = useState<ViewMode>('live')
  /** The drone in the main picture; the live map keeps it in view until the operator moves the map. */
  const [shownId, setShownId] = useState<string | null>(null)
  const [following, setFollowing] = useState(true)
  const stopFollowing = useCallback(() => setFollowing(false), [])
  const distance = useDistanceTool(snapshot?.drones ?? [], [selectedId, shownId])
  const snapshotRef = useRef(snapshot)
  const [visibleNotice, setVisibleNotice] = useState<{
    id: number
    message: string
  } | null>(null)
  const noticeSeq = useRef(0)
  const targetAltRef = useRef<number | null>(null)

  const pushNotice = useCallback((message: string) => {
    noticeSeq.current += 1
    setVisibleNotice({ id: noticeSeq.current, message })
  }, [])

  // Every notice, local or from the server, expires the same way.
  useEffect(() => {
    if (!visibleNotice) return
    const timer = setTimeout(() => setVisibleNotice(null), NOTICE_TTL_MS)
    return () => clearTimeout(timer)
  }, [visibleNotice])

  useEffect(() => {
    if (notice) pushNotice(notice.message)
  }, [notice, pushNotice])

  useEffect(() => {
    targetAltRef.current = snapshot?.target.alt ?? null
    snapshotRef.current = snapshot
  }, [snapshot])

  // A refused handshake (expired/revoked token) looks like a dropped link: confirm with the API.
  useEffect(() => {
    if (status !== 'closed') return
    const timer = setTimeout(() => {
      api.session(session.token).catch((err: unknown) => err instanceof ApiError && err.status === 401 && onUnauthorized())
    }, SESSION_CHECK_MS)
    return () => clearTimeout(timer)
  }, [status, api, session.token, onUnauthorized])

  const command = useCallback(
    (c: Command) => {
      if (!mayCommand) return pushNotice('View-only account: commands are disabled')
      if (!send(c)) pushNotice('Not connected: command not sent')
    },
    [send, pushNotice, mayCommand],
  )

  const moveTarget = useCallback(
    (p: { lat: number; lon: number }) => {
      const alt = targetAltRef.current
      if (alt !== null) command({ type: 'move_to', position: { ...p, alt } })
    },
    [command],
  )

  const flyTo = useCallback((position: GeoPosition) => {
    setFollowing(false)
    setFocus((f) => ({ key: (f?.key ?? 0) + 1, position }))
  }, [])

  const selectDetection = useCallback(
    (d: Detection) => {
      setSelectedDetectionId((cur) => (cur === d.id ? null : d.id))
      if (d.position) return flyTo(d.position)
      // On-board anomalies have no ground position: go to the drone that raised it.
      const source = snapshotRef.current?.drones.find((x) => x.id === d.confirmedBy[0])
      if (!source) return
      setSelectedId(source.id)
      flyTo(source.position)
    },
    [flyTo],
  )

  const selectDetectionById = useCallback(
    (id: string) => {
      const d = snapshotRef.current?.detections.find((x) => x.id === id)
      if (d) selectDetection(d)
    },
    [selectDetection],
  )

  const focusDrone = useCallback(
    (id: string) => {
      setSelectedId(id)
      const d = snapshotRef.current?.drones.find((x) => x.id === id)
      if (d) flyTo(d.position)
    },
    [flyTo],
  )

  const focusEvent = useCallback(
    (ref: StreamEvent['ref']) => (ref.type === 'detection' ? selectDetectionById(ref.id) : focusDrone(ref.id)),
    [selectDetectionById, focusDrone],
  )

  const selected = snapshot?.drones.find((d) => d.id === selectedId) ?? null

  return (
    <div className={`app app-${view}${stale ? ' is-stale' : ''}`}>
      <TopBar
        site={site}
        operator={session.operator}
        timeS={snapshot?.timeS ?? null}
        notice={visibleNotice?.message ?? null}
        view={view}
        status={status}
        onView={setView}
        onSwitchSite={onSwitchSite}
        onSignOut={onSignOut}
        canFind={canFind}
        {...(canFind ? { onWatchlist: () => setEditingWatchlist(true) } : {})}
      />
      {editingWatchlist && (
        <WatchlistDialog api={api} token={session.token} onRemoved={sightings.refresh} onClose={() => setEditingWatchlist(false)} />
      )}

      {view === 'find' && <FindPage api={api} token={session.token} siteId={site.id} drones={snapshot?.drones ?? []} />}

      {view !== 'live' && view !== 'find' && <aside className="sidebar left">
        {snapshot ? (
          <>
            <HealthPanel snapshot={snapshot} />
            <fieldset className="controls" disabled={!mayCommand}>
              {!mayCommand && <p className="readonly-note">View-only account: controls are locked.</p>}
              <FormationPalette current={snapshot.formation} swarm={!snapshot.drones.some(isRealDrone)} onCommand={command} />
              <ConstraintSliders constraints={snapshot.constraints} onCommand={command} />
            </fieldset>
          </>
        ) : (
          <p className="empty">Connecting to {site.name}…</p>
        )}
      </aside>}

      {view !== 'find' && <main className={`stage view-${view}`}>
        <div className="map-pane">
          <ErrorBoundary
            fallback={(error, reset) => (
              <div className="stage-error" role="alert">
                <p>3D view stopped: {error.message}</p>
                <button type="button" onClick={reset}>
                  Restart view
                </button>
              </div>
            )}
          >
            <Viewport
              snapshot={snapshot}
              selectedId={selectedId}
              selectedDetectionId={selectedDetectionId}
              overhead={view === 'live'}
              followId={following ? shownId : null}
              focus={focus}
              distance={distance.mark}
              onPickPoint={distance.pick}
              onUserMove={stopFollowing}
              onSelect={setSelectedId}
              onMoveTarget={moveTarget}
              onSelectDetection={selectDetectionById}
            />
          </ErrorBoundary>
          <DistancePanel tool={distance} />
          {stale && (
            <div className="stale-banner" role="alert">
              Telemetry stale: showing last known positions
            </div>
          )}
          {view === 'live' && !following && (
            <button type="button" className="btn-ghost map-follow" onClick={() => setFollowing(true)}>
              Follow drone
            </button>
          )}
          {selected && view !== 'live' && (
            <DroneInspector
              drone={selected}
              history={history.get(selected.id) ?? []}
              onClose={() => setSelectedId(null)}
              onCommand={command}
            />
          )}
        </div>
        {snapshot && (view === 'camera' || view === 'live') && (
          <CameraView
            canControl={mayCommand}
            onCommand={command}
            api={api}
            token={session.token}
            siteId={site.id}
            snapshot={snapshot}
            selectedId={selectedId}
            selectedDetectionId={selectedDetectionId}
            events={events}
            onSelect={setSelectedId}
            onSelectDetection={selectDetection}
            compact={view === 'live'}
            activity={view === 'live' ? <EventStream events={events} onFocus={focusEvent} /> : null}
            onShow={setShownId}
          />
        )}
        {snapshot && view === 'feeds' && (
          <FeedWall
            api={api}
            token={session.token}
            siteId={site.id}
            snapshot={snapshot}
            selectedId={selectedId}
            selectedDetectionId={selectedDetectionId}
            onSelect={setSelectedId}
          />
        )}
      </main>}

      {view !== 'find' && <aside className="sidebar right">
        {sightings.supported && (
          <SightingsPanel
            api={api}
            token={session.token}
            sightings={sightings.list}
            canReview={mayCommand}
            onChanged={sightings.apply}
            onError={pushNotice}
            onLocate={(p) => flyTo({ ...p, alt: 0 })}
          />
        )}
        <AlertQueue
          alerts={snapshot?.alerts ?? []}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onCommand={command}
        />
        <DetectionPanel
          detections={snapshot?.detections ?? []}
          timeS={snapshot?.timeS ?? 0}
          selectedId={selectedDetectionId}
          onSelect={selectDetection}
          onSelectDrone={focusDrone}
        />
        {view !== 'live' && <EventStream events={events} onFocus={focusEvent} />}
      </aside>}
    </div>
  )
}
