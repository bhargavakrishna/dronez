import type { GeoPosition, SnapshotMessage } from '@dronez/contract'
import { useEffect, useRef } from 'react'
import { appConfig } from '../config'
import type { DistanceMark } from '../hooks/useDistanceTool'
import { createSwarmScene, type SceneCallbacks, type SwarmScene } from '../scene/swarmScene'
import { createViewer } from '../scene/viewer'

interface ViewportProps extends SceneCallbacks {
  readonly snapshot: SnapshotMessage | null
  readonly selectedId: string | null
  readonly selectedDetectionId: string | null
  readonly overhead: boolean
  readonly followId: string | null
  readonly distance: DistanceMark | null
  /** Changing `key` re-flies the camera, even to the same point. */
  readonly focus: { readonly key: number; readonly position: GeoPosition } | null
}

/** 3D digital-twin viewport. Cesium is managed imperatively; React only feeds it snapshots. */
export function Viewport({ snapshot, selectedId, selectedDetectionId, overhead, followId, focus, distance, onSelect, onMoveTarget, onSelectDetection, onUserMove, onPickPoint }: ViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<SwarmScene | null>(null)
  const callbacksRef = useRef<SceneCallbacks>({ onSelect, onMoveTarget, onSelectDetection, onUserMove, onPickPoint })

  useEffect(() => {
    callbacksRef.current = { onSelect, onMoveTarget, onSelectDetection, onUserMove, onPickPoint }
  }, [onSelect, onMoveTarget, onSelectDetection, onUserMove, onPickPoint])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const viewer = createViewer(container, appConfig.imageryUrl)
    sceneRef.current = createSwarmScene(viewer, {
      onSelect: (id) => callbacksRef.current.onSelect(id),
      onMoveTarget: (p) => callbacksRef.current.onMoveTarget(p),
      onSelectDetection: (id) => callbacksRef.current.onSelectDetection(id),
      onPickPoint: (p) => callbacksRef.current.onPickPoint(p),
      onUserMove: () => callbacksRef.current.onUserMove(),
    })
    return () => {
      sceneRef.current?.destroy()
      sceneRef.current = null
      viewer.destroy()
    }
  }, [])

  useEffect(() => {
    sceneRef.current?.setCamera({ overhead, followId })
  }, [overhead, followId])

  useEffect(() => {
    if (snapshot) sceneRef.current?.update(snapshot, selectedId, selectedDetectionId, distance)
  }, [snapshot, selectedId, selectedDetectionId, distance])

  useEffect(() => {
    if (focus) sceneRef.current?.focus(focus.position)
  }, [focus])

  return <div ref={containerRef} className="viewport" aria-label="Map" />
}
