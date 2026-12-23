import { isConstructionLine } from '../geometry/Construction'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import {
  arcContainsAngle,
  distanceToArc,
  getPolylineSegments,
  pointOnArc,
  type PolylineSegment,
  type PolylineVertex,
} from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import { crossCircles, crossLineCircle, crossLines } from '../geometry/Unbounded'
import type { EditorElement, LineStyle, PolylineElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { crossPieces, getElementPath } from './Path'

const TURN = 2 * Math.PI
/** Positions along a path this close (in pieces) are one place. */
const SAME = 1e-9

/**
 * Cuts away the part of `target` under `pick`, up to where the cutters cross it. Returns what takes the target's place
 * (one or two elements, the first keeping its id), or null when nothing crosses it or it cannot be trimmed. A closed
 * shape needs two crossings and becomes an open polyline; a circle becomes an arc.
 */
export function trimElement(
  target: EditorElement,
  cutters: readonly EditorElement[],
  pick: Vec2,
  nextId: () => ElementId,
): EditorElement[] | null {
  const path = getElementPath(target)
  if (!path || target.type === 'freehand' || target.type === 'table' || isConstructionLine(target)) return null
  const pieces = getPolylineSegments(path.points, path.closed)
  const count = pieces.length
  if (count === 0) return null

  const cutting = piecesOf(cutters, target.id)
  const found = pieces.flatMap((piece, index) =>
    cutting.flatMap((cutter) => crossPieces(piece, cutter).map((point) => index + shareAt(piece, point))),
  )
  // On a closed path the end is the start again.
  const cuts = found
    .map((at) => (path.closed && count - at <= SAME ? 0 : at))
    .filter((at) => path.closed || (at > SAME && at < count - SAME))
    .sort((a, b) => a - b)
    .filter((at, index, all) => index === 0 || at - all[index - 1] > SAME)
  const picked = nearestAlong(pieces, pick)
  const before = cuts.filter((at) => at < picked).pop()
  const after = cuts.find((at) => at > picked)

  if (path.closed) {
    if (cuts.length < 2) return null
    const from = after ?? cuts[0]
    let to = before ?? cuts[cuts.length - 1]
    if (to <= from) to += count
    return [rebuild(target, subPath(pieces, from, to), target.id, false, false)]
  }

  if (before === undefined && after === undefined) return null
  const kept: EditorElement[] = []
  if (before !== undefined) kept.push(rebuild(target, subPath(pieces, 0, before), target.id, true, false))
  if (after !== undefined) {
    kept.push(rebuild(target, subPath(pieces, after, count), kept.length ? nextId() : target.id, false, true))
  }
  return kept
}

/**
 * BREAK: opens a shape between two points on it; the same point twice splits it there. Returns what takes the target's
 * place, or null when it cannot be broken there. A closed shape needs two different points, and loses the part that runs
 * from the first to the second.
 */
export function breakElement(
  target: EditorElement,
  first: Vec2,
  second: Vec2,
  nextId: () => ElementId,
): EditorElement[] | null {
  const path = getElementPath(target)
  if (!path || target.type === 'freehand' || target.type === 'table' || isConstructionLine(target)) return null
  const pieces = getPolylineSegments(path.points, path.closed)
  const count = pieces.length
  if (count === 0) return null
  const a = nearestAlong(pieces, first)
  const b = nearestAlong(pieces, second)

  if (path.closed) {
    if (Math.abs(a - b) <= SAME) return null
    const to = a <= b ? a + count : a
    return to - b > SAME ? [rebuild(target, subPath(pieces, b, to), target.id, false, false)] : null
  }

  const low = Math.min(a, b)
  const high = Math.max(a, b)
  const kept: EditorElement[] = []
  if (low > SAME) kept.push(rebuild(target, subPath(pieces, 0, low), target.id, true, false))
  if (high < count - SAME) {
    kept.push(rebuild(target, subPath(pieces, high, count), kept.length ? nextId() : target.id, false, true))
  }
  // A split at an end would leave the target as it was.
  return kept.length === 0 || (low === high && kept.length < 2) ? null : kept
}

/**
 * Lengthens the end of a line or open polyline nearest `pick` to the first boundary it would reach, straight on or along
 * its arc. Null when it reaches none.
 */
export function extendElement(
  target: EditorElement,
  boundaries: readonly EditorElement[],
  pick: Vec2,
): EditorElement | null {
  if (target.type !== 'line' && target.type !== 'polyline') return null
  const path = getElementPath(target)!
  const pieces = getPolylineSegments(path.points, path.closed)
  if (path.closed || pieces.length === 0) return null

  const first = path.points[0]
  const last = path.points[path.points.length - 1]
  const atStart = Math.hypot(pick.x - first.x, pick.y - first.y) < Math.hypot(pick.x - last.x, pick.y - last.y)
  const piece = atStart ? pieces[0] : pieces[pieces.length - 1]
  const { start, end, arc } = piece

  // How far past the end each boundary crossing lies, as a share of the piece.
  const beyond = piecesOf(boundaries, target.id).flatMap((boundary) =>
    crossBeyond(piece, boundary).flatMap((point) => {
      if (!arc) {
        const share = shareOnLine(start, end, point)
        const past = atStart ? -share : share - 1
        return past > SAME ? [{ past, point }] : []
      }
      const direction = Math.sign(arc.sweep)
      const angle = Math.atan2(point.y - arc.center.y, point.x - arc.center.x)
      const from = atStart ? arc.startAngle : arc.startAngle + arc.sweep
      const turned = ((((angle - from) * direction * (atStart ? -1 : 1)) % TURN) + TURN) % TURN
      // It may not come round to meet its own other end.
      return turned > SAME && turned < TURN - Math.abs(arc.sweep) - SAME
        ? [{ past: turned / Math.abs(arc.sweep), point }]
        : []
    }),
  )
  if (beyond.length === 0) return null
  const { past, point } = beyond.reduce((best, next) => (next.past < best.past ? next : best))

  const points: PolylineVertex[] = path.points.map((vertex) => ({ ...vertex }))
  const index = atStart ? 0 : points.length - 1
  points[index] = { ...points[index], x: point.x, y: point.y }
  if (arc) {
    const vertex = atStart ? 0 : points.length - 2
    points[vertex] = { ...points[vertex], bulge: -Math.tan((arc.sweep * (1 + past)) / 4) }
  }
  return rebuild(target, points, target.id, !atStart, atStart)
}

function piecesOf(elements: readonly EditorElement[], except: ElementId): PolylineSegment[] {
  return elements.flatMap((element) => {
    if (element.id === except || element.hidden) return []
    const path = getElementPath(element)
    return path ? getPolylineSegments(path.points, path.closed) : []
  })
}

/** Crossings of the piece's endless line or whole circle with a boundary piece. */
function crossBeyond(piece: PolylineSegment, boundary: PolylineSegment): Vec2[] {
  const { start, end, arc } = piece
  const other = boundary.arc
  if (!other) {
    const found = arc
      ? crossLineCircle(boundary.start, boundary.end, arc)
      : [crossLines(start, end, boundary.start, boundary.end)].flatMap((point) => (point ? [point] : []))
    return found.filter((point) => {
      const share = shareOnLine(boundary.start, boundary.end, point)
      return share >= -SAME && share <= 1 + SAME
    })
  }
  const found = arc ? crossCircles(arc, other) : crossLineCircle(start, end, other)
  return found.filter((point) => arcContainsAngle(other, Math.atan2(point.y - other.center.y, point.x - other.center.x)))
}

function shareOnLine(start: Vec2, end: Vec2, point: Vec2): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  return ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)
}

