import { unitVector } from '../geometry/Direction'
import type { Vec2 } from '../geometry/Vec2'
import type { LengthUnit } from '../model/EditorDocument'

export interface PointInputOptions {
  /** The previous point, for `@…` and typed distances. */
  from?: Vec2
  /** Where the pointer is; a distance alone goes from `from` towards it. */
  cursor?: Vec2
  /** The document's units. With them a length may carry its own unit, such as `1.5m` in a drawing in millimetres. */
  units?: LengthUnit
  /**
   * Which way typed y values grow. `up` (the default) is the drafting convention: angles turn counterclockwise.
   * `down` takes canvas coordinates: angles turn clockwise, like element rotation.
   */
  yAxis?: 'up' | 'down'
}

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i

/**
 * Reads typed point input into canvas coordinates: `x,y`, `@dx,dy`, `length<angle`, `@length<angle`, or a distance
 * alone. Returns null for anything else.
 */
export function parsePointInput(text: string, options: PointInputOptions = {}): Vec2 | null {
  let input = text.trim()
  const relative = input.startsWith('@')
  if (relative) input = input.slice(1)
  const origin = relative ? options.from : { x: 0, y: 0 }
  if (!origin) return null
  const up = (options.yAxis ?? 'up') === 'up' ? -1 : 1

  const polar = input.split('<')
  if (polar.length === 2) {
    const length = parseLength(polar[0], options.units)
    const angle = parseNumber(polar[1])
    if (length === null || angle === null) return null
    const direction = unitVector(angle)
    return finitePoint(origin.x + direction.x * length, origin.y + up * direction.y * length)
  }

  const pair = input.split(',')
  if (pair.length === 2) {
    const x = parseLength(pair[0], options.units)
    const y = parseLength(pair[1], options.units)
    if (x === null || y === null) return null
    return finitePoint(origin.x + x, origin.y + up * y)
  }

  const distance = relative ? null : parseLength(input, options.units)
  const { from, cursor } = options
  if (distance === null || !from || !cursor) return null
  const away = Math.hypot(cursor.x - from.x, cursor.y - from.y)
  if (!(away > 0)) return null
  return finitePoint(from.x + ((cursor.x - from.x) / away) * distance, from.y + ((cursor.y - from.y) / away) * distance)
}

/** A length in drawing units. A unit suffix is converted, and refused when the drawing has no units. */
export function parseLength(text: string, units?: LengthUnit): number | null {
  const match = /^(.*?)\s*(mm|cm|m|in|ft)?$/i.exec(text.trim())
  if (!match) return null
  const value = parseNumber(match[1])
  const suffix = match[2]?.toLowerCase() as LengthUnit | undefined
  if (value === null || !suffix) return value
  if (!units) return null
  return suffix === units ? value : (value * MILLIMETRES[suffix]) / MILLIMETRES[units]
}

function parseNumber(text: string): number | null {
  const trimmed = text.trim()
  if (!NUMBER.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

function finitePoint(x: number, y: number): Vec2 | null {
  // Adding 0 turns -0 into 0.
  return Number.isFinite(x) && Number.isFinite(y) ? { x: x + 0, y: y + 0 } : null
}
