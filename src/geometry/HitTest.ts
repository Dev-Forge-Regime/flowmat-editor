import { branchPaths } from './Leader'
import { drawnPoints } from './Spline'
import { constructionSegment } from './Construction'
import { getElementBounds } from './Bounds'
import { getElementPath } from '../edit/Path'
import { distanceToArc, getPolylineSegments, pointOnArc } from './Arc'
import { containsPointInBox } from './Box2'
import { boxesMeet, getPaintExtent } from './Extent'
import { getLeaderGeometry } from './Leader'
import { getDimensionGeometry } from './Dimension'
import type { Vec2 } from './Vec2'
import type { EditorElement, LineElement, RectangleElement, ShapeStyle } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

export interface HitTestOptions {
  tolerance?: number
}

const DEFAULT_TOLERANCE = 6

export function hitTestElement(element: EditorElement, point: Vec2, options: HitTestOptions = {}): boolean {
  if (element.hidden) return false

  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE
  const localPoint = toLocalPoint(element, point)

  switch (element.type) {
    case 'rectangle':
      return isHollow(element.style)
        ? hitTestOutline(element, localPoint, tolerance)
        : containsPointInBox({ x: 0, y: 0, width: element.width, height: element.height }, localPoint)
    case 'text':
    case 'group':
    case 'insert':
    case 'image':
      return containsPointInBox({ x: 0, y: 0, width: element.width, height: element.height }, localPoint)
    case 'ellipse':
      return isHollow(element.style)
        ? hitTestEllipseOutline(element.width, element.height, localPoint, tolerance)
        : hitTestEllipse(element.width, element.height, localPoint)
    case 'polygon': {
      if (element.closed && !isHollow(element.style)) return hitTestClosedPolygon(element.points, localPoint)
      const outline = element.closed ? [...element.points, ...element.points.slice(0, 1)] : element.points
      return hitTestPolyline(outline, localPoint, tolerance)
    }
    // By its outline, so that what is behind it can still be picked.
    case 'wipeout':
      return hitTestPolyline([...element.points, element.points[0]], localPoint, tolerance)
    case 'line':
      return hitTestLine(element, localPoint, tolerance)
    case 'point':
      return Math.hypot(localPoint.x, localPoint.y) <= tolerance
    case 'xline':
    case 'ray': {
      const [a, b] = constructionSegment(element)
      return distanceToSegment(localPoint, a, b) <= tolerance
    }
    case 'table':
      return (
        localPoint.x >= -tolerance && localPoint.y >= -tolerance &&
        localPoint.x <= element.width + tolerance && localPoint.y <= element.height + tolerance
      )
    case 'leader': {
      const { path, textCorners } = getLeaderGeometry(element)
      return [path, ...branchPaths(element)].some((line) => hitTestPolyline(line, localPoint, tolerance)) || (textCorners !== null && hitTestClosedPolygon(textCorners, localPoint))
    }
    case 'dimension': {
      const { line, arc, extensions, textAt } = getDimensionGeometry(element)
      return (
        [...(line ? [line] : []), ...extensions].some(([a, b]) => distanceToSegment(localPoint, a, b) <= tolerance) ||
        (arc !== null && distanceToArc(localPoint, arc) <= tolerance) ||
        Math.hypot(localPoint.x - textAt.x, localPoint.y - textAt.y) <= element.style.fontSize
      )
    }
    case 'polyline': {
      const segments = getPolylineSegments(drawnPoints(element), element.closed)
      const near = segments.some(
        ({ start, end, arc }) => (arc ? distanceToArc(localPoint, arc) : distanceToSegment(localPoint, start, end)) <= tolerance,
      )
      if (near || !element.closed || isHollow(element.style)) return near
      // A filled outline is hit inside too; arcs are followed by short chords.
      const outline = segments.flatMap(({ start, arc }) =>
        arc ? Array.from({ length: 16 }, (_, index) => pointOnArc(arc, index / 16)) : [start],
      )
      return hitTestClosedPolygon(outline, localPoint)
    }
    case 'freehand':
      return hitTestPolyline(element.points, localPoint, tolerance)
  }
}