/** How far along its piece a point on it is, from 0 to 1. */
function shareAt({ start, end, arc }: PolylineSegment, point: Vec2): number {
  if (!arc) return Math.max(0, Math.min(1, shareOnLine(start, end, point) || 0))
  const angle = Math.atan2(point.y - arc.center.y, point.x - arc.center.x)
  const turned = ((((angle - arc.startAngle) * Math.sign(arc.sweep)) % TURN) + TURN) % TURN
  // Just before the start reads as almost a full turn.
  if (turned > TURN - 1e-6) return 0
  return Math.min(1, turned / Math.abs(arc.sweep))
}

/** The position along the path nearest a point: piece number plus share. */
export function nearestAlong(pieces: readonly PolylineSegment[], point: Vec2): number {
  let best = { distance: Number.POSITIVE_INFINITY, at: 0 }
  pieces.forEach((piece, index) => {
    const { start, end, arc } = piece
    let share = shareAt(piece, point)
    let distance: number
    if (arc) {
      distance = distanceToArc(point, arc)
      // Off the arc, the nearer end is the nearest place.
      if (!arcContainsAngle(arc, Math.atan2(point.y - arc.center.y, point.x - arc.center.x))) {
        share = Math.hypot(point.x - start.x, point.y - start.y) < Math.hypot(point.x - end.x, point.y - end.y) ? 0 : 1
      }
    } else {
      distance = Math.hypot(point.x - start.x - (end.x - start.x) * share, point.y - start.y - (end.y - start.y) * share)
    }
    if (distance < best.distance) best = { distance, at: index + share }
  })
  return best.at
}

