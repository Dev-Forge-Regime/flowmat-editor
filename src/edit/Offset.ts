import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { arcContainsAngle, arcFromBulge, pointOnArc, type Arc, type PolylineVertex } from '../geometry/Arc'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

/**
 * A copy of the element's outline at `distance`, on the side where `side` is (inside or outside for a closed shape).
 * Lines, polylines, polygons, rectangles and circles can be offset. Null for other elements and when nothing of the
 * shape is left, such as too far inwards. Loops that an offset of a winding outline makes are not cut away.
 */
export function offsetElement(element: EditorElement, distance: number, side: Vec2, id: ElementId): EditorElement | null {
  if (!(distance > 0) || !Number.isFinite(distance)) return null
  const copy = { ...element, id, parentId: null }
  const place = toCanvasPoint(element)

  switch (element.type) {
    case 'rectangle':
    case 'ellipse': {
      if (element.type === 'ellipse' && element.width !== element.height) return null
      const grow = isOutside(element, side) ? distance : -distance
      const width = element.width + grow * 2
      const height = element.height + grow * 2
      if (!(width > 0) || !(height > 0)) return null
      const box = { x: element.x - grow, y: element.y - grow, width, height }
      if (element.type === 'ellipse') return { ...copy, ...box } as EditorElement
      // A sharp corner stays sharp; a round one keeps the same centre.
      const cornerRadius = element.cornerRadius > 0 ? Math.max(0, element.cornerRadius + grow) : 0
      return { ...copy, ...box, cornerRadius } as EditorElement
    }
    case 'line': {
      const moved = offsetPath([place(element.start), place(element.end)], false, distance, side)
      if (!moved) return null
      const line = createLineElement({ id, start: moved[0], end: moved[1] })
      const { x, y, width, height, start, end } = line
      return { ...copy, x, y, width, height, start, end, rotation: 0, startBinding: null, endBinding: null } as EditorElement
    }
    case 'polygon': {
      const moved = offsetPath(element.points.map(place), true, distance, side)
      if (!moved) return null
      const { x, y, width, height, points } = createPolygonElement({ id, points: moved })
      return { ...copy, x, y, width, height, points, rotation: 0 } as EditorElement
    }
    case 'polyline': {
      const placed = element.points.map((point) => ({ ...point, ...place(point) }))
      const moved = offsetPath(placed, element.closed, distance, side)
      if (!moved) return null
      const { x, y, width, height, points } = createPolylineElement({ id, points: moved, closed: element.closed })
      return { ...copy, x, y, width, height, points, rotation: 0 } as EditorElement
    }
    default:
      return null
  }
}

function isOutside(element: Extract<EditorElement, { type: 'rectangle' | 'ellipse' }>, side: Vec2): boolean {
  const radians = (-element.rotation * Math.PI) / 180
  const dx = side.x - element.x - element.width / 2
  const dy = side.y - element.y - element.height / 2
  const x = dx * Math.cos(radians) - dy * Math.sin(radians)
  const y = dx * Math.sin(radians) + dy * Math.cos(radians)
  return element.type === 'ellipse'
    ? Math.hypot(x, y) > element.width / 2
    : Math.abs(x) > element.width / 2 || Math.abs(y) > element.height / 2
}

interface Piece {
  start: Vec2
  end: Vec2
  arc: Arc | null
}

