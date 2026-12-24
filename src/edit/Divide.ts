import { getPolylineSegments, pointOnArc, type PolylineSegment, type PolylineVertex } from '../geometry/Arc'
import { isConstructionLine } from '../geometry/Construction'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { getElementPath } from './Path'
import { nearestAlong, rebuild, subPath } from './Trim'

/** A place on a path: the point, and the way the path runs there in degrees, clockwise on screen. */
export interface PathPlace {
  at: Vec2
  angle: number
}

/** The most places DIVIDE and MEASURE make at once. */
export const MOST_PLACES = 5000

export interface MeasuredPath {
  length: number
  closed: boolean
  /** The place this far along the path from its start. */
  place: (distance: number) => PathPlace
}

const lengthOf = ({ start, end, arc }: PolylineSegment) =>
  arc ? Math.abs(arc.sweep) * arc.radius : Math.hypot(end.x - start.x, end.y - start.y)

/**
 * The outline of an element as one path to walk along: lines, arcs, circles, polylines, splines and the other shapes of
 * straight and circular pieces. Null for what has no such outline, and for construction lines, which have no length.
 */
export function measuredPath(element: EditorElement): MeasuredPath | null {
  if (element.type === 'table' || isConstructionLine(element)) return null
  const path = getElementPath(element)
  if (!path) return null
  const pieces = getPolylineSegments(path.points, path.closed).filter((piece) => lengthOf(piece) > 0)
  const length = pieces.reduce((total, piece) => total + lengthOf(piece), 0)
  if (!(length > 0)) return null

  function place(distance: number): PathPlace {
    let left = Math.max(0, Math.min(length, distance))
    let index = 0
    while (index < pieces.length - 1 && left > lengthOf(pieces[index])) left -= lengthOf(pieces[index++])
    const { start, end, arc } = pieces[index]
    const share = Math.min(1, left / lengthOf(pieces[index]))
    if (arc) {
      const angle = arc.startAngle + arc.sweep * share + (Math.sign(arc.sweep) * Math.PI) / 2
      return { at: pointOnArc(arc, share), angle: degrees(Math.cos(angle), Math.sin(angle)) }
    }
    return {
      at: { x: start.x + (end.x - start.x) * share, y: start.y + (end.y - start.y) * share },
      angle: degrees(end.x - start.x, end.y - start.y),
    }
  }
  return { length, closed: path.closed, place }
}

const degrees = (x: number, y: number) => (((Math.atan2(y, x) * 180) / Math.PI) % 360 + 360) % 360

/**
 * DIVIDE: the places that cut the path into `count` equal parts. An open path's ends are not among them; a closed one
 * has `count` places, the first at its start. Null for fewer than two parts or too many.
 */
export function dividePlaces(path: MeasuredPath, count: number): PathPlace[] | null {
  if (!Number.isInteger(count) || count < 2 || count > MOST_PLACES) return null
  const first = path.closed ? 0 : 1
  return Array.from({ length: count - first }, (_, index) => path.place((path.length * (index + first)) / count))
}

/**
 * MEASURE: a place every `length` along the path, from its start or, with `fromEnd`, from its end; what is left over at
 * the far end is shorter. Null when the length is not above 0 or would make too many.
 */
export function measurePlaces(path: MeasuredPath, length: number, fromEnd = false): PathPlace[] | null {
  if (!(length > 0)) return null
  // A whole number of lengths that rounding has made a hair short still counts.
  let count = Math.floor(path.length / length + 1e-9)
  // Round a closed path the last would stand on the start again.
  if (path.closed && Math.abs(count * length - path.length) <= 1e-9 * path.length) count -= 1
  if (count > MOST_PLACES) return null
  return Array.from({ length: Math.max(0, count) }, (_, index) => {
    const distance = (index + 1) * length
    return path.place(fromEnd ? path.length - distance : distance)
  })
}

/** How far along the path the point nearest `pick` is, as a share of its length. */
export function shareAlong(element: EditorElement, pick: Vec2): number {
  const path = getElementPath(element)
  if (!path) return 0
  const pieces = getPolylineSegments(path.points, path.closed)
  const at = nearestAlong(pieces, pick)
  const total = pieces.reduce((sum, piece) => sum + lengthOf(piece), 0)
  const whole = Math.min(pieces.length - 1, Math.floor(at))
  const before = pieces.slice(0, whole).reduce((sum, piece) => sum + lengthOf(piece), 0)
  return total > 0 ? (before + lengthOf(pieces[whole]) * (at - whole)) / total : 0
}

