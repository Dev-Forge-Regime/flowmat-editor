import type { PolylineElement, SplineDefinition } from '../model/EditorElement'
import type { PolylineVertex } from './Arc'
import type { Vec2 } from './Vec2'

/** The highest degree a spline is read with, and the most points that may define one. */
export const MOST_DEGREE = 11
export const MOST_SPLINE_POINTS = 1000

export interface Spline {
  degree: number
  knots: readonly number[]
  points: readonly Vec2[]
  /** One per control point for a rational spline; empty otherwise. */
  weights: readonly number[]
}

/**
 * PART OF THE SAVED FORMAT: DO NOT CHANGE. The `points` saved with a spline are `STORED_PER_SPAN` chords between two
 * knots, and no more than `STORED_MOST` points in all. A spline is known by its points being exactly these, in number
 * too: with other values every spline saved before would turn into a plain polyline.
 */
const STORED_PER_SPAN = 16
const STORED_MOST = 2000
/**
 * What is drawn and worked with is finer, and free to change. At 64 the chords of a span that turns a right angle stay
 * within a ten-thousandth of its radius of the curve.
 */
const DRAWN_PER_SPAN = 64
const DRAWN_MOST = 3999

/**
 * Points along a B-spline, a few for each knot span, or null when its numbers do not make one (de Boor's algorithm).
 */
export function sampleSpline(
  { degree, knots, points, weights }: Spline,
  perSpan = STORED_PER_SPAN,
  most = STORED_MOST,
): Vec2[] | null {
  const count = points.length
  if (!Number.isInteger(degree) || degree < 1 || degree > MOST_DEGREE || count <= degree || knots.length !== count + degree + 1) {
    return null
  }
  if (knots.some((knot, index) => index > 0 && knot < knots[index - 1])) return null
  if (weights.length !== 0 && (weights.length !== count || weights.some((weight) => !(weight > 0)))) return null

  const spans: number[] = []
  for (let index = degree; index < count; index += 1) if (knots[index + 1] > knots[index]) spans.push(index)
  if (spans.length === 0) return null
  const each = Math.max(1, Math.min(perSpan, Math.floor(most / spans.length)))
  if (spans.length * each > most) return null

  const at = (span: number, t: number): Vec2 => {
    // In homogeneous coordinates, so that weights are taken into account.
    const control = Array.from({ length: degree + 1 }, (_, offset) => {
      const index = span - degree + offset
      const weight = weights[index] ?? 1
      return [points[index].x * weight, points[index].y * weight, weight]
    })
    for (let level = 1; level <= degree; level += 1) {
      for (let offset = degree; offset >= level; offset -= 1) {
        const low = knots[span - degree + offset]
        const high = knots[span + offset + 1 - level]
        const share = high > low ? (t - low) / (high - low) : 0
        control[offset] = control[offset].map((value, axis) => (1 - share) * control[offset - 1][axis] + share * value)
      }
    }
    const [x, y, weight] = control[degree]
    return { x: x / weight, y: y / weight }
  }

  const sampled = spans.flatMap((span) =>
    Array.from({ length: each }, (_, step) => at(span, knots[span] + ((knots[span + 1] - knots[span]) * step) / each)),
  )
  const last = spans[spans.length - 1]
  sampled.push(at(last, knots[last + 1]))
  return sampled
}

/**
 * The cubic curve through the fit points, as control points and knots: a natural spline by chord length, or where it is
 * closed, one that runs smoothly through the start as well. Points repeated one after another count once. Null for
 * fewer than two different points (three when closed).
 */
export function interpolateSpline(fit: readonly Vec2[], closed: boolean): Spline | null {
  const points = fit.filter((point, index) => index === 0 || point.x !== fit[index - 1].x || point.y !== fit[index - 1].y)
  const first = points[0]
  if (closed && points.length > 1 && points[points.length - 1].x === first.x && points[points.length - 1].y === first.y) points.pop()
  if (points.length < (closed ? 3 : 2)) return null
  const through = closed ? [...points, first] : points
  const spans = through.length - 1
  const lengths = Array.from({ length: spans }, (_, index) => Math.hypot(through[index + 1].x - through[index].x, through[index + 1].y - through[index].y))

  // The slope at each point, from the second derivative being the same on both sides of it.
  const slopes = (axis: 'x' | 'y'): number[] => {
    const rise = lengths.map((length, index) => (through[index + 1][axis] - through[index][axis]) / length)
    const count = closed ? spans : spans + 1
    const below = new Array<number>(count)
    const on = new Array<number>(count)
    const above = new Array<number>(count)
    const right = new Array<number>(count)
    for (let index = 0; index < count; index += 1) {
      if (!closed && (index === 0 || index === spans)) {
        // Straightening out at an open end.
        below[index] = index === 0 ? 0 : 1
        on[index] = 2
        above[index] = index === 0 ? 1 : 0
        right[index] = 3 * rise[index === 0 ? 0 : spans - 1]
        continue
      }
      const before = (index - 1 + spans) % spans
      below[index] = lengths[index]
      on[index] = 2 * (lengths[before] + lengths[index])
      above[index] = lengths[before]
      right[index] = 3 * (lengths[index] * rise[before] + lengths[before] * rise[index])
    }
    return closed ? solveCyclic(below, on, above, right) : solve(below, on, above, right)
  }
  const sx = slopes('x')
  const sy = slopes('y')

  const control: Vec2[] = [first]
  const knots = [0, 0, 0, 0]
  let at = 0
  for (let index = 0; index < spans; index += 1) {
    const [a, b] = [through[index], through[index + 1]]
    const next = (index + 1) % sx.length
    const third = lengths[index] / 3
    control.push({ x: a.x + sx[index] * third, y: a.y + sy[index] * third }, { x: b.x - sx[next] * third, y: b.y - sy[next] * third }, b)
    at += lengths[index]
    knots.push(at, at, at)
  }
  knots.push(at)
  return { degree: 3, knots, points: control, weights: [] }
}