/** Offsets a run of straight and arc pieces and joins neighbours where their lines or circles meet. */
function offsetPath(
  vertices: readonly PolylineVertex[],
  closed: boolean,
  distance: number,
  side: Vec2,
): PolylineVertex[] | null {
  const count = closed ? vertices.length : vertices.length - 1
  const pieces: Piece[] = []
  for (let index = 0; index < count; index += 1) {
    const start = vertices[index]
    const end = vertices[(index + 1) % vertices.length]
    // A repeated point makes no piece.
    if (Math.hypot(end.x - start.x, end.y - start.y) > 0) {
      pieces.push({ start, end, arc: arcFromBulge(start, end, start.bulge) })
    }
  }
  if (pieces.length === 0) return null

  // +1 is to the left of the direction of travel, as seen on screen.
  const hand = closed ? closedHand(pieces, side) : openHand(pieces, side)
  const shifted: Piece[] = []
  for (const piece of pieces) {
    const moved = shift(piece, distance * hand)
    if (!moved) return null
    shifted.push(moved)
  }

  const joints: Vec2[] = []
  for (let index = 0; index < shifted.length; index += 1) {
    if (!closed && index === 0) {
      joints.push(shifted[0].start)
      continue
    }
    const before = shifted[(index - 1 + shifted.length) % shifted.length]
    const joint = join(before, shifted[index])
    if (!joint) return null
    joints.push(joint)
  }
  if (!closed) joints.push(shifted[shifted.length - 1].end)

  const result: PolylineVertex[] = []
  for (let index = 0; index < shifted.length; index += 1) {
    const { arc, start, end } = shifted[index]
    const from = joints[index]
    const to = joints[(index + 1) % joints.length]
    if (!arc) {
      // A piece that now runs backwards has been used up by the offset.
      if ((to.x - from.x) * (end.x - start.x) + (to.y - from.y) * (end.y - start.y) <= 0) return null
      result.push({ x: from.x, y: from.y })
      continue
    }
    const direction = Math.sign(arc.sweep)
    const turn = 2 * Math.PI
    const angle = (point: Vec2) => Math.atan2(point.y - arc.center.y, point.x - arc.center.x)
    const sweep = (((((angle(to) - angle(from)) * direction) % turn) + turn) % turn) * direction
    if (Math.abs(sweep - arc.sweep) > Math.PI) return null
    result.push({ x: from.x, y: from.y, bulge: -Math.tan(sweep / 4) })
  }
  if (!closed) {
    const last = joints[joints.length - 1]
    result.push({ x: last.x, y: last.y })
  }
  return result
}

function shift({ start, end, arc }: Piece, offset: number): Piece | null {
  if (!arc) {
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    const dx = ((end.y - start.y) / length) * offset
    const dy = (-(end.x - start.x) / length) * offset
    return { start: { x: start.x + dx, y: start.y + dy }, end: { x: end.x + dx, y: end.y + dy }, arc: null }
  }
  // Travelling clockwise on screen, the left hand points away from the centre.
  const radius = arc.radius + offset * Math.sign(arc.sweep)
  if (!(radius > 0)) return null
  const moved = { ...arc, radius }
  return { start: pointOnArc(moved, 0), end: pointOnArc(moved, 1), arc: moved }
}

/** Where two neighbouring offset pieces meet, taking their lines and circles as unbounded. */
function join(before: Piece, after: Piece): Vec2 | null {
  const gap = Math.hypot(before.end.x - after.start.x, before.end.y - after.start.y)
  const size = Math.hypot(after.end.x - after.start.x, after.end.y - after.start.y)
  if (gap <= 1e-9 * size) return after.start
  const near = { x: (before.end.x + after.start.x) / 2, y: (before.end.y + after.start.y) / 2 }
  const found = crossUnbounded(before, after)
  if (found.length === 0) return null
  return found.reduce((best, point) =>
    Math.hypot(point.x - near.x, point.y - near.y) < Math.hypot(best.x - near.x, best.y - near.y) ? point : best,
  )
}

function crossUnbounded(a: Piece, b: Piece): Vec2[] {
  if (a.arc && b.arc) return crossCircles(a.arc, b.arc)
  if (a.arc) return crossLineCircle(b, a.arc)
  if (b.arc) return crossLineCircle(a, b.arc)
  const r = { x: a.end.x - a.start.x, y: a.end.y - a.start.y }
  const s = { x: b.end.x - b.start.x, y: b.end.y - b.start.y }
  const cross = r.x * s.y - r.y * s.x
  if (!(Math.abs(cross) > 1e-12 * Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y))) return []
  const t = ((b.start.x - a.start.x) * s.y - (b.start.y - a.start.y) * s.x) / cross
  return [{ x: a.start.x + r.x * t, y: a.start.y + r.y * t }]
}

