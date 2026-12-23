import { arcContainsAngle, getPolylineSegments, pointOnArc, type PolylineSegment, type PolylineVertex } from '../geometry/Arc'
import { boxFromPoints, unionBoxes, type Box2 } from '../geometry/Box2'
import { boxesMeet, getPaintExtent } from '../geometry/Extent'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { crossPieces, getElementPath } from './Path'

export interface Boundary {
  /** The closed outline round the point, arcs as bulges; null when nothing closes round it. */
  outline: PolylineVertex[] | null
  /** When there is none: loose ends near the point, nearest first, where it may be open. */
  openEnds: Vec2[]
  /** Something else stands inside the outline and is not cut out of it. */
  islands: boolean
}

/** How finely a curve that is not a circular arc is followed. */
const ELLIPSE_STEPS = 72
const MOST_OPEN_ENDS = 8

/** The straight and arc pieces an element's outline is made of; text, dimensions, leaders and tables bound nothing. */
function piecesOf(element: EditorElement): PolylineSegment[] {
  if (element.type === 'ellipse' && element.width !== element.height) {
    const place = toCanvasPoint(element)
    const points = Array.from({ length: ELLIPSE_STEPS }, (_, step) => {
      const angle = (step / ELLIPSE_STEPS) * 2 * Math.PI
      return place({ x: (element.width / 2) * (1 + Math.cos(angle)), y: (element.height / 2) * (1 + Math.sin(angle)) })
    })
    return getPolylineSegments(points, true)
  }
  const path = getElementPath(element)
  return path ? getPolylineSegments(path.points, path.closed) : []
}

const lengthOf = ({ start, end, arc }: PolylineSegment) =>
  arc ? Math.abs(arc.sweep) * arc.radius : Math.hypot(end.x - start.x, end.y - start.y)

const boxOf = ({ start, end, arc }: PolylineSegment): Box2 =>
  arc
    ? unionBoxes([
        boxFromPoints([start, end]),
        ...[0, 0.25, 0.5, 0.75, 1].map((share) => boxFromPoints([pointOnArc(arc, share)])),
        // An arc may bulge past those points by a little; its whole circle is a safe box.
        { x: arc.center.x - arc.radius, y: arc.center.y - arc.radius, width: 2 * arc.radius, height: 2 * arc.radius },
      ])!
    : boxFromPoints([start, end])

