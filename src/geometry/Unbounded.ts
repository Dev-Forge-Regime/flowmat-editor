import type { Arc } from './Arc'
import type { Vec2 } from './Vec2'

/** Where the endless line through `start` and `end` meets the line through the other two; null when parallel. */
export function crossLines(start: Vec2, end: Vec2, otherStart: Vec2, otherEnd: Vec2): Vec2 | null {
  const r = { x: end.x - start.x, y: end.y - start.y }
  const s = { x: otherEnd.x - otherStart.x, y: otherEnd.y - otherStart.y }
  const cross = r.x * s.y - r.y * s.x
  if (!(Math.abs(cross) > 1e-12 * Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y))) return null
  const t = ((otherStart.x - start.x) * s.y - (otherStart.y - start.y) * s.x) / cross
  return { x: start.x + r.x * t, y: start.y + r.y * t }
}

/** Where the endless line through two points meets the whole circle of an arc. */
export function crossLineCircle(start: Vec2, end: Vec2, circle: Pick<Arc, 'center' | 'radius'>): Vec2[] {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const squared = dx * dx + dy * dy
  if (!(squared > 0)) return []
  const { center, radius } = circle
  const t = ((center.x - start.x) * dx + (center.y - start.y) * dy) / squared
  const off = Math.hypot(start.x + t * dx - center.x, start.y + t * dy - center.y)
  if (off > radius * (1 + 1e-9)) return []
  const half = Math.sqrt(Math.max(0, (radius - off) * (radius + off)) / squared)
  return (half === 0 ? [t] : [t - half, t + half]).map((at) => ({ x: start.x + at * dx, y: start.y + at * dy }))
}

/** Where two whole circles meet. The same circle twice gives none. */
export function crossCircles(a: Pick<Arc, 'center' | 'radius'>, b: Pick<Arc, 'center' | 'radius'>): Vec2[] {
  const dx = b.center.x - a.center.x
  const dy = b.center.y - a.center.y
  const apart = Math.hypot(dx, dy)
  const slack = 1e-9 * Math.max(a.radius, b.radius)
  if (!(apart > slack) || apart > a.radius + b.radius + slack || apart < Math.abs(a.radius - b.radius) - slack) return []
  const along = (apart * apart + a.radius * a.radius - b.radius * b.radius) / (2 * apart)
  const height = Math.sqrt(Math.max(0, a.radius * a.radius - along * along))
  const middle = { x: a.center.x + (dx / apart) * along, y: a.center.y + (dy / apart) * along }
  return (height <= slack ? [0] : [1, -1]).map((hand) => ({
    x: middle.x - (dy / apart) * height * hand,
    y: middle.y + (dx / apart) * height * hand,
  }))
}
