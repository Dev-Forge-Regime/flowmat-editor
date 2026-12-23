import { boxFromPoints } from '../geometry/Box2'
import type { Vec2 } from '../geometry/Vec2'
import type { ByLayer, DimensionStyle, LeaderElement } from '../model/EditorElement'
import { DEFAULT_DIMENSION_STYLE } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { createBaseElement } from './elementDefaults'

export interface CreateLeaderElementInput {
  id: ElementId
  /** In canvas coordinates, the arrow's tip first; at least two. */
  points: readonly Vec2[]
  /** The note; `\n` starts a new line. */
  text?: string
  arrow?: LeaderElement['arrow']
  opacity?: number
  parentId?: ElementId | null
  locked?: boolean
  hidden?: boolean
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  style?: Partial<DimensionStyle>
}

export function createLeaderElement(input: CreateLeaderElementInput): LeaderElement {
  if (input.points.length < 2) throw new Error('A leader needs at least two points.')
  const box = boxFromPoints(input.points)
  return {
    ...createBaseElement({ ...input, x: box.x, y: box.y, width: box.width, height: box.height }),
    type: 'leader',
    points: input.points.map(({ x, y }) => ({ x: x - box.x, y: y - box.y })),
    ...(input.text === undefined || input.text.trim() === '' ? null : { text: input.text }),
    ...(input.arrow === undefined ? null : { arrow: input.arrow }),
    style: { ...DEFAULT_DIMENSION_STYLE, ...input.style },
  }
}