export function findTopmostElementAtPoint(
  elements: readonly EditorElement[],
  point: Vec2,
  options: HitTestOptions = {},
): EditorElement | null {
  // Of two with the same order the later one is drawn on top, so it is looked at first.
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE
  const at = { x: point.x, y: point.y, width: 0, height: 0 }
  const near = elements.filter((element) => boxesMeet(getPaintExtent(element), at, tolerance))
  const ordered = near.reverse().sort((a, b) => b.order - a.order)
  return ordered.find((element) => hitTestElement(element, point, options)) ?? null
}

export function findTopmostElementIdAtPoint(
  elements: readonly EditorElement[],
  point: Vec2,
  options: HitTestOptions = {},
): ElementId | null {
  return findTopmostElementAtPoint(elements, point, options)?.id ?? null
}

/** A shape with no fill and no hatch is only its outline: what lies inside it can be picked. */
function isHollow(style: ShapeStyle): boolean {
  return (style.fill === 'none' || style.fill === 'transparent') && !style.hatch
}

/** Near a rectangle's outline, rounded corners included. */
function hitTestOutline(element: RectangleElement, local: Vec2, tolerance: number): boolean {
  const path = getElementPath({ ...element, x: 0, y: 0, rotation: 0 })!
  return getPolylineSegments(path.points, path.closed).some(
    ({ start, end, arc }) => (arc ? distanceToArc(local, arc) : distanceToSegment(local, start, end)) <= tolerance,
  )
}

/** Uneven ellipses are followed by short chords. */
function hitTestEllipseOutline(width: number, height: number, point: Vec2, tolerance: number): boolean {
  const rx = width / 2
  const ry = height / 2
  if (rx === ry) return Math.abs(Math.hypot(point.x - rx, point.y - ry) - rx) <= tolerance
  const outline = Array.from({ length: 97 }, (_, index) => {
    const angle = (index / 96) * 2 * Math.PI
    return { x: rx + rx * Math.cos(angle), y: ry + ry * Math.sin(angle) }
  })
  return hitTestPolyline(outline, point, tolerance)
}

export function toLocalPoint(element: EditorElement, point: Vec2): Vec2 {
  const center = {
    x: element.x + element.width / 2,
    y: element.y + element.height / 2,
  }
  const radians = (-element.rotation * Math.PI) / 180
  const translated = { x: point.x - center.x, y: point.y - center.y }
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)

  return {
    x: translated.x * cos - translated.y * sin + element.width / 2,
    y: translated.x * sin + translated.y * cos + element.height / 2,
  }
}

function hitTestEllipse(width: number, height: number, point: Vec2): boolean {
  if (width <= 0 || height <= 0) return false
  const rx = width / 2
  const ry = height / 2
  const dx = point.x - rx
  const dy = point.y - ry
  return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1
}

function hitTestClosedPolygon(points: readonly Vec2[], point: Vec2): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i]
    const b = points[j]
    const intersects = a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    if (intersects) inside = !inside
  }
  return inside
}

function hitTestLine(line: LineElement, point: Vec2, tolerance: number): boolean {
  return distanceToSegment(point, line.start, line.end) <= tolerance
}

export function hitTestPolyline(points: readonly Vec2[], point: Vec2, tolerance: number): boolean {
  if (points.length === 0) return false
  if (points.length === 1) return Math.hypot(points[0].x - point.x, points[0].y - point.y) <= tolerance

  for (let index = 1; index < points.length; index += 1) {
    if (distanceToSegment(point, points[index - 1], points[index]) <= tolerance) {
      return true
    }
  }
  return false
}

function distanceToSegment(point: Vec2, start: Vec2, end: Vec2): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y)

  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared))
  const projection = { x: start.x + t * dx, y: start.y + t * dy }
  return Math.hypot(point.x - projection.x, point.y - projection.y)
}

export function getHitTestBounds(element: EditorElement) {
  return getElementBounds(element)
}