/** A tridiagonal system (Thomas' algorithm). */
function solve(below: readonly number[], on: readonly number[], above: readonly number[], right: readonly number[]): number[] {
  const count = on.length
  const over = new Array<number>(count)
  const found = new Array<number>(count)
  let pivot = on[0]
  found[0] = right[0] / pivot
  for (let index = 1; index < count; index += 1) {
    over[index] = above[index - 1] / pivot
    pivot = on[index] - below[index] * over[index]
    found[index] = (right[index] - below[index] * found[index - 1]) / pivot
  }
  for (let index = count - 2; index >= 0; index -= 1) found[index] -= over[index + 1] * found[index + 1]
  return found
}

/** The same with the first and last unknown beside each other (Sherman-Morrison). */
function solveCyclic(below: readonly number[], on: readonly number[], above: readonly number[], right: readonly number[]): number[] {
  const count = on.length
  const corner = -on[0]
  const bent = [...on]
  bent[0] -= corner
  bent[count - 1] -= (above[count - 1] * below[0]) / corner
  const u = new Array<number>(count).fill(0)
  u[0] = corner
  u[count - 1] = above[count - 1]
  const y = solve(below, bent, above, right)
  const z = solve(below, bent, above, u)
  const share = (y[0] + (below[0] * y[count - 1]) / corner) / (1 + z[0] + (below[0] * z[count - 1]) / corner)
  return y.map((value, index) => value - share * z[index])
}

/** The curve a definition stands for: its control points where it has them, else the one through its fit points. */
export function splineCurve(definition: SplineDefinition, closed: boolean): Spline | null {
  const { degree, control, knots, weights, fit } = definition
  if (control) return { degree, points: control, knots: knots ?? [], weights: weights ?? [] }
  return fit ? interpolateSpline(fit, closed) : null
}

/**
 * The points a polyline is saved with for the curve. A closed curve's end, which is its start again, is left out.
 */
export function splinePoints(
  definition: SplineDefinition,
  closed: boolean,
  perSpan = STORED_PER_SPAN,
  most = STORED_MOST,
): Vec2[] | null {
  const curve = splineCurve(definition, closed)
  const points = curve && sampleSpline(curve, perSpan, most)
  if (!points || points.length < 2) return null
  const [first, last] = [points[0], points[points.length - 1]]
  if (closed && points.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) <= slack(points)) points.pop()
  return points
}

/** How far a stored point may be from the curve's and still be it: what a store that rounds numbers may move it. */
function slack(points: readonly Vec2[]): number {
  return Math.max(1e-3, 1e-6 * spread(points))
}

function spread(points: readonly Vec2[]): number {
  return Math.max(1, ...points.map((point) => Math.abs(point.x - points[0].x) + Math.abs(point.y - points[0].y)))
}

/** The definition with every point of it put through `map`, which has to move, turn, scale or mirror them alike. */
export function mapSpline(definition: SplineDefinition, map: (point: Vec2) => Vec2): SplineDefinition {
  return {
    ...definition,
    ...(definition.fit ? { fit: definition.fit.map((point) => map(point)) } : null),
    ...(definition.control ? { control: definition.control.map((point) => map(point)) } : null),
  }
}

/**
 * The definition with its defining points replaced. Fit points that were kept beside control points are let go: they
 * would no longer be on the curve.
 */
export function withHandles(definition: SplineDefinition, points: readonly Vec2[]): SplineDefinition {
  if (!definition.control) return { ...definition, fit: points }
  const { fit: _, ...rest } = definition
  return { ...rest, control: points }
}

/** The points that define the curve, and that it is changed by. */
export function splineHandles(definition: SplineDefinition): { key: 'fit' | 'control'; points: readonly Vec2[] } {
  return definition.control ? { key: 'control', points: definition.control } : { key: 'fit', points: definition.fit ?? [] }
}

const known = new WeakMap<PolylineElement, SplineDefinition | null>()

/**
 * The spline a polyline is the drawing of, or null for a plain polyline. A definition that no longer gives the
 * polyline's points, as after an edit by a program that does not know of it, counts for nothing.
 */
export function getSpline(element: PolylineElement): SplineDefinition | null {
  if (!element.spline) return null
  let found = known.get(element)
  if (found === undefined) {
    const drawn = splinePoints(element.spline, element.closed)
    const near = drawn ? slack(drawn) : 0
    found =
      drawn &&
      drawn.length === element.points.length &&
      drawn.every((point, index) => {
        const own = element.points[index]
        return !own.bulge && Math.abs(own.x - point.x) <= near && Math.abs(own.y - point.y) <= near
      })
        ? element.spline
        : null
    known.set(element, found)
  }
  return found
}

const fine = new WeakMap<PolylineElement, readonly PolylineVertex[]>()

/**
 * The points a polyline is drawn and worked with: its own, or for a spline, finer ones along the curve. Remembered for
 * each element object.
 */
export function drawnPoints(element: PolylineElement): readonly PolylineVertex[] {
  const spline = getSpline(element)
  if (!spline) return element.points
  let points = fine.get(element)
  if (!points) {
    points = splinePoints(spline, element.closed, DRAWN_PER_SPAN, DRAWN_MOST)!
    fine.set(element, points)
  }
  return points
}