/** How far along a piece a point of it lies, from 0 to 1; null when it is not on it. */
function shareOf(piece: PolylineSegment, point: Vec2, near: number): number | null {
  const { start, end, arc } = piece
  if (arc) {
    if (Math.abs(Math.hypot(point.x - arc.center.x, point.y - arc.center.y) - arc.radius) > near) return null
    const angle = Math.atan2(point.y - arc.center.y, point.x - arc.center.x)
    const turned = ((((angle - arc.startAngle) * Math.sign(arc.sweep)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    const slack = near / arc.radius
    if (turned > 2 * Math.PI - slack) return 0
    return arcContainsAngle(arc, angle) || turned <= Math.abs(arc.sweep) + slack ? Math.min(1, turned / Math.abs(arc.sweep)) : null
  }
  const dx = end.x - start.x
  const dy = end.y - start.y
  const squared = dx * dx + dy * dy
  if (!(squared > 0)) return null
  const share = ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared
  const off = Math.hypot(point.x - start.x - share * dx, point.y - start.y - share * dy)
  const slack = near / Math.sqrt(squared)
  return off <= near && share >= -slack && share <= 1 + slack ? Math.max(0, Math.min(1, share)) : null
}

interface Edge {
  from: number
  to: number
  /** Of the arc from `from` to `to`; 0 for a straight edge. */
  bulge: number
  sweep: number
  radius: number
  startAngle: number
  center: Vec2 | null
}

/** The pieces cut where they meet, as a graph with each meeting point once. */
function graphOf(pieces: readonly PolylineSegment[], near: number): { nodes: Vec2[]; edges: Edge[] } {
  const boxes = pieces.map(boxOf)
  const cuts = pieces.map(() => [0, 1])
  const order = pieces.map((_, index) => index).sort((a, b) => boxes[a].x - boxes[b].x)
  for (let at = 0; at < order.length; at += 1) {
    const i = order[at]
    for (let other = at + 1; other < order.length && boxes[order[other]].x <= boxes[i].x + boxes[i].width + near; other += 1) {
      const j = order[other]
      if (!boxesMeet(boxes[i], boxes[j], near)) continue
      // Crossings, and ends of one that lie on the other (touching, or running along it).
      const points = [...crossPieces(pieces[i], pieces[j]), pieces[i].start, pieces[i].end, pieces[j].start, pieces[j].end]
      for (const point of points) {
        const a = shareOf(pieces[i], point, near)
        const b = shareOf(pieces[j], point, near)
        if (a === null || b === null) continue
        cuts[i].push(a)
        cuts[j].push(b)
      }
    }
  }

  const nodes: Vec2[] = []
  // Cells far larger than the slack, so that a neighbour is seldom to be looked into.
  const cell = 1000 * near
  const cells = new Map<string, number[]>()
  const span = (value: number): number[] => {
    const at = Math.floor(value / cell)
    const into = value - at * cell
    return into <= near ? [at - 1, at] : into >= cell - near ? [at, at + 1] : [at]
  }
  const nodeAt = (point: Vec2): number => {
    for (const column of span(point.x)) {
      for (const row of span(point.y)) {
        for (const index of cells.get(`${column} ${row}`) ?? []) {
          if (Math.abs(nodes[index].x - point.x) <= near && Math.abs(nodes[index].y - point.y) <= near) return index
        }
      }
    }
    const key = `${Math.floor(point.x / cell)} ${Math.floor(point.y / cell)}`
    const found = cells.get(key)
    if (found) found.push(nodes.length)
    else cells.set(key, [nodes.length])
    return nodes.push({ x: point.x, y: point.y }) - 1
  }

  const edges: Edge[] = []
  const seen = new Set<string>()
  pieces.forEach((piece, index) => {
    const { start, end, arc } = piece
    const at = (share: number): Vec2 =>
      share === 0 ? start : share === 1 ? end : arc ? pointOnArc(arc, share) : { x: start.x + (end.x - start.x) * share, y: start.y + (end.y - start.y) * share }
    const length = lengthOf(piece)
    const shares = [...new Set(cuts[index])].sort((a, b) => a - b).filter((share, k, all) => k === 0 || (share - all[k - 1]) * length > near)
    shares[shares.length - 1] = 1
    for (let k = 1; k < shares.length; k += 1) {
      const from = nodeAt(at(shares[k - 1]))
      const to = nodeAt(at(shares[k]))
      if (from === to) continue
      const sweep = arc ? arc.sweep * (shares[k] - shares[k - 1]) : 0
      // The same stretch drawn twice is one edge.
      const middle = at((shares[k - 1] + shares[k]) / 2)
      const key = `${Math.min(from, to)} ${Math.max(from, to)} ${Math.round(middle.x / cell)} ${Math.round(middle.y / cell)}`
      if (seen.has(key)) continue
      seen.add(key)
      edges.push({
        from, to, sweep,
        bulge: arc ? Math.tan(-sweep / 4) : 0,
        radius: arc?.radius ?? 0,
        startAngle: arc ? arc.startAngle + arc.sweep * shares[k - 1] : 0,
        center: arc?.center ?? null,
      })
    }
  })
  return { nodes, edges }
}

/** An edge walked one way: where it goes, which way it sets out, and how it curves. */
interface Half {
  from: number
  to: number
  edge: Edge
  forward: boolean
  angle: number
  curve: number
}

function halves(edge: Edge, nodes: readonly Vec2[]): [Half, Half] {
  const make = (forward: boolean): Half => {
    const from = forward ? edge.from : edge.to
    const to = forward ? edge.to : edge.from
    if (!edge.center) return { from, to, edge, forward, curve: 0, angle: Math.atan2(nodes[to].y - nodes[from].y, nodes[to].x - nodes[from].x) }
    const sweep = forward ? edge.sweep : -edge.sweep
    const radial = forward ? edge.startAngle : edge.startAngle + edge.sweep
    const tangent = radial + (Math.sign(sweep) * Math.PI) / 2
    return { from, to, edge, forward, curve: Math.sign(sweep) / edge.radius, angle: Math.atan2(Math.sin(tangent), Math.cos(tangent)) }
  }
  return [make(true), make(false)]
}

/** A walked edge as points, its own start included and its end not. */
function sample(half: Half, nodes: readonly Vec2[], steps: number): Vec2[] {
  const { edge, forward } = half
  if (!edge.center) return [nodes[half.from]]
  return Array.from({ length: steps }, (_, step) => {
    const share = forward ? step / steps : 1 - step / steps
    const angle = edge.startAngle + edge.sweep * share
    return { x: edge.center!.x + edge.radius * Math.cos(angle), y: edge.center!.y + edge.radius * Math.sin(angle) }
  })
}

function areaOf(points: readonly Vec2[]): number {
  return points.reduce((sum, a, index) => {
    const b = points[(index + 1) % points.length]
    return sum + (a.x * b.y - b.x * a.y) / 2
  }, 0)
}

function contains(points: readonly Vec2[], point: Vec2): boolean {
  let inside = false
  for (let index = 0, last = points.length - 1; index < points.length; last = index, index += 1) {
    const a = points[index]
    const b = points[last]
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** The smallest face of the graph round the point, and the loose ends. */
function faceRound(point: Vec2, nodes: Vec2[], edges: Edge[]): { face: Half[] | null; openEnds: Vec2[]; live: Edge[] } {
  const around = new Map<number, Set<Edge>>()
  for (const edge of edges) {
    for (const node of [edge.from, edge.to]) {
      if (!around.has(node)) around.set(node, new Set())
      around.get(node)!.add(edge)
    }
  }
  const openEnds: Vec2[] = []
  const loose = [...around].filter(([, at]) => at.size === 1).map(([node]) => node)
  for (const node of loose) openEnds.push(nodes[node])
  // What leads nowhere bounds nothing: cut it back.
  while (loose.length > 0) {
    const node = loose.pop()!
    const [edge] = around.get(node) ?? []
    if (!edge || around.get(node)!.size !== 1) continue
    around.get(node)!.clear()
    const other = edge.from === node ? edge.to : edge.from
    around.get(other)!.delete(edge)
    if (around.get(other)!.size === 1) loose.push(other)
  }
  const live = edges.filter((edge) => around.get(edge.from)!.has(edge))

  const out = new Map<number, Half[]>()
  const all = live.flatMap((edge) => halves(edge, nodes))
  for (const half of all) {
    const list = out.get(half.from)
    if (list) list.push(half)
    else out.set(half.from, [half])
  }
  for (const list of out.values()) list.sort((a, b) => (Math.abs(a.angle - b.angle) > 1e-9 ? a.angle - b.angle : a.curve - b.curve))

  const walked = new Set<Half>()
  let best: { face: Half[]; area: number } | null = null
  for (const first of all) {
    if (walked.has(first)) continue
    const face: Half[] = []
    let half = first
    while (!walked.has(half)) {
      walked.add(half)
      face.push(half)
      const list = out.get(half.to)!
      const back = list.findIndex((other) => other.edge === half.edge && other.forward !== half.forward)
      // The next way round from the way back: this keeps the inside on one side.
      half = list[(back - 1 + list.length) % list.length]
    }
    const points = face.flatMap((step) => sample(step, nodes, 32))
    // Faces are walked clockwise on screen; the way round the outside of a group of lines goes the other way.
    const area = areaOf(points)
    if (area > 0 && (!best || area < best.area) && contains(points, point)) best = { face, area }
  }
  return { face: best?.face ?? null, openEnds, live }
}

/**
 * Joins what runs on: straight edges in one line, and arcs of one circle, so that a side cut by something touching it is
 * one side again.
 */
function outlineOf(face: readonly Half[], nodes: readonly Vec2[], near: number): PolylineVertex[] {
  interface Side {
    start: Vec2
    bulge: number
    edge: Edge
  }
  const sides: Side[] = face.map((half) => ({
    start: nodes[half.from],
    bulge: (half.forward ? half.edge.bulge : -half.edge.bulge) + 0,
    edge: half.edge,
  }))

  /** The bulge of one side in place of two, or null when they do not run on. */
  const joined = (a: Side, b: Side, end: Vec2): number | null => {
    if (!a.bulge && !b.bulge) {
      const cross = (b.start.x - a.start.x) * (end.y - a.start.y) - (b.start.y - a.start.y) * (end.x - a.start.x)
      return Math.abs(cross) <= near * Math.hypot(end.x - a.start.x, end.y - a.start.y) ? 0 : null
    }
    const [one, other] = [a.edge.center, b.edge.center]
    if (!one || !other || Math.sign(a.bulge) !== Math.sign(b.bulge)) return null
    if (Math.hypot(one.x - other.x, one.y - other.y) > near || Math.abs(a.edge.radius - b.edge.radius) > near) return null
    // An arc turns through four times the angle whose tangent is its bulge.
    const quarter = Math.atan(a.bulge) + Math.atan(b.bulge)
    return Math.abs(quarter) < Math.PI / 2 - 1e-6 ? Math.tan(quarter) : null
  }

  for (let index = 0; sides.length > 2 && index < sides.length; index += 1) {
    const before = (index - 1 + sides.length) % sides.length
    const bulge = joined(sides[before], sides[index], sides[(index + 1) % sides.length].start)
    if (bulge === null) continue
    sides[before] = { ...sides[before], bulge }
    sides.splice(index, 1)
    index -= 1
  }
  return sides.map(({ start, bulge }) => ({ ...start, ...(bulge ? { bulge } : null) }))
}

/**
 * The outline that lines, arcs and shapes make round a point, as HATCH finds it from a point picked inside. Only what is
 * near the point is looked at, further out until the outline found lies wholly within what was looked at.
 */
export function findBoundary(elements: readonly EditorElement[], point: Vec2): Boundary {
  const usable = elements.filter(
    (element) => !element.hidden && element.type !== 'text' && element.type !== 'dimension' && element.type !== 'leader' && element.type !== 'table' && element.type !== 'group',
  )
  const none: Boundary = { outline: null, openEnds: [], islands: false }
  if (usable.length === 0) return none
  const whole = unionBoxes(usable.map(getPaintExtent))!
  const size = Math.max(whole.width, whole.height, Math.abs(point.x - whole.x), Math.abs(point.y - whole.y), 1e-6)
  /** Points this close are one. */
  const near = size * 1e-7

  for (let reach = size / 32; ; reach *= 2) {
    const window = { x: point.x - reach, y: point.y - reach, width: 2 * reach, height: 2 * reach }
    const everything = reach >= 2 * size
    const local = usable.filter((element) => everything || boxesMeet(getPaintExtent(element), window))
    const { nodes, edges } = graphOf(local.flatMap(piecesOf).filter((piece) => lengthOf(piece) > near), near)
    const { face, openEnds, live } = faceRound(point, nodes, edges)
    if (face) {
      const box = boxFromPoints(face.flatMap((half) => sample(half, nodes, 32)))
      // Anything that could cut into an outline this small has been looked at.
      const whole =
        box.x >= window.x && box.y >= window.y && box.x + box.width <= window.x + window.width && box.y + box.height <= window.y + window.height
      if (!whole && !everything) continue
      const points = face.flatMap((half) => sample(half, nodes, 32))
      const corners = new Set(face.flatMap((half) => [half.from, half.to]))
      const islands = live.some((edge) => !corners.has(edge.from) && !corners.has(edge.to) && contains(points, nodes[edge.from]))
      return { outline: outlineOf(face, nodes, near), openEnds: [], islands }
    }
    if (everything) {
      const away = (end: Vec2) => Math.hypot(end.x - point.x, end.y - point.y)
      return { ...none, openEnds: openEnds.sort((a, b) => away(a) - away(b)).slice(0, MOST_OPEN_ENDS) }
    }
  }
}