/** The vertices from one position to a later one; positions past the last piece wrap round. */
export function subPath(pieces: readonly PolylineSegment[], from: number, to: number): PolylineVertex[] {
  const vertices: PolylineVertex[] = []
  let at = from
  while (to - at > SAME) {
    const index = Math.floor(at + SAME)
    const next = Math.min(to, index + 1)
    const { start, end, arc } = pieces[index % pieces.length]
    const point = (share: number): Vec2 => {
      if (arc) return pointOnArc(arc, share)
      return { x: start.x + (end.x - start.x) * share, y: start.y + (end.y - start.y) * share }
    }
    const share = Math.max(0, at - index)
    vertices.push({ ...point(share), ...(arc ? { bulge: -Math.tan((arc.sweep * (next - index - share)) / 4) } : null) })
    if (to - next <= SAME) vertices.push(point(next - index))
    at = next
  }
  return vertices
}

/**
 * The target with a new outline. `keepsStart` and `keepsEnd` say which of its own ends are still there, for arrowheads
 * and bindings.
 */
export function rebuild(
  target: EditorElement,
  points: readonly PolylineVertex[],
  id: ElementId,
  keepsStart: boolean,
  keepsEnd: boolean,
): EditorElement {
  if (target.type === 'line') {
    const style: LineStyle = {
      ...target.style,
      startArrow: keepsStart ? target.style.startArrow : 'none',
      endArrow: keepsEnd ? target.style.endArrow : 'none',
    }
    const line = createLineElement({ id, start: points[0], end: points[points.length - 1] })
    const { x, y, width, height, start, end } = line
    return {
      ...target,
      id, x, y, width, height, start, end, style,
      rotation: 0,
      startBinding: keepsStart ? target.startBinding : null,
      endBinding: keepsEnd ? target.endBinding : null,
    }
  }

  const { x, y, width, height, points: local } = createPolylineElement({ id, points })
  // Only shapes with an outline come here, and all but lines have a fill.
  const style = { ...(target as PolylineElement).style, fill: 'none' }
  const { id: _, type: __, ...rest } = target as EditorElement & { cornerRadius?: number }
  delete (rest as { cornerRadius?: number }).cornerRadius
  // A piece cut from a spline is no longer one.
  delete (rest as { spline?: unknown }).spline
  return { ...rest, id, type: 'polyline', x, y, width, height, points: local, closed: false, rotation: 0, style } as EditorElement
}
