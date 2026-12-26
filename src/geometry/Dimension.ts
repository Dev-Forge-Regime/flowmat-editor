import { estimateTextWidth } from '../elements/TextLayout'
import { ORDINATE_IS_ABSOLUTE, ORDINATE_JOG, TOLERANCE_TAKES_PREFIX, TOLERANCE_TEXT_RATIO } from './Unverified'
import { getArcBounds, type Arc } from './Arc'
import type { Vec2 } from './Vec2'
import type { DimensionElement, Tolerance } from '../model/EditorElement'

/** Everything a dimension draws, in the element's local coordinates. */
export interface DimensionGeometry {
  /** The measured length in drawing units, or the angle in degrees. */
  value: number
  text: string
  /** The dimension line, straight or (for an angle) an arc. */
  line: readonly [Vec2, Vec2] | null
  arc: Arc | null
  extensions: readonly (readonly [Vec2, Vec2])[]
  /** The two arrowheads, three corners each. Empty when the dimension measures nothing. */
  arrows: readonly (readonly Vec2[])[]
  /** The middle of the text's baseline, and its turn in degrees, readable from below or from the right. */
  textAt: Vec2
  textAngle: number
  /**
   * The pieces the text is drawn in, each by the middle of its baseline and its font size, all turned by `textAngle`:
   * one, or with a tolerance the value and the two lines beside it, or the two limits.
   */
  runs: readonly { text: string; at: Vec2; size: number }[]
}

type DimensionShape = Pick<DimensionElement, 'kind' | 'axis' | 'vertex' | 'from' | 'to' | 'offset' | 'text' | 'precision' | 'style'> & {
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
  return withRuns(element, plainGeometry(element))
}

/** The geometry with its text laid out, the style's tolerance included. */
function withRuns(element: DimensionShape, geometry: PlainGeometry): DimensionGeometry {
  const { style, kind } = element
  const size = style.fontSize
  const plain = { ...geometry, runs: [{ text: geometry.text, at: geometry.textAt, size }] }
  const tolerance = style.tolerance
  // Words typed are written as typed, and an angle takes no tolerance, as it takes no factor.
  if (!tolerance || element.text !== undefined || kind === 'angular') return plain

  const usual = kind === 'radius' ? 'R' : kind === 'diameter' ? '⌀' : ''
  const said = toleranceWords(geometry.value * (style.factor ?? 1), element.precision, style, tolerance, usual)
  const radians = (geometry.textAngle * Math.PI) / 180
  /** A place so far along the text and above its baseline. */
  const at = (from: Vec2, along: number, up: number) => ({
    x: from.x + Math.cos(radians) * along + Math.sin(radians) * up,
    y: from.y + Math.sin(radians) * along - Math.cos(radians) * up,
  })
  const small = size * TOLERANCE_TEXT_RATIO

  let runs: { text: string; at: Vec2; size: number }[]
  /** How much wider the whole is than the value alone. */
  let wider: number
  const { main } = said
  const mainWidth = estimateTextWidth(main, size)
  if (said.limits) {
    const { limits } = said
    runs = [
      { text: limits[0], at: at(geometry.textAt, 0, small * 1.1), size: small },
      { text: limits[1], at: geometry.textAt, size: small },
    ]
    wider = Math.max(...limits.map((line) => estimateTextWidth(line, small))) - mainWidth
  } else if (said.both !== undefined) {
    const { both } = said
    runs = [{ text: both, at: geometry.textAt, size }]
    wider = estimateTextWidth(both, size) - mainWidth
  } else {
    const lines = said.lines!
    wider = Math.max(...lines.map((line) => estimateTextWidth(line, small)))
    const column = at(geometry.textAt, mainWidth / 2, 0)
    runs = [
      { text: main, at: at(geometry.textAt, -wider / 2, 0), size },
      { text: lines[0], at: at(column, 0, small * 1.1), size: small },
      { text: lines[1], at: column, size: small },
    ]
  }
  // An ordinate's number starts at the end of its line: what is wider goes further on.
  const last = kind === 'ordinate' ? geometry.extensions[geometry.extensions.length - 1] : undefined
  const length = last ? Math.hypot(last[1].x - last[0].x, last[1].y - last[0].y) : 0
  const shift = last && length > 0 ? { x: ((last[1].x - last[0].x) / length) * (wider / 2), y: ((last[1].y - last[0].y) / length) * (wider / 2) } : { x: 0, y: 0 }
  const moved = (point: Vec2) => ({ x: point.x + shift.x, y: point.y + shift.y })
  return {
    ...geometry,
    text: runs.map((run) => run.text).join(' '),
    textAt: moved(geometry.textAt),
    runs: runs.map((run) => ({ ...run, at: moved(run.at) })),
  }
}

