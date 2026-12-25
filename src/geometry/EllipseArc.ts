import { arcFromBulge, type Arc, type PolylineVertex } from './Arc'
import type { Vec2 } from './Vec2'

/**
 * Part of an ellipse on the canvas: its centre, the unit direction of its first axis, that axis's half length and the
 * other one's, and the parameters it runs through, counterclockwise on screen.
 */
export interface EllipsePart {
  center: Vec2
  along: Vec2
  half: number
  other: number
  from: number
  /** Above 0 and at most a whole turn. */
  sweep: number
}

/** How far an arc may stray from the ellipse, as a share of its longer half-axis. */
const TOLERANCE = 0.0005

/**
 * The part of an ellipse as circular arcs end to end. Each stretch is a biarc that leaves and arrives along the
 * ellipse, so the line has no kink anywhere; a stretch is halved until it lies close enough.
 */
export function ellipseArcVertices({ center, along, half, other, from, sweep }: EllipsePart): PolylineVertex[] {
  // A quarter turn on from the first axis, counterclockwise on screen.
  const across = { x: along.y, y: -along.x }
  const place = (a: number, b: number) => ({ x: a * along.x + b * across.x, y: a * along.y + b * across.y })
  const at = (t: number) => {
    const offset = place(half * Math.cos(t), other * Math.sin(t))
    return { x: center.x + offset.x, y: center.y + offset.y }
  }
  const heading = (t: number) => {
    const rate = place(-half * Math.sin(t), other * Math.cos(t))
    const length = Math.hypot(rate.x, rate.y)
    return { x: rate.x / length, y: rate.y / length }
  }
  const allowed = TOLERANCE * Math.max(half, other)
  const vertices: PolylineVertex[] = []

  const stretch = (t0: number, t1: number, depth: number) => {
    const [first, second] = biarc(at(t0), heading(t0), at(t1), heading(t1))
    const arcs = [arcFromBulge(first.start, first.end, first.bulge), arcFromBulge(second.start, second.end, second.bulge)]
    const strays = [1, 2, 3, 4, 5, 6, 7].some((part) => {
      const point = at(t0 + ((t1 - t0) * part) / 8)
      return Math.min(away(point, first, arcs[0]), away(point, second, arcs[1])) > allowed
    })
    if (strays && depth < 8) {
      const middle = (t0 + t1) / 2
      stretch(t0, middle, depth + 1)
      stretch(middle, t1, depth + 1)
      return
    }
    for (const piece of [first, second]) vertices.push(piece.bulge === 0 ? piece.start : { ...piece.start, bulge: piece.bulge })
  }

  const pieces = Math.ceil(sweep / (Math.PI / 4) - 1e-9)
  for (let index = 0; index < pieces; index += 1) {
    stretch(from + (sweep * index) / pieces, from + (sweep * (index + 1)) / pieces, 0)
  }
  vertices.push(at(from + sweep))
  return vertices
}

interface Piece {
  start: Vec2
  end: Vec2
  bulge: number
}

/** Two arcs from `p0` heading `t0` to `p1` heading `t1` that meet along one direction. */
function biarc(p0: Vec2, t0: Vec2, p1: Vec2, t1: Vec2): [Piece, Piece] {
  const v = { x: p1.x - p0.x, y: p1.y - p0.y }
  const t = { x: t0.x + t1.x, y: t0.y + t1.y }
  const vv = v.x * v.x + v.y * v.y
  const vt = v.x * t.x + v.y * t.y
  const bend = 2 * (1 - (t0.x * t1.x + t0.y * t1.y))
  // How far along each end's heading the two control points lie, the same at both.
  const reach = bend > 1e-12 ? (Math.sqrt(vt * vt + bend * vv) - vt) / bend : vv / (4 * (v.x * t1.x + v.y * t1.y))
  const joint = { x: (p0.x + p1.x + reach * (t0.x - t1.x)) / 2, y: (p0.y + p1.y + reach * (t0.y - t1.y)) / 2 }
  // The bulge of an arc is the tangent of half the angle between its chord and its heading at either end.
  const bulge = (heading: Vec2, chord: Vec2) => {
    const cross = heading.x * chord.y - heading.y * chord.x
    return Math.tan(Math.atan2(-cross, heading.x * chord.x + heading.y * chord.y) / 2)
  }
  const out = { x: joint.x - p0.x, y: joint.y - p0.y }
  const back = { x: p1.x - joint.x, y: p1.y - joint.y }
  // At the end the chord lies on the other side of the heading than at the start.
  return [
    { start: p0, end: joint, bulge: bulge(t0, out) },
    { start: joint, end: p1, bulge: -bulge(t1, back) },
  ]
}

/** How far a point is from an arc, or from the straight piece where it is none. */
function away(point: Vec2, piece: Piece, arc: Arc | null): number {
  if (arc) {
    const angle = Math.atan2(point.y - arc.center.y, point.x - arc.center.x)
    const turn = 2 * Math.PI
    const from = ((((angle - arc.startAngle) * Math.sign(arc.sweep)) % turn) + turn) % turn
    if (from <= Math.abs(arc.sweep)) return Math.abs(Math.hypot(point.x - arc.center.x, point.y - arc.center.y) - arc.radius)
  }
  return Math.min(Math.hypot(point.x - piece.start.x, point.y - piece.start.y), Math.hypot(point.x - piece.end.x, point.y - piece.end.y))
}
