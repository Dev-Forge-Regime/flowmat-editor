import type { Vec2 } from '../geometry/Vec2'

export interface Spline {
  degree: number
  knots: readonly number[]
  points: readonly Vec2[]
  /** One per control point for a rational spline; empty otherwise. */
  weights: readonly number[]
}

const PER_SPAN = 16
const MOST_SAMPLES = 2000

/**
 * Points along a B-spline, a few for each knot span, or null when its numbers do not make one (de Boor's algorithm).
 */
export function sampleSpline({ degree, knots, points, weights }: Spline): Vec2[] | null {
  const count = points.length
  if (!Number.isInteger(degree) || degree < 1 || degree > 10 || count <= degree || knots.length !== count + degree + 1) {
    return null
  }
  if (knots.some((knot, index) => index > 0 && knot < knots[index - 1])) return null
  if (weights.length !== 0 && (weights.length !== count || weights.some((weight) => !(weight > 0)))) return null

  const spans: number[] = []
  for (let index = degree; index < count; index += 1) if (knots[index + 1] > knots[index]) spans.push(index)
  if (spans.length === 0) return null
  const each = Math.max(1, Math.min(PER_SPAN, Math.floor(MOST_SAMPLES / spans.length)))
  if (spans.length * each > MOST_SAMPLES) return null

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

/** A smooth run through fit points (Catmull-Rom), for a spline that gives no control points. */
export function smoothThrough(points: readonly Vec2[]): Vec2[] | null {
  const spans = points.length - 1
  if (spans < 1) return null
  const each = Math.max(1, Math.min(PER_SPAN, Math.floor(MOST_SAMPLES / spans)))
  if (spans * each > MOST_SAMPLES) return null
  const sampled = Array.from({ length: spans }, (_, span) => {
    const [a, b, c, d] = [span - 1, span, span + 1, span + 2].map((index) => points[Math.max(0, Math.min(spans, index))])
    return Array.from({ length: each }, (_, step) => {
      const t = step / each
      const mix = (p: number, q: number, r: number, s: number) =>
        0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t * t * t)
      return { x: mix(a.x, b.x, c.x, d.x), y: mix(a.y, b.y, c.y, d.y) }
    })
  }).flat()
  sampled.push(points[spans])
  return sampled
}
