import { leaderPoints, mapLeader } from '../geometry/Leader'
import { getSpline, mapSpline, splineHandles, splinePoints, withHandles } from '../geometry/Spline'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createPolylineElement, createSplineElement } from '../elements/PolylineElement'
import { boxFromPoints, containsPointInBox, type Box2 } from '../geometry/Box2'
import { toCanvasPoint } from '../geometry/Placement'
import { translateElement } from '../geometry/Transform'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'

/**
 * STRETCH: moves by `by` the points that lie in the box and leaves the others. Ellipses, text and groups move whole when
 * their centre (text: where it starts) is in it. A dimension follows its measured points and a leader its points. A rectangle that stops being
 * one becomes a polygon.
 */
export function stretchElements(elements: readonly EditorElement[], box: Box2, by: Vec2): EditorElement[] {
  return elements.map((element) => stretch(element, box, by))
}

function stretch(element: EditorElement, box: Box2, by: Vec2): EditorElement {
  const place = toCanvasPoint(element)
  const inside = (point: Vec2) => containsPointInBox(box, point)
  const move = <T extends Vec2>(point: T): T => (inside(point) ? { ...point, x: point.x + by.x, y: point.y + by.y } : point)
  const placed = <T extends Vec2>(point: T): T => ({ ...point, ...place(point) })

  switch (element.type) {
    case 'ellipse':
    case 'group':
    case 'wipeout':
    case 'image':
    case 'insert':
    case 'point':
    case 'table':
      return inside(place({ x: element.width / 2, y: element.height / 2 })) ? translateElement(element, by) : element
    case 'text':
      return inside(place({ x: 0, y: element.style.fontSize })) ? translateElement(element, by) : element
    case 'line': {
      const ends = [place(element.start), place(element.end)]
      const [a, b] = ends.map(inside)
      if (!a && !b) return element
      if (a && b) return { ...translateElement(element, by), startBinding: null, endBinding: null }
      const [start, end] = ends.map(move)
      const { x, y, width, height, start: from, end: to } = createLineElement({ id: element.id, start, end })
      return {
        ...element,
        x, y, width, height, start: from, end: to,
        rotation: 0,
        startBinding: a ? null : element.startBinding,
        endBinding: b ? null : element.endBinding,
      }
    }
    case 'polygon':
    case 'freehand':
    case 'polyline': {
      const spline = element.type === 'polyline' ? getSpline(element) : null
      if (element.type === 'polyline' && spline) {
        const handles = splineHandles(spline).points.map(placed)
        const count = handles.filter(inside).length
        if (count === 0) return element
        if (count === handles.length) return translateElement(element, by)
        // The defining points in the box move, and the curve is drawn again.
        const canvas = mapSpline(spline, place)
        const changed = withHandles(canvas, splineHandles(canvas).points.map(move))
        // Points brought together may no longer make a curve.
        if (!splinePoints(changed, element.closed)) return element
        const made = createSplineElement({ id: element.id, closed: element.closed, spline: changed })
        const { x, y, width, height } = made
        return { ...element, x, y, width, height, points: made.points, spline: made.spline, rotation: 0 }
      }
      const points = element.points.map(placed)
      const count = points.filter(inside).length
      if (count === 0) return element
      if (count === points.length) return translateElement(element, by)
      const moved = points.map(move)
      const made =
        element.type === 'polyline'
          ? createPolylineElement({ id: element.id, points: moved, closed: element.closed })
          : createPolygonElement({ id: element.id, points: moved })
      const { x, y, width, height } = made
      return { ...element, x, y, width, height, points: made.points, rotation: 0 }
    }
    case 'rectangle': {
      const { width, height } = element
      const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }].map(place)
      const count = corners.filter(inside).length
      if (count === 0) return element
      if (count === 4) return translateElement(element, by)
      const [a, b, c, d] = corners.map(move)
      const near = (first: number, second: number) => Math.abs(first - second) <= 1e-9 * Math.max(1, width, height)
      // Still square to the axes: the rectangle only changes size.
      if (near(a.y, b.y) && near(b.x, c.x) && near(c.y, d.y) && near(d.x, a.x)) {
        const next = { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), width: Math.abs(c.x - a.x), height: Math.abs(c.y - a.y) }
        return { ...element, ...next, rotation: 0, cornerRadius: Math.min(element.cornerRadius, next.width / 2, next.height / 2) }
      }
      const polygon = createPolygonElement({ id: element.id, points: [a, b, c, d] })
      const { cornerRadius: _, ...rest } = element
      return {
        ...rest,
        type: 'polygon',
        x: polygon.x,
        y: polygon.y,
        width: polygon.width,
        height: polygon.height,
        points: polygon.points,
        closed: true,
        rotation: 0,
      }
    }
    case 'leader': {
      const given = leaderPoints(element).map(place)
      const count = given.filter(inside).length
      if (count === 0) return element
      if (count === given.length) return translateElement(element, by)
      const placedLeader = mapLeader(element, (point) => move(place(point)))
      const box = boxFromPoints(placedLeader.points)
      return { ...mapLeader(placedLeader, (point) => ({ x: point.x - box.x, y: point.y - box.y })), ...box, rotation: 0 }
    }
    case 'xline':
    case 'ray': {
      const points = element.points.map(place)
      const count = points.filter(inside).length
      if (count === 0) return element
      if (count === points.length) return translateElement(element, by)
      const moved = points.map(move)
      const box = boxFromPoints(moved)
      return {
        ...element,
        ...box,
        points: moved.map((point) => ({ x: point.x - box.x, y: point.y - box.y })),
        rotation: 0,
      }
    }
    case 'dimension': {
      const points = [element.from, element.to, ...(element.vertex ? [element.vertex] : [])].map(place)
      const count = points.filter(inside).length
      if (count === 0) return element
      if (count === points.length) return translateElement(element, by)
      // A turned linear dimension measures along turned axes, which a rebuilt one cannot say.
      if (element.kind === 'linear' && element.rotation !== 0) return element
      const [from, to, vertex] = points.map(move)
      const made = createDimensionElement({
        id: element.id, kind: element.kind, axis: element.axis, offset: element.offset, from, to, vertex,
      })
      const { x, y, width, height } = made
      return {
        ...element,
        x, y, width, height,
        from: made.from,
        to: made.to,
        ...(made.vertex ? { vertex: made.vertex } : null),
        rotation: 0,
      }
    }
  }
}
