import { getTableExtent } from './Table'
import { drawnPoints } from './Spline'
import { CONSTRUCTION_REACH } from './Construction'
import { getArcBounds, getPolylineBounds, getPolylineSegments } from './Arc'
import { boxFromPoints, unionBoxes, type Box2 } from './Box2'
import { getLeaderExtent } from './Leader'
import { toCanvasPoint } from './Placement'
import type { EditorElement } from '../model/EditorElement'

const painted = new WeakMap<EditorElement, Box2>()
const snappable = new WeakMap<EditorElement, Box2>()

/**
 * A box that holds all an element paints, on the canvas; generous where text has to be estimated. It is for passing over
 * what is far away, not for measuring. Remembered for each element object.
 */
export function getPaintExtent(element: EditorElement): Box2 {
  let box = painted.get(element)
  if (!box) {
    box = computePaintExtent(element)
    painted.set(element, box)
  }
  return box
}

/** The paint extent, and the centres of a polyline's arcs, which can be snapped to and lie outside it. */
export function getSnapExtent(element: EditorElement): Box2 {
  if (element.type !== 'polyline') return getPaintExtent(element)
  let box = snappable.get(element)
  if (!box) {
    const place = toCanvasPoint(element)
    const centers = getPolylineSegments(element.points, element.closed).flatMap(({ arc }) => (arc ? [place(arc.center)] : []))
    box = centers.length ? unionBoxes([getPaintExtent(element), boxFromPoints(centers)]) : getPaintExtent(element)
    snappable.set(element, box)
  }
  return box
}

/** Whether two boxes meet, the first grown by `margin` all round. */
export function boxesMeet(a: Box2, b: Box2, margin = 0): boolean {
  return (
    a.x - margin <= b.x + b.width && a.x + a.width + margin >= b.x &&
    a.y - margin <= b.y + b.height && a.y + a.height + margin >= b.y
  )
}

function computePaintExtent(element: EditorElement): Box2 {
  const place = toCanvasPoint(element)
  const around = (x: number, y: number, width: number, height: number) =>
    boxFromPoints([{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }].map(place))
  const own = around(0, 0, element.width, element.height)

  switch (element.type) {
    case 'rectangle':
    case 'ellipse':
    case 'group':
    case 'wipeout':
    case 'image':
      return own
    case 'insert': {
      // Text inside a block may reach a little past the box.
      const spill = Math.max(element.width, element.height) * 0.25
      return around(-spill, -spill, element.width + spill * 2, element.height + spill * 2)
    }
    case 'text': {
      const { fontSize } = element.style
      const wide = Math.max(element.width, Array.from(element.text).length * fontSize)
      return around(0, -fontSize * 0.3, wide, Math.max(element.height, fontSize * 1.6))
    }
    case 'dimension': {
      const { fontSize } = element.style
      const spill = fontSize * Math.max(2, (element.text?.length ?? (element.style.tolerance ? 20 : 8)) * 0.7)
      // The measured points, the line and, for an angle, its whole circle.
      const arc =
        element.kind === 'angular' && element.vertex
          ? around(element.vertex.x - Math.abs(element.offset), element.vertex.y - Math.abs(element.offset), Math.abs(element.offset) * 2, Math.abs(element.offset) * 2)
          : own
      const grown = unionBoxes([own, arc])
      return { x: grown.x - spill, y: grown.y - spill, width: grown.width + spill * 2, height: grown.height + spill * 2 }
    }
    case 'point':
      return own
    case 'xline':
    case 'ray':
      // It reaches everywhere the drawing can be.
      return { x: -CONSTRUCTION_REACH, y: -CONSTRUCTION_REACH, width: CONSTRUCTION_REACH * 2, height: CONSTRUCTION_REACH * 2 }
    case 'table': {
      const { x, y, width, height } = getTableExtent(element)
      const spill = element.style.fontSize / 2
      return around(x - spill, y - spill, width + spill * 2, height + spill * 2)
    }
    case 'leader': {
      // Lettering is estimated, so give it half a line all round.
      const { x, y, width, height } = getLeaderExtent(element)
      const spill = element.style.fontSize / 2
      const own = around(x - spill, y - spill, width + spill * 2, height + spill * 2)
      return element.branches?.length ? unionBoxes([own, boxFromPoints(element.branches.flat().map(place))]) : own
    }
    case 'line':
      return unionBoxes([own, boxFromPoints([element.start, element.end].map(place))])
    case 'polygon':
    case 'freehand':
      return element.points.length ? boxFromPoints(element.points.map(place)) : own
    case 'polyline': {
      const points = drawnPoints(element)
      const bounds = getPolylineBounds(points, element.closed)
      // Turning a box keeps all it holds.
      return element.rotation === 0
        ? around(bounds.x, bounds.y, bounds.width, bounds.height)
        : unionBoxes([
            boxFromPoints(points.map(place)),
            ...getPolylineSegments(points, element.closed).flatMap(({ arc }) => {
              if (!arc) return []
              const box = getArcBounds(arc)
              return [around(box.x, box.y, box.width, box.height)]
            }),
          ])
    }
  }
}
