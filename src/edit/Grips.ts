import { leaderPoints, mapLeader, promotedLine } from '../geometry/Leader'
import { getSpline, mapSpline, splineHandles, splinePoints, withHandles } from '../geometry/Spline'
import { boxFromPoints, normalizeBox, type Box2 } from '../geometry/Box2'
import { arcFromBulge, bulgeThrough, getPolylineBounds, pointOnArc, type PolylineVertex } from '../geometry/Arc'
import { getDimensionExtent, getDimensionGeometry } from '../geometry/Dimension'
import { toCanvasPoint } from '../geometry/Placement'
import { translateElement } from '../geometry/Transform'
import type { Vec2 } from '../geometry/Vec2'
import { getBlockById, getInsertionPoint, type BlockDefinition } from '../model/Block'
import type { DimensionElement, EditorElement, PolylineElement, RectangleElement, LeaderElement } from '../model/EditorElement'

/**
 * What a grip stands for: `vertex` a point of the shape, `edge` the middle of a side (dragging moves or bends the side),
 * `corner`, `side` and `quadrant` a size, `offset` where a dimension stands, `move` the whole element.
 */
export type GripKind = 'vertex' | 'edge' | 'corner' | 'side' | 'quadrant' | 'offset' | 'move'

export interface Grip {
  /** Names the grip on its element, such as `vertex-2`; stable while the element keeps its points. */
  id: string
  kind: GripKind
  /** Which vertex, edge, corner and so on; 0 where there is only one. */
  index: number
  /** In canvas coordinates. */
  point: Vec2
}

/** Elements with vertices that can be added, removed and, between them, bent. */
export type VertexElement = Extract<EditorElement, { type: 'polyline' | 'polygon' | 'wipeout' }>

export const hasVertices = (element: EditorElement): element is VertexElement =>
  element.type === 'polyline' || element.type === 'polygon' || element.type === 'wipeout'

/** A wipeout's outline is always closed. */
const isClosed = (element: VertexElement) => element.type === 'wipeout' || element.closed

const grip = (kind: GripKind, index: number, point: Vec2): Grip => ({ id: `${kind}-${index}`, kind, index, point })
const middle = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const edgeCount = (points: readonly Vec2[], closed: boolean) => (closed ? points.length : points.length - 1)

/** The middle of a polyline's or polygon's segment, on the arc if it is one, in local coordinates. */
function edgeMiddle(element: VertexElement, index: number): Vec2 {
  const start: PolylineVertex = element.points[index]
  const end = element.points[(index + 1) % element.points.length]
  const arc = element.type === 'polyline' ? arcFromBulge(start, end, start.bulge) : null
  return arc ? pointOnArc(arc, 0.5) : middle(start, end)
}

const corners = ({ width, height }: { width: number; height: number }): Vec2[] => [
  { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height },
]

/** Where the dimension line is taken hold of: its middle, or the middle of an angle's arc. */
function dimensionHold(element: DimensionElement): Vec2 | null {
  const { line, arc } = getDimensionGeometry(element)
  return arc ? pointOnArc(arc, 0.5) : line ? middle(line[0], line[1]) : null
}

