import type { Box2 } from './Box2'
import { boxFromPoints } from './Box2'
import type { Vec2 } from './Vec2'

/** A circular arc on the canvas. Angles are radians from the x axis towards the y axis (clockwise on screen). */
export interface Arc {
  center: Vec2
  radius: number
  startAngle: number
  /** Signed: positive runs clockwise on screen. Less than a full turn. */
  sweep: number
}

/** A vertex of a polyline. `bulge` shapes the segment that starts at it. */
export interface PolylineVertex extends Vec2 {
  /**
   * The tangent of a quarter of the arc's angle, as in DXF: 0 or none is straight, 1 a half circle, positive turns
   * counterclockwise on screen.
   */
  bulge?: number
}

export interface PolylineSegment {
  start: Vec2
  end: Vec2
  arc: Arc | null
}

const TURN = 2 * Math.PI
/** Bulges flatter than this are drawn and measured as straight. */
const STRAIGHT = 1e-9
const ANGLE_SLACK = 1e-9

/** The arc from `start` to `end` with a bulge, or null when the segment is straight or has no length. */
export function arcFromBulge(start: Vec2, end: Vec2, bulge: number | undefined): Arc | null {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const chord = Math.hypot(dx, dy)
  if (bulge === undefined || !(Math.abs(bulge) >= STRAIGHT) || !Number.isFinite(bulge) || !(chord > 0)) return null
  // From the chord's middle towards the centre.
  const across = (1 - bulge * bulge) / (4 * bulge)
  const center = { x: (start.x + end.x) / 2 + dy * across, y: (start.y + end.y) / 2 - dx * across }
  return {
    center,
    radius: (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge)),
    startAngle: Math.atan2(start.y - center.y, start.x - center.x),
    sweep: -4 * Math.atan(bulge),
  }
}

/** The bulge of the arc from `start` to `end` that passes through `through`; 0 when the three are in line. */
export function bulgeThrough(start: Vec2, through: Vec2, end: Vec2): number {
  const a = { x: start.x - through.x, y: start.y - through.y }
  const b = { x: end.x - through.x, y: end.y - through.y }
  const cross = (through.x - start.x) * (end.y - start.y) - (through.y - start.y) * (end.x - start.x)
  const size = Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)
  if (!(Math.abs(cross) > 1e-12 * size)) return 0
  // Half of what the angle seen from the point leaves of a half turn.
  const seen = Math.atan2(Math.abs(a.x * b.y - a.y * b.x), a.x * b.x + a.y * b.y)
  return (cross < 0 ? 1 : -1) * Math.tan((Math.PI - seen) / 2)
}

export function pointOnArc(arc: Arc, share: number): Vec2 {
  const angle = arc.startAngle + arc.sweep * share
  return { x: arc.center.x + arc.radius * Math.cos(angle), y: arc.center.y + arc.radius * Math.sin(angle) }
}

/** Whether the arc passes the direction `angle` from its centre. */
export function arcContainsAngle(arc: Arc, angle: number): boolean {
  const turned = (((angle - arc.startAngle) * Math.sign(arc.sweep)) % TURN + TURN) % TURN
  return turned <= Math.abs(arc.sweep) + ANGLE_SLACK || turned >= TURN - ANGLE_SLACK
}

export function getArcBounds(arc: Arc): Box2 {
  const points = [pointOnArc(arc, 0), pointOnArc(arc, 1)]
  // The arc reaches furthest where it crosses an axis direction.
  for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    if (arcContainsAngle(arc, Math.atan2(y, x))) {
      points.push({ x: arc.center.x + x * arc.radius, y: arc.center.y + y * arc.radius })
    }
  }
  return boxFromPoints(points)
}

export function distanceToArc(point: Vec2, arc: Arc): number {
  const dx = point.x - arc.center.x
  const dy = point.y - arc.center.y
  if (arcContainsAngle(arc, Math.atan2(dy, dx))) return Math.abs(Math.hypot(dx, dy) - arc.radius)
  return Math.min(
    ...[pointOnArc(arc, 0), pointOnArc(arc, 1)].map((end) => Math.hypot(point.x - end.x, point.y - end.y)),
  )
}

/** Where the segment from `a` to `b` crosses or touches the arc. */
export function intersectSegmentArc(a: Vec2, b: Vec2, arc: Arc): Vec2[] {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (!(lengthSquared > 0)) return []
  const nearest = ((arc.center.x - a.x) * dx + (arc.center.y - a.y) * dy) / lengthSquared
  const off = Math.hypot(a.x + nearest * dx - arc.center.x, a.y + nearest * dy - arc.center.y)
  if (off > arc.radius * (1 + 1e-9)) return []
  const half = Math.sqrt(Math.max(0, (arc.radius - off) * (arc.radius + off)) / lengthSquared)
  return (half === 0 ? [nearest] : [nearest - half, nearest + half])
    .filter((t) => t >= -1e-9 && t <= 1 + 1e-9)
    .map((t) => ({ x: a.x + t * dx, y: a.y + t * dy }))
    .filter((point) => arcContainsAngle(arc, Math.atan2(point.y - arc.center.y, point.x - arc.center.x)))
}

/** Where two arcs cross or touch. Arcs of the same circle give none. */
export function intersectArcs(first: Arc, second: Arc): Vec2[] {
  const dx = second.center.x - first.center.x
  const dy = second.center.y - first.center.y
  const apart = Math.hypot(dx, dy)
  const slack = 1e-9 * Math.max(first.radius, second.radius)
  if (!(apart > slack)) return []
  if (apart > first.radius + second.radius + slack || apart < Math.abs(first.radius - second.radius) - slack) return []
  const along = (apart * apart + first.radius * first.radius - second.radius * second.radius) / (2 * apart)
  const height = Math.sqrt(Math.max(0, first.radius * first.radius - along * along))
  const middle = { x: first.center.x + (dx / apart) * along, y: first.center.y + (dy / apart) * along }
  const sides = height <= slack ? [0] : [1, -1]
  return sides
    .map((side) => ({ x: middle.x - (dy / apart) * height * side, y: middle.y + (dx / apart) * height * side }))
    .filter((point) =>
      [first, second].every((arc) => arcContainsAngle(arc, Math.atan2(point.y - arc.center.y, point.x - arc.center.x))),
    )
}

/** The segments of a polyline, the closing one included. */
export function getPolylineSegments(points: readonly PolylineVertex[], closed: boolean): PolylineSegment[] {
  const count = closed && points.length > 1 ? points.length : Math.max(0, points.length - 1)
  return Array.from({ length: count }, (_, index) => {
    const start = points[index]
    const end = points[(index + 1) % points.length]
    return { start, end, arc: arcFromBulge(start, end, start.bulge) }
  })
}

/** The box around a polyline, its arcs included. */
export function getPolylineBounds(points: readonly PolylineVertex[], closed: boolean): Box2 {
  return boxFromPoints([
    ...points,
    ...getPolylineSegments(points, closed).flatMap(({ arc }) => {
      if (!arc) return []
      const box = getArcBounds(arc)
      return [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }]
    }),
  ])
}
