import { createEllipseElement } from '../elements/EllipseElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { bulgeThrough, type PolylineVertex } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import { parseLength, parsePointInput } from '../input/PointInput'
import type { LengthUnit } from '../model/EditorDocument'
import type { ByLayer, EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

/**
 * ELLIPSE. The points are the two ends of an axis, or with `byCenter` the centre and one end; then a point as far from
 * the centre as the other half-axis is long; and with `arc` two more that say where the arc starts and ends,
 * counterclockwise. Angles are measured from the first end given.
 */
export interface EllipseWay {
  byCenter: boolean
  arc: boolean
}

export type EllipseStep =
  | 'ellipse-first'
  | 'ellipse-center'
  | 'ellipse-other-end'
  | 'ellipse-axis-end'
  | 'ellipse-distance'
  | 'ellipse-start-angle'
  | 'ellipse-end-angle'

export interface EllipsePlace {
  id: ElementId
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
}

export function ellipseStep(points: readonly Vec2[], way: EllipseWay): EllipseStep {
  if (points.length === 0) return way.byCenter ? 'ellipse-center' : 'ellipse-first'
  if (points.length === 1) return way.byCenter ? 'ellipse-axis-end' : 'ellipse-other-end'
  if (points.length === 2) return 'ellipse-distance'
  return points.length === 3 ? 'ellipse-start-angle' : 'ellipse-end-angle'
}

/** The centre, the direction of the first axis and its half length. */
function axisOf(points: readonly Vec2[], way: EllipseWay) {
  const [first, second] = points
  const center = way.byCenter ? first : { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
  const end = way.byCenter ? second : first
  const half = Math.hypot(end.x - center.x, end.y - center.y)
  const along = half > 0 ? { x: (end.x - center.x) / half, y: (end.y - center.y) / half } : { x: 1, y: 0 }
  // A quarter turn on from it, counterclockwise on screen.
  return { center, half, along, across: { x: along.y, y: -along.x } }
}

/** What relative input, a typed distance and ORTHO are measured from. */
export function ellipseBase(points: readonly Vec2[], way: EllipseWay): Vec2 | undefined {
  return points.length < 2 ? points[0] : axisOf(points, way).center
}

/** The parameter of the ellipse's point seen from the centre in the direction of `point`. */
function parameterTo(point: Vec2, points: readonly Vec2[], way: EllipseWay, other: number): number {
  const { center, half, along, across } = axisOf(points, way)
  const dx = point.x - center.x
  const dy = point.y - center.y
  return Math.atan2(half * (dx * across.x + dy * across.y), other * (dx * along.x + dy * along.y))
}

const otherHalf = (points: readonly Vec2[], way: EllipseWay) => {
  const { center } = axisOf(points, way)
  return Math.hypot(points[2].x - center.x, points[2].y - center.y)
}

/** The element these points make, or null where they make none yet. */
export function ellipseThrough(points: readonly Vec2[], way: EllipseWay, place: EllipsePlace): EditorElement | null {
  if (points.length < 3 || points.length === 4) return null
  const { center, half, along, across } = axisOf(points, way)
  const other = otherHalf(points, way)
  if (!(half > 0 && other > 0)) return null
  const turn = 2 * Math.PI
  let from = 0
  let sweep = turn
  if (points.length > 4) {
    from = parameterTo(points[3], points, way, other)
    sweep = (((parameterTo(points[4], points, way, other) - from) % turn) + turn) % turn
  }
  // Ending where it starts, an arc is the whole ellipse.
  if (sweep < 1e-9 || sweep > turn - 1e-9) {
    // Turned half way round it is the same ellipse: it is kept between a quarter turn each way.
    let rotation = (Math.atan2(along.y, along.x) * 180) / Math.PI
    if (rotation > 90) rotation -= 180
    if (rotation <= -90) rotation += 180
    return createEllipseElement({
      ...place, x: center.x - half, y: center.y - other, width: half * 2, height: other * 2, rotation: rotation + 0, style: { fill: 'none' },
    })
  }
  // An elliptical arc is kept as circular arcs end to end, a sixteenth of a turn or less each.
  const at = (t: number) => ({
    x: center.x + half * Math.cos(t) * along.x + other * Math.sin(t) * across.x,
    y: center.y + half * Math.cos(t) * along.y + other * Math.sin(t) * across.y,
  })
  const pieces = Math.ceil(sweep / (Math.PI / 8) - 1e-9)
  const step = sweep / pieces
  const vertices: PolylineVertex[] = Array.from({ length: pieces + 1 }, (_, index) => {
    const t = from + index * step
    return index === pieces ? at(t) : { ...at(t), bulge: bulgeThrough(at(t), at(t + step / 2), at(t + step)) }
  })
  return createPolylineElement({ ...place, points: vertices, style: { fill: 'none' } })
}

/** What typed input means at this step, as a point. Null when it is not understood. */
export function ellipsePoint(input: string, points: readonly Vec2[], way: EllipseWay, cursor?: Vec2, units?: LengthUnit): Vec2 | null {
  if (points.length === 2) {
    // A length is the other half-axis.
    const length = parseLength(input, units)
    if (length !== null) {
      const { center, across } = axisOf(points, way)
      return length > 0 ? { x: center.x + across.x * length, y: center.y + across.y * length } : null
    }
  }
  if (points.length >= 3 && input.trim() !== '' && Number.isFinite(Number(input))) {
    const { center, along, across } = axisOf(points, way)
    const radians = (Number(input) * Math.PI) / 180
    return {
      x: center.x + Math.cos(radians) * along.x + Math.sin(radians) * across.x,
      y: center.y + Math.cos(radians) * along.y + Math.sin(radians) * across.y,
    }
  }
  return parsePointInput(input, { from: ellipseBase(points, way), cursor, units })
}