/** The points of an element that can be taken hold of. Groups have none; their members have their own. */
export function getGrips(element: EditorElement, blocks?: readonly BlockDefinition[]): Grip[] {
  const place = toCanvasPoint(element)
  const at = (kind: GripKind, index: number, local: Vec2) => grip(kind, index, place(local))
  const center = { x: element.width / 2, y: element.height / 2 }

  switch (element.type) {
    // Moved whole; shaping it comes with its tool.
    case 'image':
      return [at('move', 0, center)]
    case 'line':
      return [at('vertex', 0, element.start), at('vertex', 1, element.end), at('move', 0, middle(element.start, element.end))]
    case 'polyline':
    case 'polygon':
    case 'wipeout': {
      // A spline is held by the points that define it, not by those that draw it.
      const spline = element.type === 'polyline' ? getSpline(element) : null
      if (spline) return splineHandles(spline).points.map((point, index) => at('vertex', index, point))
      return [
        ...element.points.map((point, index) => at('vertex', index, point)),
        ...Array.from({ length: Math.max(0, edgeCount(element.points, isClosed(element))) }, (_, index) =>
          at('edge', index, edgeMiddle(element, index)),
        ),
      ]
    }
    case 'rectangle': {
      const all = corners(element)
      return [
        ...all.map((point, index) => at('corner', index, point)),
        // Top, right, bottom, left.
        ...all.map((point, index) => at('side', index, middle(point, all[(index + 1) % 4]))),
        at('move', 0, center),
      ]
    }
    case 'ellipse':
      return [
        at('move', 0, center),
        // Right, bottom, left, top.
        at('quadrant', 0, { x: element.width, y: center.y }),
        at('quadrant', 1, { x: center.x, y: element.height }),
        at('quadrant', 2, { x: 0, y: center.y }),
        at('quadrant', 3, { x: center.x, y: 0 }),
      ]
    case 'insert': {
      const block = getBlockById(blocks, element.blockId)
      return [grip('move', 0, block ? getInsertionPoint(element, block) : place(center))]
    }
    case 'text':
      // Where the text starts, on its baseline.
      return [at('move', 0, { x: 0, y: element.style.fontSize })]
    case 'freehand':
      return [at('move', 0, center)]
    case 'dimension': {
      if (element.kind === 'radius' || element.kind === 'diameter') return [at('move', 0, element.from), at('vertex', 1, element.to)]
      // An ordinate has no line to stand off: its end is a point like the others.
      const hold = element.kind === 'ordinate' ? null : dimensionHold(element)
      return [
        at('vertex', 0, element.from),
        at('vertex', 1, element.to),
        ...((element.kind === 'angular' || element.kind === 'ordinate') && element.vertex ? [at('vertex', 2, element.vertex)] : []),
        ...(hold ? [at('offset', 0, hold)] : []),
      ]
    }
    case 'leader':
      // The first line's points, then those of each further line, in turn.
      return leaderPoints(element).map((point, index) => at('vertex', index, point))
    case 'point':
      return [at('move', 0, center)]
    case 'xline':
    case 'ray':
      // The base moves the whole line, the other point turns it.
      return [at('move', 0, element.points[0]), at('vertex', 1, element.points[1])]
    case 'table':
      return [at('move', 0, { x: 0, y: 0 })]
    case 'group':
      return []
  }
}

/** The canvas point in the element's own coordinates. */
function toLocalPoint(element: EditorElement, point: Vec2): Vec2 {
  const radians = (-element.rotation * Math.PI) / 180
  const origin = toCanvasPoint(element)({ x: element.width / 2, y: element.height / 2 })
  const x = point.x - origin.x
  const y = point.y - origin.y
  return {
    x: element.width / 2 + x * Math.cos(radians) - y * Math.sin(radians),
    y: element.height / 2 + x * Math.sin(radians) + y * Math.cos(radians),
  }
}

/**
 * The element with a new box, given in its old local coordinates: what was at a local point stays there on the canvas,
 * turned as before.
 */
