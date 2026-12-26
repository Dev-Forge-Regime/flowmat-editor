import { drawnPoints } from '../geometry/Spline'
import { constructionSegment } from '../geometry/Construction'
import { intersectArcs, intersectSegmentArc, type PolylineSegment, type PolylineVertex } from '../geometry/Arc'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { intersectSegments } from '../snapping/ObjectSnap'

/** An element's outline on the canvas: a polyline, arcs included. */
export interface Path {
  points: readonly PolylineVertex[]
  closed: boolean
}

/** A quarter turn, clockwise on screen. */
const QUARTER = -Math.tan(Math.PI / 8)

/** Null for elements without an outline of lines and circular arcs: text, groups, dimensions and uneven ellipses. */
export function getElementPath(element: EditorElement): Path | null {
  const place = toCanvasPoint(element)
  const placed = (points: readonly PolylineVertex[]) => points.map((point) => ({ ...point, ...place(point) }))
  switch (element.type) {
    case 'line':
      return { points: placed([element.start, element.end]), closed: false }
    case 'polyline':
      return { points: placed(drawnPoints(element)), closed: element.closed }
    case 'polygon':
      return { points: placed(element.points), closed: element.closed }
    case 'freehand':
      return { points: placed(element.points), closed: false }
    case 'wipeout':
      return { points: placed(element.points), closed: true }
    case 'xline':
    case 'ray':
      return { points: placed(constructionSegment(element)), closed: false }
    case 'image':
    case 'table': {
      const { width, height } = element
      return { points: placed([{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }]), closed: true }
    }
    case 'rectangle': {
      const { width, height } = element
      const r = Math.min(element.cornerRadius, width / 2, height / 2)
      const corners: PolylineVertex[] =
        r > 0
          ? [
              { x: r, y: 0 }, { x: width - r, y: 0, bulge: QUARTER },
              { x: width, y: r }, { x: width, y: height - r, bulge: QUARTER },
              { x: width - r, y: height }, { x: r, y: height, bulge: QUARTER },
              { x: 0, y: height - r }, { x: 0, y: r, bulge: QUARTER },
            ]
          : [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }]
      return { points: placed(corners), closed: true }
    }
    case 'ellipse': {
      if (element.width !== element.height) return null
      const r = element.width / 2
      // Two half circles.
      return { points: placed([{ x: element.width, y: r, bulge: -1 }, { x: 0, y: r, bulge: -1 }]), closed: true }
    }
    default:
      return null
  }
}

export function crossPieces(a: PolylineSegment, b: PolylineSegment): Vec2[] {
  if (a.arc && b.arc) return intersectArcs(a.arc, b.arc)
  if (a.arc) return intersectSegmentArc(b.start, b.end, a.arc)
  if (b.arc) return intersectSegmentArc(a.start, a.end, b.arc)
  const point = intersectSegments(a.start, a.end, b.start, b.end)
  return point ? [point] : []
}
