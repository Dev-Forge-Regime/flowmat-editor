import { unitVector } from '../geometry/Direction'
import type { Vec2 } from '../geometry/Vec2'

/** Ortho: keeps the point level with or straight above or below `from`, whichever is nearer. */
export function applyOrtho(from: Vec2, point: Vec2): Vec2 {
  return Math.abs(point.x - from.x) >= Math.abs(point.y - from.y)
    ? { x: point.x, y: from.y }
    : { x: from.x, y: point.y }
}

export interface PolarTrackingOptions {
  /** Degrees between tracked angles, such as 45 or 15. */
  increment: number
  /** How far off a tracked angle, in degrees, the cursor may be and still be drawn to it. */
  tolerance: number
}

export interface PolarTracking {
  point: Vec2
  /** Degrees from the x axis towards the y axis (clockwise on the canvas), 0 up to 360. */
  angle: number
}

/** Polar tracking: the point on the nearest tracked ray from `from`, or null when the cursor is not near one. */
export function findPolarTracking(from: Vec2, point: Vec2, options: PolarTrackingOptions): PolarTracking | null {
  const { increment, tolerance } = options
  const dx = point.x - from.x
  const dy = point.y - from.y
  if (!(increment > 0) || (dx === 0 && dy === 0)) return null
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI
  const tracked = Math.round(angle / increment) * increment
  if (!(Math.abs(angle - tracked) <= tolerance)) return null
  const direction = unitVector(tracked)
  const along = dx * direction.x + dy * direction.y
  return {
    point: { x: from.x + direction.x * along, y: from.y + direction.y * along },
    angle: ((tracked % 360) + 360) % 360,
  }
}
