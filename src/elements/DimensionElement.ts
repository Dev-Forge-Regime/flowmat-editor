import { boxFromPoints } from '../geometry/Box2'
import { getDimensionLine } from '../geometry/Dimension'
import type { Vec2 } from '../geometry/Vec2'
import type { ByLayer, DimensionElement, DimensionStyle } from '../model/EditorElement'
import { DEFAULT_DIMENSION_STYLE } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { createBaseElement } from './elementDefaults'

export interface CreateDimensionElementInput {
  id: ElementId
  /** The measured points, in canvas coordinates. */
  from: Vec2
  to: Vec2
  /** How far the dimension line stands from `from`. */
  offset: number
  kind?: DimensionElement['kind']
  /** For a linear dimension. Left out, the longer of the two directions is measured. */
  axis?: DimensionElement['axis']
  text?: string
  precision?: number
  opacity?: number
  parentId?: ElementId | null
  locked?: boolean
  hidden?: boolean
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  style?: Partial<DimensionStyle>
}

export function createDimensionElement(input: CreateDimensionElementInput): DimensionElement {
  const kind = input.kind ?? 'aligned'
  const axis = input.axis ?? (Math.abs(input.to.x - input.from.x) >= Math.abs(input.to.y - input.from.y) ? 'horizontal' : 'vertical')
  const measured = { kind, axis, from: input.from, to: input.to, offset: input.offset }
  const bounds = boxFromPoints([input.from, input.to, ...getDimensionLine(measured)])

  return {
    ...createBaseElement({ ...input, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }),
    type: 'dimension',
    kind,
    ...(kind === 'linear' ? { axis } : null),
    from: { x: input.from.x - bounds.x, y: input.from.y - bounds.y },
    to: { x: input.to.x - bounds.x, y: input.to.y - bounds.y },
    offset: input.offset,
    ...(input.text === undefined ? null : { text: input.text }),
    ...(input.precision === undefined ? null : { precision: input.precision }),
    style: { ...DEFAULT_DIMENSION_STYLE, ...input.style },
  }
}
