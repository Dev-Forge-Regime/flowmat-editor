import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import type { PolylineVertex } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import { crossLines } from '../geometry/Unbounded'
import type { EditorElement, LineElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { getElementPath } from './Path'

export interface JoinedCorner {
  /** The two lines, shortened or lengthened to the corner. */
  first: LineElement
  second: LineElement
  /** The arc or straight piece between them; null when they simply meet. */
  corner: EditorElement | null
}

/** A line and the point that was picked on it, which says which side of the crossing stays. */
export interface PickedLine {
  line: LineElement
  pick: Vec2
}

/**
 * Joins two lines with an arc of `radius` that touches both; a radius of 0 brings them to a sharp corner. Null when they
 * are parallel or too short for the radius.
 */
export function filletLines(a: PickedLine, b: PickedLine, radius: number, id: ElementId): JoinedCorner | null {
  if (!(radius >= 0) || !Number.isFinite(radius)) return null
  return joinLines(a, b, id, (angle) => {
    const reach = radius / Math.tan(angle / 2)
    return [reach, reach, Math.tan((Math.PI - angle) / 4)]
  })
}

/** Cuts the corner of two lines straight, `firstDistance` and `secondDistance` back from where they cross. */
export function chamferLines(
  a: PickedLine,
  b: PickedLine,
  firstDistance: number,
  secondDistance: number,
  id: ElementId,
): JoinedCorner | null {
  if (!(firstDistance >= 0 && secondDistance >= 0) || !Number.isFinite(firstDistance + secondDistance)) return null
  return joinLines(a, b, id, () => [firstDistance, secondDistance, 0])
}

/**
 * Rounds every corner between straight pieces of a polyline, polygon or rectangle. Corners whose pieces are too short
 * for the radius stay sharp. Null when nothing can be rounded.
 */
export function filletCorners(element: EditorElement, radius: number): EditorElement | null {
  if (!(radius > 0) || !Number.isFinite(radius)) return null
  if (element.type === 'rectangle') {
    return radius <= Math.min(element.width, element.height) / 2 ? { ...element, cornerRadius: radius } : null
  }
  if (element.type !== 'polyline' && element.type !== 'polygon') return null

  const { points, closed } = getElementPath(element)!
  const count = points.length
  // How much of the segment starting at each vertex its corners have used.
  const used = new Array<number>(count).fill(0)
  const result: PolylineVertex[] = []
  let rounded = 0

  for (let index = 0; index < count; index += 1) {
    const vertex = points[index]
    const incoming = (index - 1 + count) % count
    const previous = points[incoming]
    const next = points[(index + 1) % count]
    const inner = closed || (index > 0 && index < count - 1)
    const corner = inner && !previous.bulge && !vertex.bulge ? cornerAt(previous, vertex, next, radius) : null
    if (
      !corner ||
      corner.reach > Math.hypot(vertex.x - previous.x, vertex.y - previous.y) - used[incoming] + 1e-9 ||
      corner.reach > Math.hypot(next.x - vertex.x, next.y - vertex.y) - used[index] + 1e-9
    ) {
      result.push({ x: vertex.x, y: vertex.y, ...(vertex.bulge ? { bulge: vertex.bulge } : null) })
      continue
    }
    rounded += 1
    used[index] += corner.reach
    used[incoming] += corner.reach
    result.push({ ...corner.from, bulge: corner.bulge }, corner.to)
  }
  if (rounded === 0) return null

  const { x, y, width, height, points: local } = createPolylineElement({ id: element.id, points: result, closed })
  const made = { ...element, type: 'polyline' as const, x, y, width, height, points: local, closed, rotation: 0 }
  delete (made as { spline?: unknown }).spline
  return made
}

/** The arc that rounds the corner at `vertex`, or null when the two pieces are in line or have no length. */
function cornerAt(previous: Vec2, vertex: Vec2, next: Vec2, radius: number) {
  const u = unit(vertex, previous)
  const v = unit(vertex, next)
  if (!u || !v) return null
  const angle = angleBetween(u, v)
  if (angle === null) return null
  const reach = radius / Math.tan(angle / 2)
  return {
    reach,
    from: { x: vertex.x + u.x * reach, y: vertex.y + u.y * reach },
    to: { x: vertex.x + v.x * reach, y: vertex.y + v.y * reach },
    bulge: turnSign(u, v) * Math.tan((Math.PI - angle) / 4),
  }
}

function joinLines(
  a: PickedLine,
  b: PickedLine,
  id: ElementId,
  measure: (angle: number) => [first: number, second: number, bulge: number],
): JoinedCorner | null {
  if (a.line.id === b.line.id) return null
  const endsA = getElementPath(a.line)!.points
  const endsB = getElementPath(b.line)!.points
  const meet = crossLines(endsA[0], endsA[1], endsB[0], endsB[1])
  if (!meet) return null
  const sideA = side(meet, endsA, a.pick)
  const sideB = side(meet, endsB, b.pick)
  if (!sideA || !sideB) return null
  const angle = angleBetween(sideA.direction, sideB.direction)
  if (angle === null) return null
  const [reachA, reachB, bulge] = measure(angle)
  if (!(sideA.length > reachA && sideB.length > reachB)) return null

  const at = (direction: Vec2, reach: number) => ({ x: meet.x + direction.x * reach, y: meet.y + direction.y * reach })
  const from = at(sideA.direction, reachA)
  const to = at(sideB.direction, reachB)
  const first = shorten(a.line, endsA, sideA.kept, from)
  const second = shorten(b.line, endsB, sideB.kept, to)

  let corner: EditorElement | null = null
  if (Math.hypot(to.x - from.x, to.y - from.y) > 1e-9 * (reachA + reachB)) {
    const { startArrow: _, endArrow: __, ...look } = a.line.style
    const signed = bulge * turnSign(sideA.direction, sideB.direction)
    corner = createPolylineElement({
      id,
      points: [{ ...from, ...(signed ? { bulge: signed } : null) }, to],
      order: a.line.order,
      layerId: a.line.layerId,
      byLayer: a.line.byLayer,
      style: { ...look, fill: 'none' },
    })
  }
  return { first, second, corner }
}

/** The direction from the crossing towards the picked side, the line's end that stays and how far away it is. */
function side(meet: Vec2, ends: readonly Vec2[], pick: Vec2) {
  const along = unit(ends[0], ends[1])
  if (!along) return null
  const sign = (pick.x - meet.x) * along.x + (pick.y - meet.y) * along.y >= 0 ? 1 : -1
  const direction = { x: along.x * sign, y: along.y * sign }
  const reach = ends.map((end) => (end.x - meet.x) * direction.x + (end.y - meet.y) * direction.y)
  const kept = reach[0] >= reach[1] ? 0 : 1
  return reach[kept] > 0 ? { direction, kept, length: reach[kept] } : null
}

/** The line from its kept end to the new point, running the same way as before. */
function shorten(line: LineElement, ends: readonly Vec2[], kept: number, to: Vec2): LineElement {
  const keptStart = kept === 0
  const moved = createLineElement({ id: line.id, start: keptStart ? ends[0] : to, end: keptStart ? to : ends[1] })
  const { x, y, width, height, start, end } = moved
  return {
    ...line,
    x, y, width, height, start, end,
    rotation: 0,
    style: { ...line.style, ...(keptStart ? { endArrow: 'none' as const } : { startArrow: 'none' as const }) },
    startBinding: keptStart ? line.startBinding : null,
    endBinding: keptStart ? null : line.endBinding,
  }
}

function unit(from: Vec2, to: Vec2): Vec2 | null {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return length > 0 ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : null
}

/** The angle between two directions, or null when they are in line. */
function angleBetween(u: Vec2, v: Vec2): number | null {
  const angle = Math.atan2(Math.abs(u.x * v.y - u.y * v.x), u.x * v.x + u.y * v.y)
  return angle > 1e-9 && angle < Math.PI - 1e-9 ? angle : null
}

/** The bulge's sign for an arc that comes in against `u` and leaves along `v`. */
function turnSign(u: Vec2, v: Vec2): 1 | -1 {
  // With y down, a positive cross of the way in and the way out turns clockwise on screen.
  return -u.x * v.y + u.y * v.x > 0 ? -1 : 1
}
