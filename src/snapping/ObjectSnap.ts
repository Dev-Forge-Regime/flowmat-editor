import { getLeaderGeometry } from '../geometry/Leader'
import { drawnPoints, getSpline } from '../geometry/Spline'
import { constructionSegment } from '../geometry/Construction'
import {
  arcContainsAngle,
  arcFromBulge,
  distanceToArc,
  intersectArcs,
  intersectSegmentArc,
  pointOnArc,
  type Arc,
  type PolylineVertex,
} from '../geometry/Arc'
import { boxesMeet, getSnapExtent } from '../geometry/Extent'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

/** In order of preference when two candidates are equally near. */
export const OBJECT_SNAP_KINDS = ['endpoint', 'intersection', 'midpoint', 'center', 'quadrant', 'perpendicular'] as const

export type ObjectSnapKind = (typeof OBJECT_SNAP_KINDS)[number]

export interface ObjectSnap {
  kind: ObjectSnapKind
  point: Vec2
  /** The element the point belongs to; both elements for an intersection. */
  elementIds: readonly ElementId[]
}

export interface ObjectSnapOptions {
  /** How near the cursor a point has to be, in canvas units. */
  radius: number
  kinds?: readonly ObjectSnapKind[]
  /** The previous point of what is being drawn. Without it there is no perpendicular snap. */
  from?: Vec2
  excludeIds?: readonly ElementId[]
  /** Passes over this many of the candidates, nearest first, going round: how one steps through those that lie together. */
  skip?: number
}

/** One piece of an outline, straight or an arc, on the canvas. */
interface Segment {
  a: Vec2
  b: Vec2
  arc: Arc | null
  id: ElementId
  /** From the cursor. */
  distance: number
}

interface Ellipse {
  center: Vec2
  rx: number
  ry: number
  cos: number
  sin: number
  id: ElementId
}

/** As many snap points as are listed, nearest first: more than anyone steps through. */
export const MOST_SNAPS = 20
/** Of the pieces of outlines passing within reach, the nearest of which crossings are looked for. */
const MOST_CROSSING = 100

/** The snap point nearest the cursor within the radius. Hidden elements are not snapped to. */
export function findObjectSnap(
  elements: readonly EditorElement[],
  cursor: Vec2,
  options: ObjectSnapOptions,
): ObjectSnap | null {
  const found = findObjectSnaps(elements, cursor, options)
  return found.length > 0 ? found[(options.skip ?? 0) % found.length] : null
}