function rebox<T extends EditorElement>(element: T, box: Box2): T {
  const center = toCanvasPoint(element)({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
  return { ...element, x: center.x - box.width / 2, y: center.y - box.height / 2, width: box.width, height: box.height }
}

const shifted = <T extends Vec2>(point: T, box: Box2): T => ({ ...point, x: point.x - box.x, y: point.y - box.y })

function withPoints<T extends VertexElement>(element: T, points: readonly PolylineVertex[]): T {
  const box = element.type === 'polyline' ? getPolylineBounds(points, element.closed) : boxFromPoints(points)
  return { ...rebox(element, box), points: points.map((point) => shifted(point, box)) }
}

/** The spline with these defining points, in its old local coordinates; itself where they make no curve. */
function withSpline(element: PolylineElement, points: readonly Vec2[]): PolylineElement {
  const spline = element.spline!
  const changed = withHandles(spline, points)
  const drawn = splinePoints(changed, element.closed)
  if (!drawn) return element
  const box = boxFromPoints(drawn)
  return {
    ...rebox(element, box),
    points: drawn.map((point) => shifted(point, box)),
    spline: mapSpline(changed, (point) => shifted(point, box)),
  }
}

function dragDimension(element: DimensionElement, held: Grip, to: Vec2): DimensionElement {
  const local = toLocalPoint(element, to)
  let { from, to: end, vertex, offset } = element
  if (held.kind === 'vertex') {
    if (held.index === 0) from = local
    else if (held.index === 1) end = local
    else vertex = local
  } else if (element.kind === 'angular') {
    const corner = element.vertex ?? from
    offset = Math.hypot(local.x - corner.x, local.y - corner.y)
  } else if (element.kind === 'linear') {
    offset = element.axis === 'vertical' ? local.x - from.x : from.y - local.y
  } else {
    const length = Math.hypot(end.x - from.x, end.y - from.y)
    if (length > 0) offset = ((local.x - from.x) * (end.y - from.y) - (local.y - from.y) * (end.x - from.x)) / length
  }
  const shape = { kind: element.kind, axis: element.axis, from, to: end, vertex, offset }
  return shaped(element, shape)
}

/** The dimension with these points and offset, in its old local coordinates, and the box that goes with them. */
function shaped(element: DimensionElement, shape: Parameters<typeof getDimensionExtent>[0]): DimensionElement {
  const { from, to, vertex, offset } = shape
  // Points on top of each other measure nothing.
  if (Math.hypot(to.x - from.x, to.y - from.y) === 0) return element
  const box = boxFromPoints(getDimensionExtent(shape))
  return {
    ...rebox(element, box),
    from: shifted(from, box),
    to: shifted(to, box),
    ...(vertex ? { vertex: shifted(vertex, box) } : null),
    offset,
  }
}

/** The dimension measuring other points of the canvas; its line keeps its offset, its turn stays. */
export function reshapeDimension(element: DimensionElement, points: { from: Vec2; to: Vec2; vertex?: Vec2 }): DimensionElement {
  const { kind, axis, offset } = element
  return shaped(element, {
    kind,
    axis,
    offset,
    from: toLocalPoint(element, points.from),
    to: toLocalPoint(element, points.to),
    vertex: points.vertex ? toLocalPoint(element, points.vertex) : element.vertex,
  })
}

function resizeRectangle(element: RectangleElement, held: Grip, to: Vec2): RectangleElement {
  const local = toLocalPoint(element, to)
  let [left, top, right, bottom] = [0, 0, element.width, element.height]
  // Corners run clockwise from the top left, sides from the top.
  if (held.kind === 'corner') {
    if (held.index === 0 || held.index === 3) left = local.x
    else right = local.x
    if (held.index < 2) top = local.y
    else bottom = local.y
  } else if (held.index === 0) top = local.y
  else if (held.index === 1) right = local.x
  else if (held.index === 2) bottom = local.y
  else left = local.x

  const box = normalizeBox({ x: left, y: top, width: right - left, height: bottom - top })
  if (!(box.width > 0 && box.height > 0)) return element
  return { ...rebox(element, box), cornerRadius: Math.min(element.cornerRadius, box.width / 2, box.height / 2) }
}

/**
 * The element after a grip is dragged to a canvas point; the element itself when that would leave nothing. A line's end
 * that is moved is let go of the shape it was bound to.
 */
export function dragGrip(element: EditorElement, gripId: string, to: Vec2, blocks?: readonly BlockDefinition[]): EditorElement {
  const held = getGrips(element, blocks).find((entry) => entry.id === gripId)
  if (!held || (held.point.x === to.x && held.point.y === to.y)) return element
  const moved = () => translateElement(element, { x: to.x - held.point.x, y: to.y - held.point.y })

  switch (element.type) {
    case 'image':
      return moved()
    case 'line': {
      if (held.kind === 'move') return { ...moved(), startBinding: null, endBinding: null } as EditorElement
      const points = [element.start, element.end]
      points[held.index] = toLocalPoint(element, to)
      const box = boxFromPoints(points)
      if (box.width === 0 && box.height === 0) return element
      return {
        ...rebox(element, box),
        start: shifted(points[0], box),
        end: shifted(points[1], box),
        ...(held.index === 0 ? { startBinding: null } : { endBinding: null }),
      }
    }
    case 'polyline':
    case 'polygon':
    case 'wipeout': {
      const spline = element.type === 'polyline' ? getSpline(element) : null
      if (element.type === 'polyline' && spline) {
        const { points } = splineHandles(spline)
        const local = toLocalPoint(element, to)
        return withSpline(element, points.map((point, index) => (index === held.index ? { x: local.x, y: local.y } : point)))
      }
      const points: PolylineVertex[] = element.points.map((point) => ({ ...point }))
      const local = toLocalPoint(element, to)
      if (held.kind === 'vertex') {
        points[held.index] = { ...points[held.index], x: local.x, y: local.y }
      } else {
        const next = (held.index + 1) % points.length
        const start = points[held.index]
        if (element.type === 'polyline' && arcFromBulge(start, points[next], start.bulge)) {
          // An arc is bent to pass through the pointer.
          const bulge = bulgeThrough(start, local, points[next])
          if (bulge === 0) delete start.bulge
          else start.bulge = bulge
        } else {
          const was = edgeMiddle(element, held.index)
          for (const index of [held.index, next]) {
            points[index] = { ...points[index], x: points[index].x + local.x - was.x, y: points[index].y + local.y - was.y }
          }
        }
      }
      return withPoints(element, points)
    }
    case 'rectangle':
      return held.kind === 'move' ? moved() : resizeRectangle(element, held, to)
    case 'ellipse': {
      if (held.kind === 'move') return moved()
      const local = toLocalPoint(element, to)
      const center = { x: element.width / 2, y: element.height / 2 }
      const circle = Math.abs(element.width - element.height) <= 1e-9 * Math.max(element.width, element.height)
      const reach = Math.hypot(local.x - center.x, local.y - center.y)
      const along = held.index % 2 === 0 ? Math.abs(local.x - center.x) : Math.abs(local.y - center.y)
      // A circle stays one; an ellipse changes the radius that was taken hold of.
      const rx = circle ? reach : held.index % 2 === 0 ? along : center.x
      const ry = circle ? reach : held.index % 2 === 0 ? center.y : along
      if (!(rx > 0 && ry > 0)) return element
      return rebox(element, { x: center.x - rx, y: center.y - ry, width: rx * 2, height: ry * 2 })
    }
    case 'point':
    case 'table':
      return moved()
    case 'xline':
    case 'ray': {
      if (held.kind === 'move') return moved()
      const points = element.points.map((point) => ({ ...point }))
      points[held.index] = toLocalPoint(element, to)
      const box = boxFromPoints(points)
      if (box.width === 0 && box.height === 0) return element
      return { ...rebox(element, box), points: points.map((point) => shifted(point, box)) }
    }
    case 'leader': {
      const local = toLocalPoint(element, to)
      let index = 0
      const dragged = mapLeader(element, (point) => (index++ === held.index ? { x: local.x, y: local.y } : point))
      const box = boxFromPoints(dragged.points)
      if (box.width === 0 && box.height === 0) return element
      return mapLeader(rebox(dragged, box), (point) => shifted(point, box))
    }
    case 'dimension':
      return (element.kind === 'radius' || element.kind === 'diameter') && held.kind === 'move' ? moved() : dragDimension(element, held, to)
    case 'insert':
    case 'text':
    case 'freehand':
    case 'group':
      return moved()
  }
}

/** A further line for a leader, from a tip on the canvas to where the first line ends; itself when that is there. */
export function addLeaderLine(element: LeaderElement, tip: Vec2): LeaderElement {
  const local = toLocalPoint(element, tip)
  const joint = element.points[element.points.length - 1]
  if (local.x === joint.x && local.y === joint.y) return element
  return { ...element, branches: [...(element.branches ?? []), [{ x: local.x, y: local.y }]] }
}

/**
 * A leader without one of its lines, 0 being the first. When the first goes, another takes its place, down to where the
 * first ended, and the note stays where it was. The only line stays.
 */
export function removeLeaderLine(element: LeaderElement, index: number): LeaderElement {
  const { branches = [], ...rest } = element
  if (branches.length === 0 || !(index >= 0 && index <= branches.length)) return element
  const promoted = index === 0 ? promotedLine(element) : null
  const gone = promoted ? promoted.from : index - 1
  const left = branches.filter((_, at) => at !== gone)
  const points = promoted ? promoted.points : element.points
  const next: LeaderElement = { ...rest, points, ...(left.length ? { branches: left } : null) }
  if (index !== 0) return next
  const box = boxFromPoints(points)
  if (box.width === 0 && box.height === 0) return element
  return mapLeader(rebox(next, box), (point) => shifted(point, box))
}

/** A vertex added in the middle of a segment; an arc becomes the two halves of itself. */
export function addVertex(element: VertexElement, segment: number): VertexElement {
  if (element.type === 'polyline' && getSpline(element)) return element
  if (!(segment >= 0 && segment < edgeCount(element.points, isClosed(element)))) return element
  const points: PolylineVertex[] = element.points.map((point) => ({ ...point }))
  const start = points[segment]
  const added: PolylineVertex = { ...edgeMiddle(element, segment) }
  if (start.bulge) {
    const half = Math.tan(Math.atan(start.bulge) / 2)
    start.bulge = half
    added.bulge = half
  }
  points.splice(segment + 1, 0, added)
  return withPoints(element, points)
}

/** A vertex taken out, the segments beside it made one straight one. Refused when too few would be left. */
export function removeVertex(element: VertexElement, index: number): VertexElement {
  const spline = element.type === 'polyline' ? getSpline(element) : null
  if (element.type === 'polyline' && spline) {
    // Only a fit point can go: taking out a control point would leave the knots wrong.
    const fit = spline.control ? [] : spline.fit!
    if (!(index >= 0 && index < fit.length) || fit.length <= (element.closed ? 3 : 2)) return element
    return withSpline(element, fit.filter((_, at) => at !== index))
  }
  const count = element.points.length
  if (!(index >= 0 && index < count) || count <= (isClosed(element) ? 3 : 2)) return element
  const points: PolylineVertex[] = element.points.map((point) => ({ ...point }))
  if (isClosed(element) || index > 0) delete points[(index - 1 + count) % count].bulge
  points.splice(index, 1)
  if (!isClosed(element)) delete points[points.length - 1].bulge
  return withPoints(element, points)
}

/**
 * Bends a segment into an arc (`bulge`, as in DXF) or, with 0, straightens it. A polygon that gets an arc becomes a
 * polyline.
 */
export function setSegmentBulge(element: VertexElement, segment: number, bulge: number): VertexElement {
  // A wipeout's edges are straight.
  if (element.type === 'wipeout' || (element.type === 'polyline' && getSpline(element))) return element
  if (!(segment >= 0 && segment < edgeCount(element.points, element.closed)) || !Number.isFinite(bulge)) return element
  const points: PolylineVertex[] = element.points.map((point) => ({ ...point }))
  if (bulge === 0) delete points[segment].bulge
  else points[segment].bulge = bulge
  if (element.type === 'polygon' && bulge === 0) return element
  return withPoints({ ...element, type: 'polyline' } as PolylineElement, points)
}
