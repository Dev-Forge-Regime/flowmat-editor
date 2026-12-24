import { unitVector } from '../geometry/Direction'
import type { Vec2 } from '../geometry/Vec2'

export interface TrackingOptions {
  /** The points that have been acquired, followed along. */
  points: readonly Vec2[]
  /** Degrees between the directions followed: 90 is level and upright only. */
  step?: number
}

/** A dotted line to show: from the point followed to where the cursor lands. */
export interface TrackingPath {
  from: Vec2
  to: Vec2
}

export interface Tracked {
  point: Vec2
  /** One path, or two where the point is where they cross. */
  paths: TrackingPath[]
}

interface Line {
  from: Vec2
  direction: Vec2
  /** How far the cursor is off it, and how far along it. */
  off: number
  along: number
}

/**
 * Where the cursor lands when it is near a line out of one of the given points: on that line, or where two such lines
 * cross. `held` is a line the point has to stay on, as ortho has it; then only its crossings are taken.
 */
export function findObjectTracking(
  pointer: Vec2,
  radius: number,
  options: TrackingOptions,
  held?: { from: Vec2; to: Vec2 },
): Tracked | null {
  const { points, step = 90 } = options
  if (!(step > 0) || !(radius > 0)) return null
  const at = held?.to ?? pointer
  const lines: Line[] = []
  for (const from of points) {
    for (let angle = 0; angle < 180 - 1e-9; angle += step) {
      const direction = unitVector(angle)
      const dx = at.x - from.x
      const dy = at.y - from.y
      const off = Math.abs(dx * direction.y - dy * direction.x)
      // At the point itself there is nothing to follow.
      if (off <= radius && Math.hypot(dx, dy) > radius) lines.push({ from, direction, off, along: dx * direction.x + dy * direction.y })
    }
  }
  lines.sort((a, b) => a.off - b.off)

  let fixed: Line | null = null
  if (held) {
    const length = Math.hypot(held.to.x - held.from.x, held.to.y - held.from.y)
    if (!(length > 0)) return null
    fixed = { from: held.from, direction: { x: (held.to.x - held.from.x) / length, y: (held.to.y - held.from.y) / length }, off: 0, along: length }
  }

  const firsts = fixed ? [fixed] : lines
  for (const first of firsts) {
    for (const second of lines) {
      if (second === first) continue
      const cross = first.direction.x * second.direction.y - first.direction.y * second.direction.x
      if (Math.abs(cross) < 1e-9) continue
      const along = ((second.from.x - first.from.x) * second.direction.y - (second.from.y - first.from.y) * second.direction.x) / cross
      const point = { x: first.from.x + first.direction.x * along, y: first.from.y + first.direction.y * along }
      // The crossing has to be where the cursor is, not merely somewhere the two lines lead.
      if (Math.hypot(point.x - at.x, point.y - at.y) > radius * 2) continue
      return { point, paths: [{ from: first.from, to: point }, { from: second.from, to: point }] }
    }
  }
  const best = lines[0]
  if (fixed || !best) return null
  const point = { x: best.from.x + best.direction.x * best.along, y: best.from.y + best.direction.y * best.along }
  return { point, paths: [{ from: best.from, to: point }] }
}
