import { bulgeThrough, getPolylineBounds, type PolylineVertex } from '../geometry/Arc'
import { mapSpline, splinePoints } from '../geometry/Spline'
import type { Vec2 } from '../geometry/Vec2'
import type { ByLayer, PolylineElement, ShapeStyle, SplineDefinition } from '../model/EditorElement'
import { DEFAULT_SHAPE_STYLE } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { createBaseElement } from './elementDefaults'

export interface CreatePolylineElementInput {
  id: ElementId
  /** Vertices in canvas coordinates; `bulge` makes the segment after a vertex an arc. */
  points: readonly PolylineVertex[]
  closed?: boolean
  rotation?: number
  opacity?: number
  parentId?: ElementId | null
  locked?: boolean
  hidden?: boolean
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  /** Not filled unless a fill is given. */
  style?: Partial<ShapeStyle>
}

export function createPolylineElement(input: CreatePolylineElementInput): PolylineElement {
  const closed = input.closed ?? false
  const bounds = getPolylineBounds(input.points, closed)

  return {
    ...createBaseElement({ ...input, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }),
    type: 'polyline',
    points: input.points.map((point) => ({ ...point, x: point.x - bounds.x, y: point.y - bounds.y })),
    closed,
    style: { ...DEFAULT_SHAPE_STYLE, fill: 'none', ...input.style },
  }
}

/** The arc from `start` through `through` to `end`, as a polyline of one segment. */
export function createArcElement(
  input: Omit<CreatePolylineElementInput, 'points' | 'closed'> & { start: Vec2; through: Vec2; end: Vec2 },
): PolylineElement {
  const { start, through, end, ...rest } = input
  return createPolylineElement({ ...rest, points: [{ ...start, bulge: bulgeThrough(start, through, end) }, end] })
}

/**
 * A spline, as a polyline that draws it and keeps what it is. `spline` is in canvas coordinates. Throws where it makes
 * no curve.
 */
export function createSplineElement(
  input: Omit<CreatePolylineElementInput, 'points'> & { spline: SplineDefinition },
): PolylineElement {
  const points = splinePoints(input.spline, input.closed ?? false)
  if (!points) throw new Error('These points and knots make no spline.')
  const element = createPolylineElement({ ...input, points })
  return { ...element, spline: mapSpline(input.spline, (point) => ({ x: point.x - element.x, y: point.y - element.y })) }
}