/** The snap points within the radius, at most `MOST_SNAPS`, nearest first; of those equally near, in the order of `OBJECT_SNAP_KINDS`. */
export function findObjectSnaps(
  elements: readonly EditorElement[],
  cursor: Vec2,
  options: ObjectSnapOptions,
): ObjectSnap[] {
  const wanted = new Set(options.kinds ?? OBJECT_SNAP_KINDS)
  const excluded = new Set(options.excludeIds)
  const { radius, from } = options
  const tie = radius * 1e-6
  // One of a kind at one place is enough, whoever it belongs to.
  const found = new Map<string, ObjectSnap & { distance: number; rank: number }>()

  const offer = (kind: ObjectSnapKind, point: Vec2, ...elementIds: ElementId[]) => {
    if (!wanted.has(kind)) return
    const distance = Math.hypot(point.x - cursor.x, point.y - cursor.y)
    // Written so that a NaN distance is refused.
    if (!(distance <= radius)) return
    const key = `${kind} ${Math.round(point.x / tie)} ${Math.round(point.y / tie)}`
    if (!found.has(key)) found.set(key, { kind, point, elementIds, distance, rank: OBJECT_SNAP_KINDS.indexOf(kind) })
  }

  // Only what passes near the cursor can cross there, which keeps the pairs few in a large drawing.
  const nearSegments: Segment[] = []
  const ellipses: Ellipse[] = []

  const at = { x: cursor.x, y: cursor.y, width: 0, height: 0 }
  for (const element of elements) {
    if (element.hidden || excluded.has(element.id)) continue
    // Every snap point of an element lies in its extent, so a far one has none within reach.
    if (!boxesMeet(getSnapExtent(element), at, radius)) continue
    const place = toCanvasPoint(element)

    if (element.type === 'ellipse') {
      const radians = (element.rotation * Math.PI) / 180
      const ellipse = {
        center: place({ x: element.width / 2, y: element.height / 2 }),
        rx: element.width / 2,
        ry: element.height / 2,
        cos: Math.cos(radians),
        sin: Math.sin(radians),
        id: element.id,
      }
      offer('center', ellipse.center, element.id)
      for (const local of [
        { x: element.width, y: ellipse.ry },
        { x: ellipse.rx, y: element.height },
        { x: 0, y: ellipse.ry },
        { x: ellipse.rx, y: 0 },
      ]) {
        offer('quadrant', place(local), element.id)
      }
      if (ellipse.rx > 0 && ellipse.ry > 0) {
        ellipses.push(ellipse)
        if (from && wanted.has('perpendicular')) {
          for (const foot of ellipseFeet(ellipse, from)) offer('perpendicular', foot, element.id)
        }
      }
      continue
    }

    const first = getOutline(element)
    if (!first) continue
    // A leader has a line for each of its tips.
    const further = element.type === 'leader' ? getLeaderGeometry(element).branches.map(({ path: points }) => ({ points: points as readonly PolylineVertex[], closed: false, corners: true, center: undefined })) : []
    for (const outline of [first, ...further]) {
      const points = outline.points.map(place)
      const count = outline.closed ? points.length : points.length - 1

      if (outline.center) offer('center', place(outline.center), element.id)
      const ends = outline.corners ? points : [points[0], points[points.length - 1]]
      for (const end of ends) if (end) offer('endpoint', end, element.id)

      for (let index = 0; index < count; index += 1) {
        const a = points[index]
        const b = points[(index + 1) % points.length]
        // Placing only moves and turns, which leaves a bulge as it is.
        const arc = arcFromBulge(a, b, outline.points[index].bulge)
        if (arc) offer('center', arc.center, element.id)
        if (outline.corners) offer('midpoint', arc ? pointOnArc(arc, 0.5) : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, element.id)
        if (from) {
          for (const foot of arc ? arcFeet(arc, from) : [perpendicularFoot(a, b, from)]) {
            if (foot) offer('perpendicular', foot, element.id)
          }
        }
        const distance = arc ? distanceToArc(cursor, arc) : distanceToSegment(cursor, a, b)
        if (distance <= radius) nearSegments.push({ a, b, arc, id: element.id, distance })
      }

    }
  }

  if (wanted.has('intersection')) {
    // Both pieces of a crossing pass no further from the cursor than it does, so the nearest ones hold the nearest ones.
    const crossing = nearSegments.length > MOST_CROSSING ? nearSegments.sort((a, b) => a.distance - b.distance).slice(0, MOST_CROSSING) : nearSegments
    crossing.forEach((first, position) => {
      for (const second of crossing.slice(position + 1)) {
        for (const point of intersect(first, second)) {
          // Where two pieces of one element merely join is not an intersection.
          if (first.id === second.id && isSharedEnd(first, second, point)) continue
          offer('intersection', point, ...new Set([first.id, second.id]))
        }
      }
      if (first.arc) return
      for (const ellipse of ellipses) {
        for (const point of intersectSegmentEllipse(first, ellipse)) offer('intersection', point, first.id, ellipse.id)
      }
    })
  }

  return [...found.values()]
    .sort((a, b) => (Math.abs(a.distance - b.distance) <= tie ? a.rank - b.rank : a.distance - b.distance))
    .slice(0, MOST_SNAPS)
    .map(({ kind, point, elementIds }) => ({ kind, point, elementIds }))
}

/**
 * The straight edges of an element, in local coordinates. `corners` says every vertex and edge middle is a snap point;
 * a freehand stroke only offers its two ends.
 */
function getOutline(element: EditorElement): { points: readonly PolylineVertex[]; closed: boolean; corners: boolean; center?: Vec2 } | null {
  switch (element.type) {
    case 'table':
    case 'rectangle': {
      const { width, height } = element
      return {
        points: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
        closed: true,
        corners: true,
        center: { x: width / 2, y: height / 2 },
      }
    }
    case 'polygon': {
      const xs = element.points.map((point) => point.x)
      const ys = element.points.map((point) => point.y)
      return {
        points: element.points,
        closed: element.closed,
        corners: true,
        center: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
      }
    }
    case 'polyline':
      // The points that only draw a spline are not its corners.
      return { points: drawnPoints(element), closed: element.closed, corners: !getSpline(element) }
    case 'line':
      return { points: [element.start, element.end], closed: false, corners: true }
    case 'leader':
      return { points: element.points, closed: false, corners: true }
    case 'freehand':
      return { points: element.points, closed: false, corners: false }
    // A ray's start is its end point, and an xline's base the middle of what is followed.
    case 'xline':
    case 'ray':
      return { points: constructionSegment(element), closed: false, corners: true }
    case 'point':
      return { points: [{ x: 0, y: 0 }], closed: false, corners: true }
    default:
      return null
  }
}

function intersect(first: Segment, second: Segment): Vec2[] {
  if (first.arc && second.arc) return intersectArcs(first.arc, second.arc)
  if (first.arc) return intersectSegmentArc(second.a, second.b, first.arc)
  if (second.arc) return intersectSegmentArc(first.a, first.b, second.arc)
  const point = intersectSegments(first.a, first.b, second.a, second.b)
  return point ? [point] : []
}