export interface Lengthening {
  /** `delta` adds (or with a minus takes away) a length, `percent` and `total` give the new one. */
  type: 'delta' | 'percent' | 'total'
  value: number
}

/**
 * LENGTHEN: the line, arc or open polyline made longer or shorter at the end nearer `pick`. A straight end goes on
 * straight and an arc end along its circle. Null when the element has no such end or nothing would be left of it, when
 * an arc would pass a full turn, and for a spline that would have to grow.
 */
export function lengthenElement(element: EditorElement, pick: Vec2, change: Lengthening): EditorElement | null {
  const made = lengthen(element, pick, change)
  return typeof made === 'string' ? null : made
}

/** Why `lengthenElement` gives nothing for these, or null when it gives an element. */
export function lengthenProblem(element: EditorElement, pick: Vec2, change: Lengthening): PlacingProblem | null {
  const made = lengthen(element, pick, change)
  return typeof made === 'string' ? made : null
}

/**
 * Why DIVIDE, MEASURE or LENGTHEN could not do what was asked: the number given, too many or too few places, a length
 * that would leave nothing or go round past itself, a spline that would have to grow, or an object with no such path.
 */
export type PlacingProblem = 'value' | 'count' | 'length' | 'spline' | 'object'

function lengthen(element: EditorElement, pick: Vec2, change: Lengthening): EditorElement | PlacingProblem {
  if (element.type !== 'line' && element.type !== 'polyline') return 'object'
  const path = getElementPath(element)!
  if (path.closed || path.points.length < 2) return 'object'
  // A vertex on the next one makes a piece of no length, with no direction to go on in.
  const points = path.points.filter((point, index) => {
    const next = path.points[index + 1]
    return !next || next.x !== point.x || next.y !== point.y
  })
  let pieces = getPolylineSegments(points, false)
  const length = pieces.reduce((sum, piece) => sum + lengthOf(piece), 0)
  if (!(length > 0)) return 'object'
  const wanted =
    change.type === 'delta' ? length + change.value : change.type === 'percent' ? (length * change.value) / 100 : change.value
  if (!Number.isFinite(wanted) || Math.abs(wanted - length) <= 1e-9) return 'value'
  if (!(wanted > 1e-9)) return 'length'

  // Worked on as if the end to change were the last one.
  const atStart = shareAlong(element, pick) < 0.5
  const vertices = atStart ? reversed(points) : points.map((point) => ({ ...point }))
  pieces = getPolylineSegments(vertices, false)

  let made: PolylineVertex[]
  if (wanted < length) {
    let left = wanted
    let index = 0
    while (left > lengthOf(pieces[index]) + 1e-9) left -= lengthOf(pieces[index++])
    made = subPath(pieces, 0, index + Math.min(1, left / lengthOf(pieces[index])))
  } else {
    if (element.type === 'polyline' && element.spline) return 'spline'
    const last = pieces[pieces.length - 1]
    const more = wanted - length
    made = vertices.map((point) => ({ ...point }))
    if (last.arc) {
      const sweep = last.arc.sweep + (Math.sign(last.arc.sweep) * more) / last.arc.radius
      if (Math.abs(sweep) >= 2 * Math.PI - 1e-9) return 'length'
      const arc = { ...last.arc, sweep }
      made[made.length - 1] = pointOnArc(arc, 1)
      made[made.length - 2] = { ...made[made.length - 2], bulge: -Math.tan(sweep / 4) }
    } else {
      const reach = lengthOf(last)
      made[made.length - 1] = {
        x: last.end.x + ((last.end.x - last.start.x) / reach) * more,
        y: last.end.y + ((last.end.y - last.start.y) / reach) * more,
      }
    }
  }
  if (made.length < 2) return 'length'
  return rebuild(element, atStart ? reversed(made) : made, element.id, !atStart, atStart)
}

/** The same path walked the other way; a bulge moves to the vertex its arc now starts at. */
function reversed(vertices: readonly PolylineVertex[]): PolylineVertex[] {
  return vertices
    .map((_, index) => {
      const from = vertices.length - 1 - index
      const bulge = from > 0 ? vertices[from - 1].bulge : undefined
      const { x, y } = vertices[from]
      return { x, y, ...(bulge ? { bulge: -bulge } : null) }
    })
}
