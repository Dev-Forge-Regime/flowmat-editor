import type { Vec2 } from './Vec2'

/** The unit vector at an angle in degrees from the x axis, exact on the four axes. */
export function unitVector(degrees: number): Vec2 {
  const turned = ((degrees % 360) + 360) % 360
  if (turned === 0) return { x: 1, y: 0 }
  if (turned === 90) return { x: 0, y: 1 }
  if (turned === 180) return { x: -1, y: 0 }
  if (turned === 270) return { x: 0, y: -1 }
  const radians = (turned * Math.PI) / 180
  return { x: Math.cos(radians), y: Math.sin(radians) }
}
