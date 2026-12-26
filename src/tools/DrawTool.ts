import { splinePoints } from '../geometry/Spline'
import { createConstructionLine, createPointElement } from '../elements/ConstructionElements'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLeaderElement } from '../elements/LeaderElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createArcElement, createPolylineElement, createSplineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { createWipeoutElement } from '../elements/WipeoutElement'
import { arcFromBulge, type PolylineVertex } from '../geometry/Arc'
import { normalizeBox } from '../geometry/Box2'
import { unitVector } from '../geometry/Direction'
import { ellipseBase, ellipsePoint, ellipseStep, ellipseThrough, type EllipseStep, type EllipseWay } from './EllipseDraw'
import type { Vec2 } from '../geometry/Vec2'
import { parseLength, parsePointInput } from '../input/PointInput'
import type { LengthUnit } from '../model/EditorDocument'
import type { ByLayer, EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

export type DrawShape = 'polyline' | 'arc' | 'circle' | 'polygon' | 'rectangle' | 'ellipse' | 'text' | 'leader' | 'xline' | 'ray' | 'point' | 'spline' | 'wipeout'

export interface DrawState {
  shape: DrawShape
  points: readonly PolylineVertex[]
  /** Polyline only: the next segment is an arc that leaves along the last one. */
  arcMode: boolean
  /** Ellipse only: how it is being said; a full one by its axis' ends as usual. */
  ellipse?: EllipseWay
}

/** What the tool waits for. */
export type DrawStep =
  | 'first-point'
  | 'next-point'
  | 'arc-end'
  | 'through'
  | 'end'
  | 'center'
  | 'radius'
  | 'opposite-corner'
  | 'text-position'
  | 'text'
  | 'arrow-tip'
  | 'leader-next'
  | 'xline-base'
  | 'ray-start'
  | 'through-point'
  | 'point-position'
  | 'fit-first'
  | 'fit-next'
  | 'wipeout-first'
  | 'wipeout-next'
  | EllipseStep

export interface DrawOptions {
  /** The id and place of the element to make. */
  id: ElementId
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  /** Sides of a polygon. */
  sides?: number
  /** Of text and leaders, in drawing units. */
  fontSize?: number
  /** Whether a wipeout made now draws its outline. */
  frame?: boolean
}

export interface DrawResult {
  state: DrawState
  /** The finished element, when this input finished one. */
  element: EditorElement | null
}

export function startDraw(shape: DrawShape): DrawState {
  return { shape, points: [], arcMode: false }
}

const wayOf = (state: DrawState): EllipseWay => state.ellipse ?? { byCenter: false, arc: false }

/** The point that relative input, a typed distance and ORTHO are measured from. */
export function drawBase(state: DrawState): Vec2 | undefined {
  return state.shape === 'ellipse' ? ellipseBase(state.points, wayOf(state)) : state.points[state.points.length - 1]
}

export function getDrawStep(state: DrawState): DrawStep {
  const { shape, points, arcMode } = state
  const first = points.length === 0
  switch (shape) {
    case 'polyline':
      return first ? 'first-point' : arcMode ? 'arc-end' : 'next-point'
    case 'arc':
      return first ? 'first-point' : points.length === 1 ? 'through' : 'end'
    case 'circle':
    case 'polygon':
      return first ? 'center' : 'radius'
    case 'rectangle':
      return first ? 'first-point' : 'opposite-corner'
    case 'text':
      return first ? 'text-position' : 'text'
    case 'leader':
      return first ? 'arrow-tip' : 'leader-next'
    case 'xline':
    case 'ray':
      return first ? (shape === 'xline' ? 'xline-base' : 'ray-start') : 'through-point'
    case 'point':
      return 'point-position'
    case 'spline':
      return first ? 'fit-first' : 'fit-next'
    case 'wipeout':
      return first ? 'wipeout-first' : 'wipeout-next'
    case 'ellipse':
      return ellipseStep(points, wayOf(state))
  }
}

export function drawAt(state: DrawState, point: Vec2, options: DrawOptions): DrawResult {
  const { shape, points } = state
  const last = points[points.length - 1]
  const more = { state: { ...state, points: [...points, { x: point.x, y: point.y }] }, element: null }
  if (shape === 'text') return { state: { ...state, points: [point] }, element: null }
  if (shape === 'point') return { state, element: createPointElement({ ...place(options), at: point }) }
  if (shape === 'ellipse') return ellipseAt(state, point, options)
  if (!last) return more
  // A point on top of the previous one gives nothing to draw.
  if (last.x === point.x && last.y === point.y) return { state, element: null }

  if (shape === 'polyline') {
    const bulge = state.arcMode ? tangentBulge(points, point) : 0
    return {
      state: { ...state, points: [...points.slice(0, -1), bulge ? { ...last, bulge } : last, { x: point.x, y: point.y }] },
      element: null,
    }
  }
  // Lines through the same base, one for each further point, until ended.
  if (shape === 'xline' || shape === 'ray') {
    return { state, element: createConstructionLine({ ...place(options), type: shape, base: last, through: point }) }
  }
  // A leader goes on until it is ended.
  if (shape === 'leader' || shape === 'spline' || shape === 'wipeout' || (shape === 'arc' && points.length === 1)) return more

  const element = build(state, point, options)
  return element ? { state: startDraw(shape), element } : { state, element: null }
}

function ellipseAt(state: DrawState, point: Vec2, options: DrawOptions): DrawResult {
  const way = wayOf(state)
  const points = [...state.points, { x: point.x, y: point.y }]
  const base = drawBase(state)
  // An axis of no length, or a half-axis or angle from nowhere, is not taken.
  if (base && base.x === point.x && base.y === point.y) return { state, element: null }
  if (points.length < (way.arc ? 5 : 3)) return { state: { ...state, points }, element: null }
  const element = ellipseThrough(points, way, place(options))
  // The way of saying it stays for the next one.
  return element ? { state: { ...startDraw('ellipse'), ellipse: way }, element } : { state, element: null }
}

/** Ends a polyline, closed or not, or a leader's line. Null element when it has no segment yet. */
export function drawFinish(state: DrawState, options: DrawOptions, close = false): DrawResult {
  const { points } = state
  if (state.shape === 'leader') {
    return { state: startDraw('leader'), element: points.length < 2 ? null : leaderThrough(points, options) }
  }
  if (state.shape === 'spline') {
    return { state: startDraw('spline'), element: splineThrough(points, options, close && points.length > 2) }
  }
  // Its outline is always closed.
  if (state.shape === 'wipeout') return { state: startDraw('wipeout'), element: wipeoutOver(points, options) }
  if (state.shape !== 'polyline') return { state: startDraw(state.shape), element: null }
  if (points.length < 2) return { state: startDraw('polyline'), element: null }
  let closed = close && points.length > 2
  let vertices = points
  // Closing with an arc bends the closing segment.
  if (closed && state.arcMode) {
    const bulge = tangentBulge(points, points[0])
    if (bulge) vertices = [...points.slice(0, -1), { ...points[points.length - 1], bulge }]
  }
  // A two-point outline can be closed only if an arc gives it an inside.
  if (close && points.length === 2 && points[0].bulge) closed = true
  return {
    state: startDraw('polyline'),
    element: createPolylineElement({ ...place(options), points: vertices, closed }),
  }
}

/**
 * Typed input. For a polyline, `a` and `l` switch between arcs and lines and `c` closes it; a circle or polygon takes a
 * radius; text takes its words. Anything else is read as a point. Null when it is not understood.
 */
export function drawTyped(
  state: DrawState,
  input: string,
  options: DrawOptions,
  cursor?: Vec2,
  units?: LengthUnit,
): DrawResult | null {
  const step = getDrawStep(state)
  if (step === 'text') {
    if (input.trim() === '') return null
    return { state: startDraw('text'), element: build(state, state.points[0], options, input) }
  }

  const word = input.trim().toLowerCase()
  if (state.shape === 'ellipse') {
    const way = wayOf(state)
    // Said before the first point; said again, taken back.
    if (state.points.length === 0 && (word === 'c' || word === 'a')) {
      const next = word === 'c' ? { ...way, byCenter: !way.byCenter } : { ...way, arc: !way.arc }
      return { state: { ...state, ellipse: next }, element: null }
    }
    const at = ellipsePoint(input, state.points, way, cursor, units)
    return at ? drawAt(state, at, options) : null
  }
  if (state.shape === 'polyline' && state.points.length > 0) {
    if (word === 'a' || word === 'l') return { state: { ...state, arcMode: word === 'a' }, element: null }
    if (word === 'c') return state.points.length > 2 || state.points[0].bulge ? drawFinish(state, options, true) : null
  }
  if ((state.shape === 'spline' || state.shape === 'wipeout') && word === 'c') return state.points.length > 2 ? drawFinish(state, options, true) : null
  if (step === 'radius') {
    const radius = parseLength(input, units)
    if (radius !== null) {
      const [center] = state.points
      return radius > 0 ? drawAt(state, { x: center.x, y: center.y - radius }, options) : null
    }
  }
  const point = parsePointInput(input, { from: state.points[state.points.length - 1], cursor, units })
  return point ? drawAt(state, point, options) : null
}

/** What would be drawn with the next point at `cursor`. */
export function drawPreview(state: DrawState, cursor: Vec2, options: DrawOptions): EditorElement | null {
  const { shape, points } = state
  if (points.length === 0 || shape === 'text' || shape === 'point') return null
  if (shape === 'xline' || shape === 'ray') {
    const [base] = points
    return base.x === cursor.x && base.y === cursor.y ? null : createConstructionLine({ ...place(options), type: shape, base, through: cursor })
  }
  if (shape === 'polyline') {
    const next = drawAt(state, cursor, options).state.points
    return next.length < 2 ? null : createPolylineElement({ ...place(options), points: next })
  }
  if (shape === 'spline') return splineThrough([...points, cursor], options, false)
  if (shape === 'ellipse') {
    const way = wayOf(state)
    if (points.length === 1) {
      // The axis so far; about the centre it goes both ways.
      const [first] = points
      const from = way.byCenter ? { x: 2 * first.x - cursor.x, y: 2 * first.y - cursor.y } : first
      return from.x === cursor.x && from.y === cursor.y ? null : createPolylineElement({ ...place(options), points: [from, cursor] })
    }
    // While the arc's start is chosen, the whole ellipse shows where it can be.
    const known = points.length === 3 ? [...points] : [...points, cursor]
    return ellipseThrough(known, way, place(options))
  }
  if (shape === 'wipeout') {
    return wipeoutOver([...points, cursor], options) ?? createPolylineElement({ ...place(options), points: [points[0], cursor] })
  }
  if (shape === 'leader') {
    const last = points[points.length - 1]
    const next = last.x === cursor.x && last.y === cursor.y ? points : [...points, cursor]
    return next.length < 2 ? null : leaderThrough(next, options)
  }
  if (shape === 'arc' && points.length === 1) {
    return createPolylineElement({ ...place(options), points: [points[0], cursor] })
  }
  return build(state, cursor, options)
}

function place({ id, order, layerId, byLayer }: DrawOptions) {
  return { id, order, layerId, byLayer }
}

/** The curve through the points, or null while they are too few. */
function splineThrough(points: readonly Vec2[], options: DrawOptions, closed: boolean): EditorElement | null {
  const fit = points.map(({ x, y }) => ({ x, y }))
  const spline = { degree: 3, fit }
  return splinePoints(spline, closed) ? createSplineElement({ ...place(options), closed, spline, style: OUTLINE }) : null
}

/** The area within the points, or null while they enclose none. */
function wipeoutOver(points: readonly Vec2[], options: DrawOptions): EditorElement | null {
  const [first] = points
  const second = points.find((point) => point.x !== first.x || point.y !== first.y)
  // All on one line, there is nothing to hide.
  const inside = second && points.some((point) => (second.x - first.x) * (point.y - first.y) !== (second.y - first.y) * (point.x - first.x))
  return inside ? createWipeoutElement({ ...place(options), points, frame: options.frame }) : null
}

/** A leader without its note yet. */
function leaderThrough(points: readonly Vec2[], options: DrawOptions): EditorElement {
  const { fontSize } = options
  return createLeaderElement({
    ...place(options),
    points,
    ...(fontSize !== undefined && fontSize > 0 ? { style: { fontSize } } : null),
  })
}

/** Drafting shapes are outlines. */
const OUTLINE = { fill: 'none' }

function build(state: DrawState, point: Vec2, options: DrawOptions, words = ''): EditorElement | null {
  const [first, second] = state.points
  if (!first) return null
  const base = place(options)
  const radius = Math.hypot(point.x - first.x, point.y - first.y)

  switch (state.shape) {
    case 'arc':
      return second ? createArcElement({ ...base, start: first, through: second, end: point }) : null
    case 'circle':
      return radius > 0
        ? createEllipseElement({ ...base, x: first.x - radius, y: first.y - radius, width: radius * 2, height: radius * 2, style: OUTLINE })
        : null
    case 'polygon': {
      const sides = Math.min(360, Math.max(3, Math.round(options.sides ?? 6) || 6))
      if (!(radius > 0)) return null
      const start = (Math.atan2(point.y - first.y, point.x - first.x) * 180) / Math.PI
      const vertices = Array.from({ length: sides }, (_, index) => {
        const direction = unitVector(start + (index * 360) / sides)
        return { x: first.x + direction.x * radius, y: first.y + direction.y * radius }
      })
      return createPolygonElement({ ...base, points: vertices, style: OUTLINE })
    }
    case 'rectangle': {
      const box = normalizeBox({ x: first.x, y: first.y, width: point.x - first.x, height: point.y - first.y })
      return box.width > 0 && box.height > 0 ? createRectangleElement({ ...base, ...box, style: OUTLINE }) : null
    }
    case 'text': {
      const fontSize = options.fontSize !== undefined && options.fontSize > 0 ? options.fontSize : 14
      // The point given is where the baseline starts.
      return createTextElement({
        ...base,
        x: first.x,
        y: first.y - fontSize,
        width: Math.max(fontSize, Array.from(words).length * fontSize * 0.6),
        height: fontSize * 1.3,
        text: words,
        style: { fontSize },
      })
    }
    default:
      return null
  }
}

/** The bulge of an arc from the last vertex to `to` that leaves along the segment before it (east at the start). */
function tangentBulge(points: readonly PolylineVertex[], to: Vec2): number {
  const from = points[points.length - 1]
  const before = points[points.length - 2]
  let tangent = { x: 1, y: 0 }
  if (before) {
    const arc = arcFromBulge(before, from, before.bulge)
    if (arc) {
      const end = arc.startAngle + arc.sweep
      const way = Math.sign(arc.sweep)
      tangent = { x: -Math.sin(end) * way, y: Math.cos(end) * way }
    } else {
      tangent = { x: from.x - before.x, y: from.y - before.y }
    }
  }
  const chord = { x: to.x - from.x, y: to.y - from.y }
  const cross = tangent.x * chord.y - tangent.y * chord.x
  const between = Math.atan2(Math.abs(cross), tangent.x * chord.x + tangent.y * chord.y)
  // Straight back along the tangent has no arc.
  if (between > Math.PI - 1e-9) return 0
  // With y down, a negative cross turns counterclockwise on screen, which is a positive bulge.
  return (cross < 0 ? 1 : -1) * Math.tan(between / 2)
}
