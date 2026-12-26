import { boxFromPoints } from '../geometry/Box2'
import type { Vec2 } from '../geometry/Vec2'
import { DEFAULT_LINE_STYLE, type ByLayer, type LineStyle, type WipeoutElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { createBaseElement } from './elementDefaults'

export interface CreateWipeoutElementInput {
  id: ElementId
  /** The corners of the area to hide, in canvas coordinates; at least three. */
  points: readonly Vec2[]
  /** Whether the outline is drawn. */
  frame?: boolean
  opacity?: number
  parentId?: ElementId | null
  locked?: boolean
  hidden?: boolean
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  style?: Partial<LineStyle>
}

export function createWipeoutElement(input: CreateWipeoutElementInput): WipeoutElement {
  if (input.points.length < 3) throw new Error('A wipeout needs at least 3 points.')
  const box = boxFromPoints(input.points)
  return {
    ...createBaseElement({ ...input, x: box.x, y: box.y, width: box.width, height: box.height }),
    type: 'wipeout',
    points: input.points.map(({ x, y }) => ({ x: x - box.x, y: y - box.y })),
    ...(input.frame === undefined ? null : { frame: input.frame }),
    style: { ...DEFAULT_LINE_STYLE, ...input.style },
  }
}
