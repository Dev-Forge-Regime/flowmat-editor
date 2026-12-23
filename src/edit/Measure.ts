import { isConstructionLine } from '../geometry/Construction'
import { getPolylineSegments } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { getElementPath } from './Path'

export interface Distance {
  distance: number
  dx: number
  /** Positive downwards, as canvas coordinates are. */
  dy: number
  /** Degrees counterclockwise on screen, from 0 up to 360. */
  angle: number
}

/** DIST between two points. */
export function measureDistance(from: Vec2, to: Vec2): Distance {
  const dx = to.x - from.x
  const dy = to.y - from.y
  return {
    distance: Math.hypot(dx, dy),
    dx,
    dy,
    angle: ((Math.atan2(-dy, dx) * 180) / Math.PI + 360) % 360,
  }
}

export interface Measure {
  /** Along the outline; round a closed one. */
  length: number
  /** Null for an open outline. */
  area: number | null
}

/**
 * The length and area of an element's outline, arcs included. Null for what has no outline. A self-crossing outline has
 * its loops counted against each other.
 */
export function measureElement(element: EditorElement): Measure | null {
  if (element.type === 'ellipse' && element.width !== element.height) {
    const a = element.width / 2
    const b = element.height / 2
    // Ramanujan's second approximation of the circumference.
    const h = ((a - b) / (a + b)) ** 2
    return { length: Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h))), area: Math.PI * a * b }
  }
  const path = getElementPath(element)
  // A construction line has no length of its own.
  if (!path || element.type === 'table' || isConstructionLine(element)) return null
  const closed = path.closed
  const pieces = getPolylineSegments(path.points, closed)
  const origin = path.points[0]
  let length = 0
  let doubled = 0
  for (const { start, end, arc } of pieces) {
    length += arc ? arc.radius * Math.abs(arc.sweep) : Math.hypot(end.x - start.x, end.y - start.y)
    // Shoelace about the first point, for precision far from the origin, plus what each arc adds beside its chord.
    doubled += (start.x - origin.x) * (end.y - origin.y) - (end.x - origin.x) * (start.y - origin.y)
    if (arc) doubled += arc.radius * arc.radius * (arc.sweep - Math.sin(arc.sweep))
  }
  return { length, area: closed ? Math.abs(doubled) / 2 : null }
}
