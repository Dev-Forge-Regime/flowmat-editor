import { createPolylineElement } from '../elements/PolylineElement'
import type { PolylineVertex } from '../geometry/Arc'
import { DEFAULT_SHAPE_STYLE, type EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { getElementPath } from './Path'

export interface Joined {
  element: EditorElement
  /** The elements it takes the place of. */
  used: ElementId[]
}

/**
 * JOIN: chains lines and open polylines whose ends meet into one polyline, starting from the first. It takes the first
 * one's look and place in the draw order. Null when nothing meets it.
 */
export function joinElements(elements: readonly EditorElement[]): Joined | null {
  const open = elements.flatMap((element) => {
    if (element.type !== 'line' && element.type !== 'polyline') return []
    const path = getElementPath(element)!
    return path.closed || path.points.length < 2 ? [] : [{ element, points: path.points }]
  })
  if (open.length < 2) return null

  const [first, ...rest] = open
  let points: readonly PolylineVertex[] = first.points
  const used = [first.element.id]
  const size = Math.max(...open.flatMap(({ element }) => [element.width, element.height]), 0)
  const meet = (a: PolylineVertex, b: PolylineVertex) => Math.hypot(a.x - b.x, a.y - b.y) <= 1e-7 * Math.max(1, size)

  for (let found = true; found; ) {
    found = false
    for (const next of rest) {
      if (used.includes(next.element.id)) continue
      const head = points[0]
      const tail = points[points.length - 1]
      const start = next.points[0]
      const end = next.points[next.points.length - 1]
      if (meet(tail, start)) points = chain(points, next.points)
      else if (meet(tail, end)) points = chain(points, reverse(next.points))
      else if (meet(head, end)) points = chain(next.points, points)
      else if (meet(head, start)) points = chain(reverse(next.points), points)
      else continue
      used.push(next.element.id)
      found = true
    }
  }
  if (used.length < 2) return null

  const closed = points.length > 2 && meet(points[0], points[points.length - 1])
  const vertices = closed ? points.slice(0, -1) : points
  const source = first.element
  const style = {
    ...DEFAULT_SHAPE_STYLE,
    stroke: source.style.stroke,
    strokeWidth: source.style.strokeWidth,
    strokeStyle: source.style.strokeStyle,
    opacity: source.style.opacity,
    fill: 'none',
  }
  const element = createPolylineElement({
    id: source.id,
    points: vertices,
    closed,
    order: source.order,
    opacity: source.opacity,
    layerId: source.layerId,
    byLayer: source.byLayer,
    style,
  })
  return { element, used }
}

/** Two runs that share a joint: the second one's first vertex shapes the segment after it. */
function chain(first: readonly PolylineVertex[], second: readonly PolylineVertex[]): PolylineVertex[] {
  const joint = first[first.length - 1]
  return [...first.slice(0, -1), { x: joint.x, y: joint.y, ...(second[0].bulge ? { bulge: second[0].bulge } : null) }, ...second.slice(1)]
}

/** The same run walked backwards: each arc turns the other way and belongs to the vertex before it. */
function reverse(points: readonly PolylineVertex[]): PolylineVertex[] {
  return points
    .map((_, index) => {
      const vertex = points[points.length - 1 - index]
      const bulge = points[points.length - 2 - index]?.bulge
      return { x: vertex.x, y: vertex.y, ...(bulge ? { bulge: -bulge } : null) }
    })
}
