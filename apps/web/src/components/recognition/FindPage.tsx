import type { DroneTelemetry } from '@dronez/contract'
import { useEffect, useRef, useState } from 'react'
import { useFaceSearch, type FindSource } from '../../hooks/useFaceSearch'
import { useWanted } from '../../hooks/useWanted'
import type { Api } from '../../lib/api'
import { openDroneCamera, openWebcam, openWebRtc } from '../../lib/liveSources'
import { sampleStep } from '../../lib/videoSearch'
import { EnrolForm } from './EnrolForm'
import { FindPlayer } from './FindPlayer'
import { FindResults } from './FindResults'
import { LivePlayer } from './LivePlayer'
import { SubjectPhoto } from './SubjectPhoto'

interface FindPageProps {
  readonly api: Api
  readonly token: string
  readonly siteId: string
  readonly drones: readonly DroneTelemetry[]
}

type LiveKind = 'drone' | 'webcam' | 'webrtc'

const MAX_WANTED = 10

/** Full-screen search: choose a video or a live stream and the people to look for, and watch them being found. */
export function FindPage({ api, token, siteId, drones }: FindPageProps) {
  const search = useFaceSearch(api, token)
  const wanted = useWanted(api, token)
  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const [input, setInput] = useState<FindSource['kind']>('file')
  const [fileUrl, setFileUrl] = useState<string | null>(null)
  const [durationS, setDurationS] = useState<number | null>(null)
  const [liveKind, setLiveKind] = useState<LiveKind>('drone')
  const [droneId, setDroneId] = useState('')
  const [streamUrl, setStreamUrl] = useState('')
  const [chosen, setChosen] = useState<readonly string[]>([])
  const [searched, setSearched] = useState<readonly string[]>([])
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => () => void (fileUrl && URL.revokeObjectURL(fileUrl)), [fileUrl])

  const dronesRef = useRef(drones)
  useEffect(() => {
    dronesRef.current = drones
  }, [drones])

  const running = search.status === 'running'
  const live = input === 'live'
  const drone = drones.find((d) => d.id === droneId) ?? drones[0]
  const ids = chosen.filter((id) => wanted.subjects?.some((s) => s.id === id))

  const choose = (kind: FindSource['kind']): void => {
    search.reset()
    setSearched([])
    setError(null)
    setInput(kind)
  }
  const switchTo = (kind: FindSource['kind']): void => {
    choose(kind)
    setFileUrl(null)
    setDurationS(null)
  }
  const chooseFile = (file: File | undefined): void => {
    choose('file')
    setDurationS(null)
    setFileUrl(file ? URL.createObjectURL(file) : null)
  }
  const toggle = (id: string): void => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))

  /** The chosen source, or what is still missing. */
  const source = (): FindSource | string => {
    if (!live) {
      if (!fileUrl || durationS === null) return 'Choose a video first'
      if (!Number.isFinite(durationS)) return 'This video does not say how long it is. Save it as MP4 and try again.'
      return { kind: 'file', url: fileUrl, durationS }
    }
    if (liveKind === 'webcam') return { kind: 'live', open: openWebcam }
    if (liveKind === 'webrtc') return /^https?:\/\//.test(streamUrl) ? { kind: 'live', open: (signal) => openWebRtc(streamUrl, signal) } : 'Enter the http(s) address of the stream'
    const host = hostRef.current
    if (!drone || !host) return 'No drone has connected to this site yet'
    if (drone.camera && !drone.camera.live) return `${drone.id} is not sending a picture right now`
    return { kind: 'live', open: () => openDroneCamera(api, token, { siteId, droneId: drone.id, host, isLive: () => dronesRef.current.find((d) => d.id === drone.id)?.camera?.live !== false }) }
  }

  const begin = async (): Promise<void> => {
    const from = source()
    if (typeof from === 'string') return setError(from)
    setError(null)
    setSearched(ids)
    try {
      await search.start(from, ids)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The search stopped. Try again.')
    }
  }

  const show = (timeS: number): void => {
    const video = videoRef.current
    if (!video) return
    video.pause()
    video.currentTime = timeS
  }
  const fullScreen = (): void =>
    void (document.fullscreenElement ? document.exitFullscreen() : stageRef.current?.requestFullscreen())?.catch(() => undefined)

  return (
    <div className="find-page">
      <aside className="find-setup">
        <section className="panel">
          <h2 className="panel-title">1. Where to look</h2>
          <div className="find-tabs" role="radiogroup" aria-label="Source">
            {(['file', 'live'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={input === k} className={input === k ? 'is-active' : ''} disabled={running} onClick={() => k !== input && switchTo(k)}>
                {k === 'file' ? 'Video file' : 'Live stream'}
              </button>
            ))}
          </div>
          {!live && (
            <label className="field">
              <span>Video on this computer</span>
              <input type="file" accept="video/*" disabled={running} onChange={(e) => chooseFile(e.target.files?.[0])} />
            </label>
          )}
          {live && (
            <>
              <label className="field">
                <span>Stream</span>
                <select value={liveKind} disabled={running} onChange={(e) => setLiveKind(e.target.value as LiveKind)}>
                  <option value="drone">Drone camera</option>
                  <option value="webcam">This computer&apos;s camera</option>
                  <option value="webrtc">Stream address (WebRTC)</option>
                </select>
              </label>
              {liveKind === 'drone' && drones.length > 0 && (
                <label className="field">
                  <span>Drone</span>
                  <select value={drone?.id ?? ''} disabled={running} onChange={(e) => setDroneId(e.target.value)}>
                    {drones.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.id}
                        {d.camera?.live === false ? ' (no picture)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {liveKind === 'webrtc' && (
                <label className="field">
                  <span>WHEP address. RTSP cameras need a gateway such as MediaMTX.</span>
                  <input type="url" value={streamUrl} disabled={running} placeholder="http://gateway:8889/camera/whep" onChange={(e) => setStreamUrl(e.target.value.trim())} />
                </label>
              )}
            </>
          )}
        </section>

        <section className="panel">
          <h2 className="panel-title">
            2. Who to find <span className="count">{ids.length} chosen</span>
          </h2>
          {wanted.error && <p className="auth-error" role="alert">{wanted.error}</p>}
          {wanted.subjects?.length === 0 && <p className="empty">Nobody is on the watchlist yet.</p>}
          <ul className="find-people">
            {wanted.subjects?.map((s) => (
              <li key={s.id}>
                <label>
                  <input type="checkbox" checked={ids.includes(s.id)} disabled={running || (!ids.includes(s.id) && ids.length >= MAX_WANTED)} onChange={() => toggle(s.id)} />
                  <SubjectPhoto id={s.id} url={wanted.photos[s.id]} onVisible={wanted.showPhoto} />
                  <span>
                    <b>{s.id}</b>
                    <small>{s.legalBasis}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-ghost find-add" aria-expanded={adding} disabled={running} onClick={() => setAdding((a) => !a)}>
            {adding ? 'Cancel' : 'Add a person'}
          </button>
          {adding && (
            <EnrolForm
              api={api}
              token={token}
              lists={wanted.lists}
              onAdded={async (id) => {
                await wanted.reload()
                setChosen((c) => [...c, id])
                setAdding(false)
              }}
            />
          )}
        </section>

        <div className="find-go">
          {error && <p className="auth-error" role="alert">{error}</p>}
          {running ? (
            <button type="button" className="btn-ghost" onClick={search.stop}>
              Stop{live || !durationS ? '' : ` (${Math.min(100, Math.round((search.readyS / durationS) * 100))}%)`}
            </button>
          ) : (
            <button type="button" className="btn-primary" disabled={ids.length === 0} onClick={() => void begin()}>
              {ids.length === 0 ? 'Choose who to find' : live ? 'Start watching' : 'Start search'}
            </button>
          )}
        </div>
      </aside>

      <main className="find-stage" ref={stageRef}>
        {!live && fileUrl && (
          <FindPlayer
            key={fileUrl}
            videoRef={videoRef}
            url={fileUrl}
            samples={search.samples}
            stepS={sampleStep(durationS ?? 1)}
            status={search.status}
            readyS={search.readyS}
            onDuration={setDurationS}
            onUnplayable={() => setError('This browser cannot play that video. Convert it to MP4 (H.264) and try again.')}
          />
        )}
        {live && search.status !== 'idle' && <LivePlayer key={search.startedAt} search={search} />}
        {(live ? search.status === 'idle' : !fileUrl) && (
          <p className="empty">{live ? 'Choose a stream and who to find, then start watching.' : 'Choose a video to begin.'}</p>
        )}
        <button type="button" className="btn-ghost small find-full" onClick={fullScreen}>
          Full screen
        </button>
        <div ref={hostRef} className="find-host" aria-hidden="true" />
      </main>

      <aside className="find-results">
        {searched.length === 0 && <p className="empty">People you look for appear here, next to their photo.</p>}
        <FindResults search={search} ids={searched} photos={wanted.photos} live={live} stepS={sampleStep(live ? 0 : durationS ?? 1)} onShow={show} />
      </aside>
    </div>
  )
}
