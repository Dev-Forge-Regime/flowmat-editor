import { describe, expect, it } from 'vitest'
import { getPolylineSegments, type PolylineSegment } from './Arc'
import { ellipseArcVertices } from './EllipseArc'

const HALF = 100
const turned = (30 * Math.PI) / 180
const along = { x: Math.cos(turned), y: -Math.sin(turned) }
const across = { x: along.y, y: -along.x }
const center = { x: 40, y: -10 }

/** The direction a segment has at one of its ends, in radians. */
function heading(segment: PolylineSegment, atEnd: boolean): number {
  const { arc, start, end } = segment
  if (!arc) return Math.atan2(end.y - start.y, end.x - start.x)
  return arc.startAngle + (atEnd ? arc.sweep : 0) + (Math.PI / 2) * Math.sign(arc.sweep)
}

describe('an elliptical arc as circular arcs', () => {
  it.each([1, 0.5, 0.25, 0.1])('has no kink and lies on the ellipse with half-axes in the ratio %s', (ratio) => {
    const other = HALF * ratio
    for (const [from, sweep] of [[0, 2 * Math.PI - 0.01], [1.2, 2.5], [-0.3, 0.05]]) {
      const vertices = ellipseArcVertices({ center, along, half: HALF, other, from, sweep })
      const segments = getPolylineSegments(vertices, false)
      let kink = 0
      for (let index = 1; index < segments.length; index += 1) {
        const turn = heading(segments[index], false) - heading(segments[index - 1], true)
        kink = Math.max(kink, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))))
      }
      expect((kink * 180) / Math.PI).toBeLessThanOrEqual(0.01)
      // Points along every arc, measured from the ellipse by going to the nearest point of it.
      let worst = 0
      for (const { start, end, arc } of segments) {
        for (let step = 0; step <= 8; step += 1) {
          const angle = arc ? arc.startAngle + (arc.sweep * step) / 8 : 0
          const point = arc
            ? { x: arc.center.x + arc.radius * Math.cos(angle), y: arc.center.y + arc.radius * Math.sin(angle) }
            : { x: start.x + ((end.x - start.x) * step) / 8, y: start.y + ((end.y - start.y) * step) / 8 }
          const x = (point.x - center.x) * along.x + (point.y - center.y) * along.y
          const y = (point.x - center.x) * across.x + (point.y - center.y) * across.y
          worst = Math.max(worst, distance(x, y, HALF, other))
        }
      }
      expect(worst / HALF).toBeLessThanOrEqual(0.001)
      const last = vertices[vertices.length - 1]
      const end = from + sweep
      expect(last.x).toBeCloseTo(center.x + HALF * Math.cos(end) * along.x + other * Math.sin(end) * across.x, 9)
    }
  })
})

/** From a point to the nearest point of an axis-aligned ellipse about the origin. */
function distance(x: number, y: number, a: number, b: number): number {
  const at = (t: number) => Math.hypot(a * Math.cos(t) - x, b * Math.sin(t) - y)
  let best = 0
  for (let index = 1; index < 720; index += 1) if (at((index * Math.PI) / 360) < at(best)) best = (index * Math.PI) / 360
  for (let step = Math.PI / 360; step > 1e-10; step /= 2) {
    if (at(best - step) < at(best)) best -= step
    else if (at(best + step) < at(best)) best += step
  }
  return at(best)
}
