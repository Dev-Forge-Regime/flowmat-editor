import { boxFromPoints } from '../geometry/Box2'
import type { Vec2 } from '../geometry/Vec2'
import type { ByLayer, ConstructionLineElement, LineStyle, PointElement } from '../model/EditorElement'
import { DEFAULT_LINE_STYLE } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { createBaseElement } from './elementDefaults'

interface Common {
  id: ElementId
  opacity?: number
  parentId?: ElementId | null
  locked?: boolean
  hidden?: boolean
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  style?: Partial<LineStyle>
}

const styled = (style: Partial<LineStyle> | undefined): LineStyle => ({ ...DEFAULT_LINE_STYLE, ...style })

export interface CreatePointElementInput extends Common {
  /** In canvas coordinates. */
  at: Vec2
}

export function createPointElement(input: CreatePointElementInput): PointElement {
  return {
    ...createBaseElement({ ...input, x: input.at.x, y: input.at.y, width: 0, height: 0 }),
    type: 'point',
    style: styled(input.style),
  }
}

export interface CreateConstructionLineInput extends Common {
  /** `xline` runs both ways from `base`; `ray` only towards `through`. */
  type: ConstructionLineElement['type']
  /** In canvas coordinates. */
  base: Vec2
  /** Another point the line goes through: it says the direction. */
  through: Vec2
}

export function createConstructionLine(input: CreateConstructionLineInput): ConstructionLineElement {
  const { base, through } = input
  if (base.x === through.x && base.y === through.y) throw new Error('A construction line needs two different points.')
  const box = boxFromPoints([base, through])
  const local = ({ x, y }: Vec2) => ({ x: x - box.x, y: y - box.y })
  return {
    ...createBaseElement({ ...input, x: box.x, y: box.y, width: box.width, height: box.height }),
    type: input.type,
    points: [local(base), local(through)],
    style: styled(input.style),
  }
}
