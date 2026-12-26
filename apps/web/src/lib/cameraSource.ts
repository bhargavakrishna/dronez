import { mediaStreamSchema, type DroneMediaStream, type DroneTelemetry, type MediaClip } from '@dronez/contract'

/** What the operator chose to watch for a drone. */
export type CameraChoice =
  | { readonly kind: 'auto' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'local' }
  | { readonly kind: 'custom'; readonly stream: DroneMediaStream }
  /** A recorded real clip from the server's media library. */
  | { readonly kind: 'footage'; readonly clip: MediaClip }

/** What actually plays. `synthetic` = no media available, draw the simulated sensor view. */
export type ResolvedSource =
  | { readonly kind: 'stream'; readonly stream: DroneMediaStream; readonly origin: 'drone' | 'custom' }
  /** Camera video rendered by the swarm server for simulated drones (MJPEG, ticketed). */
  | { readonly kind: 'server' }
  | { readonly kind: 'local' }
  /** Real recorded footage: the simulated AI did not look at it, so no boxes are drawn on it. */
  | { readonly kind: 'footage'; readonly clip: MediaClip }
  | { readonly kind: 'synthetic' }
  /** A real drone with no picture right now. Never replaced by a drawn one. */
  | { readonly kind: 'none' }

/** Real drones report a link; simulated ones do not. */
export const isRealDrone = (drone: DroneTelemetry): boolean => drone.link !== undefined

/** Operator choice first; otherwise the drone's own stream; otherwise the server's simulated camera. */
export function resolveSource(drone: DroneTelemetry, choice: CameraChoice | undefined): ResolvedSource {
  if (choice?.kind === 'local') return { kind: 'local' }
  if (choice?.kind === 'preview' && !isRealDrone(drone)) return { kind: 'synthetic' }
  if (choice?.kind === 'footage') return { kind: 'footage', clip: choice.clip }
  if (choice?.kind === 'custom') return { kind: 'stream', stream: choice.stream, origin: 'custom' }
  if (isRealDrone(drone) && !drone.stream) return drone.camera?.live ? { kind: 'server' } : { kind: 'none' }
  return drone.stream ? { kind: 'stream', stream: drone.stream, origin: 'drone' } : { kind: 'server' }
}

/** Validates operator-typed stream settings with the same rules the server uses. */
export function parseCustomStream(kind: string, url: string): DroneMediaStream | string {
  const parsed = mediaStreamSchema.safeParse({ kind, url: url.trim() })
  return parsed.success ? parsed.data : 'Enter an http(s) URL and pick a stream type'
}

export const SOURCE_LABEL: Record<ResolvedSource['kind'], string> = {
  stream: 'LIVE',
  server: 'SIM CAMERA',
  local: 'LOCAL CAM',
  footage: 'REAL FOOTAGE',
  synthetic: 'SIM',
  none: 'NO VIDEO',
}

export const STREAM_KIND_LABEL: Record<DroneMediaStream['kind'], string> = {
  whep: 'WebRTC (WHEP)',
  mjpeg: 'MJPEG',
  video: 'MP4 / WebM / HLS',
}

/** Auto-follow may change camera at most this often, so the view (and its stream) stays put. */
export const FOLLOW_DWELL_MS = 5000

export interface CameraPick {
  readonly droneId: string
  readonly sinceMs: number
}

/**
 * Which drone the big camera shows. Feeds are re-ranked every snapshot, so picking "the top
 * feed" each time would flip cameras (and reconnect video) several times a second. Rules:
 * an explicit selection wins; otherwise keep the current drone while it is still airborne;
 * auto-follow moves to the most critical feed only after the dwell time.
 */
export function pickCamera(
  rankedIds: readonly string[],
  selectedId: string | null,
  follow: boolean,
  prev: CameraPick | null,
  nowMs: number,
): CameraPick | null {
  const top = rankedIds[0]
  if (top === undefined) return null
  const keep = prev && rankedIds.includes(prev.droneId) ? prev : null
  const next = (id: string): CameraPick => (keep?.droneId === id ? keep : { droneId: id, sinceMs: nowMs })
  if (follow) return keep && nowMs - keep.sinceMs < FOLLOW_DWELL_MS ? keep : next(top)
  if (selectedId && rankedIds.includes(selectedId)) return next(selectedId)
  return keep ?? next(top)
}
