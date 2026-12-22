import type { Box2 } from '../geometry/Box2'
import type { Vec2 } from '../geometry/Vec2'

export interface Camera {
  x: number
  y: number
  zoom: number
}

export const DEFAULT_CAMERA: Camera = Object.freeze({ x: 0, y: 0, zoom: 1 })

export function createCamera(input: Partial<Camera> = {}): Camera {
  const camera = {
    x: input.x ?? DEFAULT_CAMERA.x,
    y: input.y ?? DEFAULT_CAMERA.y,
    zoom: input.zoom ?? DEFAULT_CAMERA.zoom,
  }
  assertValidCamera(camera)
  return camera
}

export function screenToCanvasPoint(point: Vec2, camera: Camera): Vec2 {
  assertValidCamera(camera)
  return {
    x: (point.x - camera.x) / camera.zoom,
    y: (point.y - camera.y) / camera.zoom,
  }
}

export function canvasToScreenPoint(point: Vec2, camera: Camera): Vec2 {
  assertValidCamera(camera)
  return {
    x: point.x * camera.zoom + camera.x,
    y: point.y * camera.zoom + camera.y,
  }
}

export function zoomCameraAtScreenPoint(camera: Camera, screenPoint: Vec2, nextZoom: number): Camera {
  const canvasPoint = screenToCanvasPoint(screenPoint, camera)
  return createCamera({
    x: screenPoint.x - canvasPoint.x * nextZoom,
    y: screenPoint.y - canvasPoint.y * nextZoom,
    zoom: nextZoom,
  })
}

/** How far a view may zoom: from a site plan in millimetres to a detail. */
export const MIN_ZOOM = 1e-4
export const MAX_ZOOM = 1e4

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

/** ZOOM Extents: the camera that centres `box` in a view of `width` × `height` screen units. */
export function fitCamera(box: Box2, width: number, height: number, padding = 32): Camera {
  const room = { x: Math.max(1, width - padding * 2), y: Math.max(1, height - padding * 2) }
  const fit = Math.min(room.x / box.width, room.y / box.height)
  const zoom = clampZoom(Number.isFinite(fit) && fit > 0 ? fit : 1)
  return createCamera({
    x: width / 2 - (box.x + box.width / 2) * zoom,
    y: height / 2 - (box.y + box.height / 2) * zoom,
    zoom,
  })
}

/** Two fingers moving from one pair of screen points to another: zoom by their spread and pan with their middle. */
export function pinchCamera(camera: Camera, from: readonly [Vec2, Vec2], to: readonly [Vec2, Vec2]): Camera {
  const spread = ([a, b]: readonly [Vec2, Vec2]) => Math.hypot(a.x - b.x, a.y - b.y)
  const middle = ([a, b]: readonly [Vec2, Vec2]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const was = spread(from)
  const zoom = was > 0 && spread(to) > 0 ? clampZoom((camera.zoom * spread(to)) / was) : camera.zoom
  const held = screenToCanvasPoint(middle(from), camera)
  const now = middle(to)
  return createCamera({ x: now.x - held.x * zoom, y: now.y - held.y * zoom, zoom })
}

function assertValidCamera(camera: Camera) {
  if (!Number.isFinite(camera.x) || !Number.isFinite(camera.y)) {
    throw new Error('Camera position must be finite.')
  }
  if (!Number.isFinite(camera.zoom) || camera.zoom <= 0) {
    throw new Error('Camera zoom must be a positive finite number.')
  }
}
