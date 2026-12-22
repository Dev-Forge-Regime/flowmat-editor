import type { Vec2 } from './Vec2'
import type { DimensionElement } from '../model/EditorElement'

/** Everything a dimension draws, in the element's local coordinates. */
export interface DimensionGeometry {
  /** The measured length, in drawing units. */
  value: number
  text: string
  /** The dimension line. */
  line: readonly [Vec2, Vec2]
  extensions: readonly (readonly [Vec2, Vec2])[]
  /** The two arrowheads, three corners each. Empty when the dimension measures nothing. */
  arrows: readonly (readonly Vec2[])[]
  /** The middle of the text's baseline, and its turn in degrees, readable from below or from the right. */
  textAt: Vec2
  textAngle: number
}

type DimensionShape = Pick<DimensionElement, 'kind' | 'axis' | 'from' | 'to' | 'offset' | 'text' | 'precision' | 'style'> & {
  /** The element's turn, which the text has to stay readable under. */
  rotation?: number
}

/** The two ends of the dimension line. */
export function getDimensionLine(element: Pick<DimensionElement, 'kind' | 'axis' | 'from' | 'to' | 'offset'>): [Vec2, Vec2] {
  const { from, to, offset } = element
  if (element.kind === 'linear') {
    if (element.axis === 'vertical') {
      const x = from.x + offset
      return [{ x, y: from.y }, { x, y: to.y }]
    }
    const y = from.y - offset
    return [{ x: from.x, y }, { x: to.x, y }]
  }
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  // For a measurement running to the right, a positive offset puts the line above it on screen.
  const normal = length > 0 ? { x: (to.y - from.y) / length, y: -(to.x - from.x) / length } : { x: 0, y: -1 }
  return [
    { x: from.x + normal.x * offset, y: from.y + normal.y * offset },
    { x: to.x + normal.x * offset, y: to.y + normal.y * offset },
  ]
}

export function getDimensionGeometry(element: DimensionShape): DimensionGeometry {
  const line = getDimensionLine(element)
  const [start, end] = line
  const value = Math.hypot(end.x - start.x, end.y - start.y)
  const size = element.style.fontSize
  const along = value > 0 ? { x: (end.x - start.x) / value, y: (end.y - start.y) / value } : { x: 1, y: 0 }

  // Extension lines leave a gap at the measured point and run a little past the dimension line.
  const extensions = ([[element.from, start], [element.to, end]] as const).flatMap(([point, foot]) => {
    const length = Math.hypot(foot.x - point.x, foot.y - point.y)
    if (!(length > size * 0.15)) return []
    const unit = { x: (foot.x - point.x) / length, y: (foot.y - point.y) / length }
    return [[
      { x: point.x + unit.x * size * 0.15, y: point.y + unit.y * size * 0.15 },
      { x: foot.x + unit.x * size * 0.25, y: foot.y + unit.y * size * 0.25 },
    ] as const]
  })

  const head = (tip: Vec2, direction: number): Vec2[] => {
    const back = { x: tip.x + along.x * direction * size * 0.7, y: tip.y + along.y * direction * size * 0.7 }
    const side = { x: -along.y * size * 0.18, y: along.x * size * 0.18 }
    return [tip, { x: back.x + side.x, y: back.y + side.y }, { x: back.x - side.x, y: back.y - side.y }]
  }

  let textAngle = (Math.atan2(along.y, along.x) * 180) / Math.PI
  // Readable as seen on the canvas, where the element's own turn is added.
  const rotation = element.rotation ?? 0
  const seen = ((((textAngle + rotation + 90) % 360) + 360) % 360) - 90
  if (seen >= 90) textAngle = textAngle > 0 ? textAngle - 180 : textAngle + 180
  const radians = (textAngle * Math.PI) / 180
  const lift = size * 0.3

  return {
    value,
    text: element.text ?? formatDimensionValue(value, element.precision),
    line,
    extensions,
    arrows: value > 0 ? [head(start, 1), head(end, -1)] : [],
    textAt: {
      x: (start.x + end.x) / 2 + Math.sin(radians) * lift,
      y: (start.y + end.y) / 2 - Math.cos(radians) * lift,
    },
    textAngle,
  }
}

/** Up to `precision` decimals (2 unless given), without trailing zeros. */
export function formatDimensionValue(value: number, precision = 2): string {
  const places = Number.isFinite(precision) ? Math.min(8, Math.max(0, Math.round(precision))) : 2
  return String(Number(value.toFixed(places)))
}
