import { createDimensionElement } from '../elements/DimensionElement'
import { getElementPath } from '../edit/Path'
import { arcContainsAngle, distanceToArc, getPolylineSegments, type PolylineSegment } from '../geometry/Arc'
import { crossLines } from '../geometry/Unbounded'
import type { Vec2 } from '../geometry/Vec2'
import type { DimensionAnchor, DimensionElement, DimensionStyle, EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

export interface DimensionToolState {
  kind: DimensionElement['kind']
  /** Measured points so far; for `angular`, the corner and a point along each line. */
  points: readonly Vec2[]
  /** The first line picked for an angle. */
  line: { start: Vec2; end: Vec2; pick: Vec2 } | null
  /** What each measured point can follow, in the order of `points`. */
  anchors?: readonly (DimensionAnchor | null)[]
}

/** What the tool waits for. */
export type DimensionStep = 'first-point' | 'second-point' | 'position' | 'circle' | 'first-line' | 'second-line'

export interface DimensionToolOptions {
  /** The id and look of the dimension to make. */
  id: ElementId
  order?: number
  layerId?: string | null
  style?: Partial<DimensionStyle>
  /** How near a line or circle a click has to be, in canvas units. */
  tolerance?: number
  /** What a measured point clicked now can follow; see `anchorAt`. */
  anchor?: DimensionAnchor | null
}

export function startDimension(kind: DimensionElement['kind']): DimensionToolState {
  return { kind, points: [], line: null }
}

export function getDimensionStep(state: DimensionToolState): DimensionStep {
  const { kind, points, line } = state
  if (kind === 'radius') return 'circle'
  if (kind === 'angular') return points.length > 0 ? 'position' : line ? 'second-line' : 'first-line'
  return points.length === 0 ? 'first-point' : points.length === 1 ? 'second-point' : 'position'
}

/**
 * A click. Returns the next state and, when it finishes one, the dimension. A click that finds nothing to pick changes
 * nothing.
 */
export function dimensionAt(
  state: DimensionToolState,
  elements: readonly EditorElement[],
  point: Vec2,
  options: DimensionToolOptions,
): { state: DimensionToolState; dimension: DimensionElement | null } {
  const unchanged = { state, dimension: null }
  const tolerance = options.tolerance ?? 6

  switch (getDimensionStep(state)) {
    case 'first-point':
      return { state: { ...state, points: [point], anchors: [options.anchor ?? null] }, dimension: null }
    case 'second-point': {
      const [first] = state.points
      if (first.x === point.x && first.y === point.y) return unchanged
      const anchors = [state.anchors?.[0] ?? null, options.anchor ?? null]
      return { state: { ...state, points: [first, point], anchors }, dimension: null }
    }
    case 'circle': {
      const found = nearestPiece(elements, point, tolerance, true)
      const arc = found?.arc
      if (!arc) return unchanged
      let angle = Math.atan2(point.y - arc.center.y, point.x - arc.center.x)
      if (!arcContainsAngle(arc, angle)) angle = arc.startAngle + arc.sweep / 2
      const to = { x: arc.center.x + arc.radius * Math.cos(angle), y: arc.center.y + arc.radius * Math.sin(angle) }
      // The centre of a circle is its `move-0` grip; `updateAnchoredDimensions` lets it go where there is no such circle.
      const anchors = { from: { elementId: found.elementId, grip: 'move-0' } }
      return { state, dimension: createDimensionElement({ ...look(options), kind: 'radius', from: arc.center, to, anchors }) }
    }
    case 'first-line': {
      const found = nearestPiece(elements, point, tolerance, false)
      return found
        ? { state: { ...state, line: { start: found.start, end: found.end, pick: point } }, dimension: null }
        : unchanged
    }
    case 'second-line': {
      const first = state.line!
      const second = nearestPiece(elements, point, tolerance, false)
      if (!second) return unchanged
      const vertex = crossLines(first.start, first.end, second.start, second.end)
      if (!vertex) return unchanged
      const along = [projectOnLine(first.start, first.end, first.pick), projectOnLine(second.start, second.end, point)]
      return { state: { ...state, points: [vertex, ...along] }, dimension: null }
    }
    case 'position': {
      const dimension = dimensionPreview(state, point, options)
      return dimension ? { state: startDimension(state.kind), dimension } : unchanged
    }
  }
}

/** The dimension as it would be with its position at the pointer; null before the position is being chosen. */
export function dimensionPreview(
  state: DimensionToolState,
  pointer: Vec2,
  options: DimensionToolOptions,
): DimensionElement | null {
  if (getDimensionStep(state) !== 'position') return null
  const { kind, points } = state

  if (kind === 'angular') {
    const [vertex, from, to] = points
    const offset = Math.hypot(pointer.x - vertex.x, pointer.y - vertex.y)
    return offset > 0 ? createDimensionElement({ ...look(options), kind, vertex, from, to, offset }) : null
  }

  const [from, to] = points
  const [start, end] = state.anchors ?? []
  const anchors = { ...(start ? { from: start } : null), ...(end ? { to: end } : null) }
  if (kind === 'linear') {
    // Pulled above or below the points it measures across; pulled to a side, up and down.
    const beyondX = Math.max(Math.min(from.x, to.x) - pointer.x, pointer.x - Math.max(from.x, to.x))
    const beyondY = Math.max(Math.min(from.y, to.y) - pointer.y, pointer.y - Math.max(from.y, to.y))
    const axis = beyondY >= beyondX ? 'horizontal' : 'vertical'
    const offset = axis === 'horizontal' ? from.y - pointer.y : pointer.x - from.x
    return createDimensionElement({ ...look(options), kind, axis, from, to, offset, anchors })
  }
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const offset = ((pointer.x - from.x) * (to.y - from.y) - (pointer.y - from.y) * (to.x - from.x)) / length
  return createDimensionElement({ ...look(options), kind: 'aligned', from, to, offset, anchors })
}

function look({ tolerance: _, anchor: __, ...rest }: DimensionToolOptions) {
  return rest
}

/** The point of the endless line nearest the pick. */
function projectOnLine(start: Vec2, end: Vec2, pick: Vec2): Vec2 {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const share = ((pick.x - start.x) * dx + (pick.y - start.y) * dy) / (dx * dx + dy * dy)
  return { x: start.x + dx * share, y: start.y + dy * share }
}

/** The nearest arc, or the nearest straight piece, of any visible outline. */
function nearestPiece(
  elements: readonly EditorElement[],
  point: Vec2,
  tolerance: number,
  wantArc: boolean,
): (PolylineSegment & { elementId: ElementId }) | null {
  let best: { piece: PolylineSegment & { elementId: ElementId }; distance: number } | null = null
  for (const element of elements) {
    const path = element.hidden ? null : getElementPath(element)
    if (!path) continue
    for (const piece of getPolylineSegments(path.points, path.closed)) {
      if (wantArc !== (piece.arc !== null)) continue
      const distance = piece.arc ? distanceToArc(point, piece.arc) : distanceToSegment(point, piece.start, piece.end)
      if (distance <= tolerance && (!best || distance < best.distance)) best = { piece: { ...piece, elementId: element.id }, distance }
    }
  }
  return best?.piece ?? null
}

function distanceToSegment(point: Vec2, start: Vec2, end: Vec2): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const squared = dx * dx + dy * dy
  const share = squared > 0 ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared)) : 0
  return Math.hypot(point.x - start.x - dx * share, point.y - start.y - dy * share)
}