type PlainGeometry = Omit<DimensionGeometry, 'runs'>

function plainGeometry(element: DimensionShape): PlainGeometry {
  if (element.kind === 'angular') return getAngularGeometry(element)
  if (element.kind === 'radius') return getRadiusGeometry(element)
  if (element.kind === 'diameter') return getDiameterGeometry(element)
  if (element.kind === 'ordinate') return getOrdinateGeometry(element)
  const line = getDimensionLine(element)
  const [start, end] = line
  const value = Math.hypot(end.x - start.x, end.y - start.y)
  const size = element.style.fontSize
  const along = value > 0 ? { x: (end.x - start.x) / value, y: (end.y - start.y) / value } : { x: 1, y: 0 }

  // Extension lines leave a gap at the measured point and run a little past the dimension line.
  const extensions = ([[element.from, start], [element.to, end]] as const).flatMap(([point, foot]) => {
    const length = Math.hypot(foot.x - point.x, foot.y - point.y)
    const gap = element.style.extensionOffset ?? size * 0.15
    const beyond = element.style.extensionBeyond ?? size * 0.25
    if (!(length > gap)) return []
    const unit = { x: (foot.x - point.x) / length, y: (foot.y - point.y) / length }
    return [[
      { x: point.x + unit.x * gap, y: point.y + unit.y * gap },
      { x: foot.x + unit.x * beyond, y: foot.y + unit.y * beyond },
    ] as const]
  })

  return {
    value,
    text: element.text ?? dimensionText(value, element.precision, element.style),
    line,
    arc: null,
    extensions,
    arrows: value > 0 ? [...heads(start, along, element.style), ...heads(end, { x: -along.x, y: -along.y }, element.style)] : [],
    ...placeText({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, along, element.style, element.rotation),
  }
}

type HeadStyle = Pick<DimensionElement['style'], 'fontSize' | 'arrow' | 'arrowSize'>

/**
 * What stands at `tip`, towards `back` along the line: an arrowhead, a slanted tick, a dot or nothing, as filled
 * corners.
 */
export function heads(tip: Vec2, back: Vec2, style: HeadStyle): Vec2[][] {
  const length = style.arrowSize ?? style.fontSize * 0.7
  if (style.arrow === 'none' || !(length > 0)) return []
  const at = (along: number, across: number) => ({ x: tip.x + back.x * along - back.y * across, y: tip.y + back.y * along + back.x * across })
  if (style.arrow === 'dot') {
    // As wide as the arrow size, as the `_DOT` block of other CAD programs is.
    const radius = length / 2
    return [Array.from({ length: 12 }, (_, index) => {
      const angle = (index * Math.PI) / 6
      return at(Math.cos(angle) * radius, Math.sin(angle) * radius)
    })]
  }
  if (style.arrow === 'tick') {
    // Half its length either way at 45 degrees to the line, and a tenth as thick.
    const half = length / (2 * Math.SQRT2)
    const thick = length / (20 * Math.SQRT2)
    return [[at(-half - thick, -half + thick), at(-half + thick, -half - thick), at(half + thick, half - thick), at(half - thick, half + thick)]]
  }
  const side = (length * 0.18) / 0.7
  return [[tip, at(length, side), at(length, -side)]]
}

/** A filled shape of `heads` as triangles, for formats that fill no more than that. */
export const triangles = (corners: readonly Vec2[]): [Vec2, Vec2, Vec2][] =>
  corners.slice(2).map((corner, index) => [corners[0], corners[index + 1], corner])

/** Text lifted off a dimension line that runs `along` through `middle`. */
function placeText(middle: Vec2, along: Vec2, style: { fontSize: number; textGap?: number }, rotation = 0): { textAt: Vec2; textAngle: number } {
  let textAngle = (Math.atan2(along.y, along.x) * 180) / Math.PI
  if (textAngle >= 90) textAngle -= 180
  if (textAngle < -90) textAngle += 180
  // Readable as seen on the canvas, where the element's own turn is added.
  const seen = ((((textAngle + rotation + 90) % 360) + 360) % 360) - 90
  if (seen >= 90) textAngle = textAngle > 0 ? textAngle - 180 : textAngle + 180
  const radians = (textAngle * Math.PI) / 180
  const lift = style.textGap ?? style.fontSize * 0.3
  return { textAt: { x: middle.x + Math.sin(radians) * lift, y: middle.y - Math.cos(radians) * lift }, textAngle }
}

function getRadiusGeometry(element: DimensionShape): PlainGeometry {
  const { from: center, to, style } = element
  const value = Math.hypot(to.x - center.x, to.y - center.y)
  const along = value > 0 ? { x: (to.x - center.x) / value, y: (to.y - center.y) / value } : { x: 1, y: 0 }
  return {
    value,
    text: element.text ?? dimensionText(value, element.precision, element.style, 'R'),
    line: [center, to],
    arc: null,
    extensions: [],
    arrows: value > 0 ? heads(to, { x: -along.x, y: -along.y }, style) : [],
    ...placeText({ x: (center.x + to.x) / 2, y: (center.y + to.y) / 2 }, along, style, element.rotation),
  }
}

/** Through the centre `from`, from one side of the circle to `to`. */
function getDiameterGeometry(element: DimensionShape): PlainGeometry {
  const { from: center, to, style } = element
  const radius = Math.hypot(to.x - center.x, to.y - center.y)
  const along = radius > 0 ? { x: (to.x - center.x) / radius, y: (to.y - center.y) / radius } : { x: 1, y: 0 }
  const across = { x: 2 * center.x - to.x, y: 2 * center.y - to.y }
  return {
    value: radius * 2,
    text: element.text ?? dimensionText(radius * 2, element.precision, style, '⌀'),
    line: [across, to],
    arc: null,
    extensions: [],
    arrows: radius > 0 ? [...heads(to, { x: -along.x, y: -along.y }, style), ...heads(across, along, style)] : [],
    ...placeText({ x: (center.x + to.x) / 2, y: (center.y + to.y) / 2 }, along, style, element.rotation),
  }
}

/** How far `from` is from the datum `vertex`, across or up, at the end `to` of its line. */
function getOrdinateGeometry(element: DimensionShape): PlainGeometry {
  const { from, to, style } = element
  const datum = element.vertex ?? { x: 0, y: 0 }
  // y goes down on the canvas and up as it is read.
  const signed = element.axis === 'vertical' ? datum.y - from.y : from.x - datum.x
  const value = ORDINATE_IS_ABSOLUTE ? Math.abs(signed) : signed
  const text = element.text ?? dimensionText(value, element.precision, style)
  // The number stands along the other axis than the one it measures: upright for a distance across, level for one up.
  const upright = element.axis !== 'vertical'
  const run = upright ? to.y - from.y : to.x - from.x
  const way = Math.sign(run) || (upright ? -1 : 1)
  const out = upright ? { x: 0, y: way } : { x: way, y: 0 }
  // It starts a little off the point, and where the end is off its axis it has a short leg along it at each end.
  const off = Math.min(style.extensionOffset ?? style.fontSize * 0.15, Math.abs(run))
  const start = { x: from.x + out.x * off, y: from.y + out.y * off }
  const bent = Math.abs(upright ? to.x - from.x : to.y - from.y) > 1e-9
  const leg = Math.min(ORDINATE_JOG * (style.arrowSize ?? style.fontSize * 0.7), (Math.abs(run) - off) / 3)
  const path = bent
    ? [start, { x: start.x + out.x * leg, y: start.y + out.y * leg }, { x: to.x - out.x * leg, y: to.y - out.y * leg }, to]
    : [start, to]
  // Past the end of the line, its middle level with it.
  const reach = estimateTextWidth(text, style.fontSize) / 2 + (style.textGap ?? style.fontSize * 0.3)
  return {
    value,
    text,
    line: null,
    arc: null,
    extensions: path.slice(1).map((point, index) => [path[index], point] as const),
    arrows: [],
    // The text's baseline is below its middle, half a capital's height.
    ...placeText(
      { x: to.x + out.x * reach, y: to.y + out.y * reach },
      upright ? { x: 0, y: -1 } : { x: 1, y: 0 },
      { ...style, textGap: -style.fontSize * 0.36 },
      element.rotation,
    ),
  }
}

function getAngularGeometry(element: DimensionShape): PlainGeometry {
  const { from, to, style } = element
  const vertex = element.vertex ?? from
  const size = style.fontSize
  const radius = Math.abs(element.offset)
  const first = Math.atan2(from.y - vertex.y, from.x - vertex.x)
  const second = Math.atan2(to.y - vertex.y, to.x - vertex.x)
  // The short way round from the first direction to the second.
  const sweep = Math.atan2(Math.sin(second - first), Math.cos(second - first))
  const value = (Math.abs(sweep) * 180) / Math.PI
  const arc = radius > 0 && value > 0 ? { center: vertex, radius, startAngle: first, sweep } : null
  const at = (angle: number, distance: number) => ({
    x: vertex.x + Math.cos(angle) * distance,
    y: vertex.y + Math.sin(angle) * distance,
  })

  // Extension lines only where the arc lies beyond the point given.
  const extensions = ([[from, first], [to, second]] as const).flatMap(([point, angle]) => {
    const reach = Math.hypot(point.x - vertex.x, point.y - vertex.y)
    const gap = style.extensionOffset ?? size * 0.15
    return radius > reach + gap
      ? [[at(angle, reach + gap), at(angle, radius + (style.extensionBeyond ?? size * 0.25))] as const]
      : []
  })
  const turn = Math.sign(sweep)
  const tangent = (angle: number, hand: number) => ({ x: -Math.sin(angle) * hand, y: Math.cos(angle) * hand })
  const middle = first + sweep / 2

  return {
    value,
    text: element.text ?? `${formatDimensionValue(value, element.precision)}°`,
    line: null,
    arc,
    extensions,
    arrows: arc
      ? [...heads(at(first, radius), tangent(first, turn), style), ...heads(at(second, radius), tangent(second, -turn), style)]
      : [],
    ...placeText(at(middle, radius), tangent(middle, 1), style, element.rotation),
  }
}

/** Points that hold everything the dimension draws apart from its text, for its box. */
export function getDimensionExtent(
  element: Pick<DimensionElement, 'kind' | 'axis' | 'vertex' | 'from' | 'to' | 'offset'>,
): Vec2[] {
  const { kind, from, to } = element
  if (kind === 'radius' || kind === 'ordinate') return [from, to]
  if (kind === 'diameter') return [to, { x: 2 * from.x - to.x, y: 2 * from.y - to.y }]
  if (kind !== 'angular') return [from, to, ...getDimensionLine(element)]
  const vertex = element.vertex ?? from
  const radius = Math.abs(element.offset)
  const first = Math.atan2(from.y - vertex.y, from.x - vertex.x)
  const second = Math.atan2(to.y - vertex.y, to.x - vertex.x)
  const sweep = Math.atan2(Math.sin(second - first), Math.cos(second - first))
  if (!(radius > 0) || sweep === 0) return [vertex, from, to]
  const box = getArcBounds({ center: vertex, radius, startAngle: first, sweep })
  return [vertex, from, to, { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }]
}

/**
 * A measured length as a dimension writes it: times the style's factor, between its prefix and suffix. `usual` stands
 * in front where no prefix is given.
 */
export function dimensionText(
  value: number,
  precision: number | undefined,
  style: { factor?: number; prefix?: string; suffix?: string },
  usual = '',
): string {
  return `${style.prefix || usual}${formatDimensionValue(value * (style.factor ?? 1), precision)}${style.suffix ?? ''}`
}

/**
 * How many decimals a tolerance is written with: what it says, or else as many as show both of its differences, and no
 * fewer than the value's.
 */
export function tolerancePlaces({ upper, lower, precision }: Tolerance, usual = 2): number {
  if (precision !== undefined) return precision
  const needed = (difference: number) => {
    let places = 0
    while (places < 8 && Math.abs(Number(difference.toFixed(places)) - difference) > 1e-9) places += 1
    return places
  }
  return Math.min(8, Math.max(usual, needed(upper), needed(lower)))
}

/** The words of a toleranced value: the value, and what goes with it in one of three ways. */
export function toleranceWords(
  value: number,
  precision: number | undefined,
  style: { prefix?: string; suffix?: string },
  tolerance: Tolerance,
  usual = '',
): { main: string; both?: string; lines?: [string, string]; limits?: [string, string] } {
  const places = tolerancePlaces(tolerance, precision)
  const front = style.prefix || usual
  const suffix = style.suffix ?? ''
  const main = `${front}${formatDimensionValue(value, precision)}${suffix}`
  if (tolerance.limits) {
    const limit = (number: number) => `${front}${formatDimensionValue(number, places)}${suffix}`
    return { main, limits: [limit(value + tolerance.upper), limit(value - tolerance.lower)] }
  }
  const before = TOLERANCE_TAKES_PREFIX ? (style.prefix ?? '') : ''
  const difference = (sign: string, number: number) => {
    const written = formatDimensionValue(number, places)
    return `${before}${written === '0' ? '' : sign}${written}${suffix}`
  }
  // One line for both only where they are the same, not merely written the same.
  if (tolerance.upper === tolerance.lower) return { main, both: `${main}±${difference('', tolerance.upper)}` }
  return { main, lines: [difference('+', tolerance.upper), difference('-', tolerance.lower)] }
}

/** Up to `precision` decimals (2 unless given), without trailing zeros. */
export function formatDimensionValue(value: number, precision = 2): string {
  const places = Number.isFinite(precision) ? Math.min(8, Math.max(0, Math.round(precision))) : 2
  return String(Number(value.toFixed(places)))
}
