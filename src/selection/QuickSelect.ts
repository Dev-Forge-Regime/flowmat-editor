import { measureElement } from '../edit/Measure'
import type { BlockDefinition } from '../model/Block'
import type { EditorElement, EditorElementType } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

export type QuickProperty = 'color' | 'text' | 'block' | 'length' | 'area'
export type QuickOperator = 'equals' | 'differs' | 'contains' | 'greater' | 'less'

export interface QuickCondition {
  /** Any type when left out. */
  type?: EditorElementType
  /** Any layer when left out; null for no layer. */
  layerId?: string | null
  /** With `operator` and `value`, one thing more the element has to say. */
  property?: QuickProperty
  operator?: QuickOperator
  value?: string
}

/** What an element says for a property, or null when it has none. */
function said(element: EditorElement, property: QuickProperty, blocks?: readonly BlockDefinition[]): string | number | null {
  switch (property) {
    case 'color': {
      if (element.type === 'group' || element.type === 'insert') return null
      return 'stroke' in element.style ? element.style.stroke : element.style.color
    }
    case 'text':
      if (element.type === 'table') return element.cells.map((cell) => cell.text).join('\n')
      if (element.type === 'insert') return element.attributes ? Object.values(element.attributes).join('\n') : null
      return 'text' in element ? (element.text ?? null) : null
    case 'block':
      return element.type === 'insert' ? (blocks?.find((block) => block.id === element.blockId)?.name ?? null) : null
    case 'length':
    case 'area':
      return measureElement(element)?.[property] ?? null
  }
}

/**
 * QSELECT: the ids of the candidates that meet the condition. Give as candidates what may be selected, with their layers'
 * looks applied, so that hidden and locked things stay out. A number is compared as a number; `contains` ignores case.
 */
export function quickSelect(
  candidates: readonly EditorElement[],
  condition: QuickCondition,
  blocks?: readonly BlockDefinition[],
): ElementId[] {
  const { type, layerId, property, operator = 'equals', value = '' } = condition
  return candidates
    .filter((element) => {
      if (type !== undefined && element.type !== type) return false
      if (layerId !== undefined && (element.layerId ?? null) !== layerId) return false
      if (property === undefined) return true
      const own = said(element, property, blocks)
      if (own === null) return false
      if (typeof own === 'number') {
        const wanted = value.trim() === '' ? Number.NaN : Number(value)
        const same = Math.abs(own - wanted) <= 1e-6 * Math.max(1, Math.abs(wanted))
        if (!Number.isFinite(wanted)) return false
        return operator === 'greater' ? own > wanted && !same : operator === 'less' ? own < wanted && !same : operator === 'differs' ? !same : operator === 'equals' && same
      }
      const [mine, wanted] = [own.toLowerCase(), value.toLowerCase()]
      return operator === 'contains' ? mine.includes(wanted) : operator === 'equals' ? mine === wanted : operator === 'differs' && mine !== wanted
    })
    .map((element) => element.id)
}