function crossLineCircle({ start, end }: Piece, arc: Arc): Vec2[] {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const squared = dx * dx + dy * dy
  const t = ((arc.center.x - start.x) * dx + (arc.center.y - start.y) * dy) / squared
  const off = Math.hypot(start.x + t * dx - arc.center.x, start.y + t * dy - arc.center.y)
  if (off > arc.radius * (1 + 1e-9)) return []
  const half = Math.sqrt(Math.max(0, (arc.radius - off) * (arc.radius + off)) / squared)
  return [t - half, t + half].map((at) => ({ x: start.x + at * dx, y: start.y + at * dy }))
}

function crossCircles(a: Arc, b: Arc): Vec2[] {
  const dx = b.center.x - a.center.x
  const dy = b.center.y - a.center.y
  const apart = Math.hypot(dx, dy)
  const slack = 1e-9 * Math.max(a.radius, b.radius)
  if (!(apart > slack) || apart > a.radius + b.radius + slack || apart < Math.abs(a.radius - b.radius) - slack) return []
  const along = (apart * apart + a.radius * a.radius - b.radius * b.radius) / (2 * apart)
  const height = Math.sqrt(Math.max(0, a.radius * a.radius - along * along))
  const middle = { x: a.center.x + (dx / apart) * along, y: a.center.y + (dy / apart) * along }
  return [1, -1].map((hand) => ({ x: middle.x - (dy / apart) * height * hand, y: middle.y + (dx / apart) * height * hand }))
}

/** Which hand of the nearest piece the point is on. */
function openHand(pieces: readonly Piece[], side: Vec2): 1 | -1 {
  let best = { distance: Number.POSITIVE_INFINITY, hand: 1 as 1 | -1 }
  for (const { start, end, arc } of pieces) {
    let distance: number
    let hand: 1 | -1
    if (arc) {
      const angle = Math.atan2(side.y - arc.center.y, side.x - arc.center.x)
      const fromCenter = Math.hypot(side.x - arc.center.x, side.y - arc.center.y)
      distance = arcContainsAngle(arc, angle)
        ? Math.abs(fromCenter - arc.radius)
        : Math.min(Math.hypot(side.x - start.x, side.y - start.y), Math.hypot(side.x - end.x, side.y - end.y))
      hand = fromCenter > arc.radius === arc.sweep > 0 ? 1 : -1
    } else {
      const dx = end.x - start.x
      const dy = end.y - start.y
      const t = Math.max(0, Math.min(1, ((side.x - start.x) * dx + (side.y - start.y) * dy) / (dx * dx + dy * dy)))
      distance = Math.hypot(side.x - start.x - t * dx, side.y - start.y - t * dy)
      hand = (side.x - start.x) * dy - (side.y - start.y) * dx >= 0 ? 1 : -1
    }
    if (distance < best.distance) best = { distance, hand }
  }
  return best.hand
}

/** The hand that leads towards the side of the outline the point is on. */
function closedHand(pieces: readonly Piece[], side: Vec2): 1 | -1 {
  const outline = pieces.flatMap(({ start, arc }) =>
    arc ? Array.from({ length: 32 }, (_, index) => pointOnArc(arc, index / 32)) : [start],
  )
  let inside = false
  let area = 0
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const a = outline[i]
    const b = outline[j]
    if (a.y > side.y !== b.y > side.y && side.x < ((b.x - a.x) * (side.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    area += b.x * a.y - a.x * b.y
  }
  // With y down, a positive area means the outline runs clockwise on screen, and its left hand points outwards.
  const outwards = area > 0 ? 1 : -1
  return (inside ? -outwards : outwards) as 1 | -1
}