function isSharedEnd(first: Segment, second: Segment, point: Vec2): boolean {
  const slack = 1e-7 * Math.hypot(first.b.x - first.a.x, first.b.y - first.a.y)
  const at = (end: Vec2) => Math.hypot(end.x - point.x, end.y - point.y) <= slack
  return [first.a, first.b].some(at) && [second.a, second.b].some(at)
}

function arcFeet(arc: Arc, from: Vec2): Vec2[] {
  const angle = Math.atan2(from.y - arc.center.y, from.x - arc.center.x)
  return [angle, angle + Math.PI]
    .filter((direction) => arcContainsAngle(arc, direction))
    .map((direction) => ({
      x: arc.center.x + arc.radius * Math.cos(direction),
      y: arc.center.y + arc.radius * Math.sin(direction),
    }))
}

/** How far outside a segment's ends, as a share of its length, still counts as on it. */
const ON_SEGMENT = 1e-9

/** Where two segments cross or touch. Parallel, overlapping and zero-length segments give null. */
export function intersectSegments(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  // Differences first, so that large coordinates do not cost precision.
  const r = { x: b.x - a.x, y: b.y - a.y }
  const s = { x: d.x - c.x, y: d.y - c.y }
  const cross = r.x * s.y - r.y * s.x
  if (!(Math.abs(cross) > 1e-12 * Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y))) return null
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / cross
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / cross
  if (t < -ON_SEGMENT || t > 1 + ON_SEGMENT || u < -ON_SEGMENT || u > 1 + ON_SEGMENT) return null
  return { x: a.x + t * r.x, y: a.y + t * r.y }
}

function intersectSegmentEllipse({ a, b }: Segment, ellipse: Ellipse): Vec2[] {
  // In the ellipse's own frame, scaled so that it is the unit circle. The position along the segment is unchanged.
  const toUnit = (x: number, y: number) => ({
    x: (x * ellipse.cos + y * ellipse.sin) / ellipse.rx,
    y: (y * ellipse.cos - x * ellipse.sin) / ellipse.ry,
  })
  const p = toUnit(a.x - ellipse.center.x, a.y - ellipse.center.y)
  const d = toUnit(b.x - a.x, b.y - a.y)
  const qa = d.x * d.x + d.y * d.y
  if (!(qa > 0)) return []
  const nearest = -(p.x * d.x + p.y * d.y) / qa
  // Squared distance of the line from the centre; 1 is a tangent.
  const off = (p.x + nearest * d.x) ** 2 + (p.y + nearest * d.y) ** 2
  if (off > 1 + 1e-9) return []
  const half = Math.sqrt(Math.max(0, 1 - off) / qa)
  return (half === 0 ? [nearest] : [nearest - half, nearest + half])
    .filter((t) => t >= -ON_SEGMENT && t <= 1 + ON_SEGMENT)
    .map((t) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }))
}

function perpendicularFoot(a: Vec2, b: Vec2, from: Vec2): Vec2 | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (!(lengthSquared > 0)) return null
  const t = ((from.x - a.x) * dx + (from.y - a.y) * dy) / lengthSquared
  if (t < -ON_SEGMENT || t > 1 + ON_SEGMENT) return null
  return { x: a.x + t * dx, y: a.y + t * dy }
}

const ELLIPSE_SAMPLES = 72

/** The points of an ellipse where the line to `from` meets it at a right angle. */
function ellipseFeet(ellipse: Ellipse, from: Vec2): Vec2[] {
  const { rx, ry, cos, sin, center } = ellipse
  const dx = from.x - center.x
  const dy = from.y - center.y
  const x = dx * cos + dy * sin
  const y = dy * cos - dx * sin
  // Zero where the tangent is at a right angle to the line from the point.
  const along = (t: number) => (rx * Math.cos(t) - x) * -rx * Math.sin(t) + (ry * Math.sin(t) - y) * ry * Math.cos(t)
  const feet: Vec2[] = []
  for (let index = 0; index < ELLIPSE_SAMPLES; index += 1) {
    // Offset by half a step, so that the axis points are not sample points.
    let low = ((index + 0.5) / ELLIPSE_SAMPLES) * 2 * Math.PI
    let high = ((index + 1.5) / ELLIPSE_SAMPLES) * 2 * Math.PI
    if (along(low) > 0 === along(high) > 0) continue
    for (let step = 0; step < 50; step += 1) {
      const middle = (low + high) / 2
      if (along(low) > 0 === along(middle) > 0) low = middle
      else high = middle
    }
    const localX = rx * Math.cos(low)
    const localY = ry * Math.sin(low)
    feet.push({ x: center.x + localX * cos - localY * sin, y: center.y + localX * sin + localY * cos })
  }
  return feet
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared)) : 0
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy)
}
