import { canHatch } from '../model/PaperSize'
import type { EditorElement } from '../model/EditorElement'

/**
 * MATCHPROP: the element with the looks of another: its layer and what follows it, colour, line type and width, opacity,
 * between closed shapes the fill and hatching, and between texts, dimensions or leaders the lettering. Its shape and place stay.
 * The element itself when nothing differs.
 */
export function matchProperties(source: EditorElement, target: EditorElement): EditorElement {
  if (source.id === target.id || source.type === 'group' || target.type === 'group') return target
  const next = { ...target } as Exclude<EditorElement, { type: 'group' }> & { layerId?: string | null }
  if (source.layerId === undefined) delete next.layerId
  else next.layerId = source.layerId
  // A block takes the layer only: what it draws has its own looks.
  if (source.type === 'insert' || next.type === 'insert') return same(target, next) ? target : next

  if (source.byLayer) next.byLayer = { ...source.byLayer }
  else delete next.byLayer
  next.opacity = source.opacity

  const from = source.style as unknown as Record<string, unknown>
  const style = { ...next.style } as unknown as Record<string, unknown>
  const color = source.type === 'text' ? source.style.color : source.style.stroke
  const copy = (key: string) => {
    if (from[key] === undefined) delete style[key]
    else style[key] = from[key]
  }
  copy('opacity')
  // A hatched area without an outline gives no colour, and takes none.
  if (color !== 'none') {
    if (next.type === 'text') style.color = color
    else if (style.stroke !== 'none') {
      style.stroke = color
      if (next.type === 'dimension' || next.type === 'leader' || next.type === 'table') style.color = color
    }
  }
  if (next.type !== 'text' && source.type !== 'text') {
    copy('strokeStyle')
    copy('strokeWidth')
    copy('lineWeight')
  }
  if (canHatch(source) && canHatch(next)) {
    copy('fill')
    copy('hatch')
  }
  const annotated = (element: EditorElement) => element.type === 'dimension' || element.type === 'leader' || element.type === 'table'
  if ((source.type === 'text' && next.type === 'text') || (annotated(source) && annotated(next))) {
    const was = next.style.fontSize
    copy('fontSize')
    copy('fontFamily')
    copy('fontWeight')
    if (next.type === 'dimension' && source.type === 'dimension') {
      if (source.precision === undefined) delete next.precision
      else next.precision = source.precision
      for (const key of ['factor', 'prefix', 'suffix', 'tolerance']) copy(key)
    } else if (next.type === 'text') {
      // A text's box grows with its letters.
      const factor = (style.fontSize as number) / was
      next.width *= factor
      next.height *= factor
      if (next.wrapWidth !== undefined) next.wrapWidth *= factor
    }
  }
  // Between dimensions and leaders the style goes along, with what it writes; what the source has not, goes.
  if ((source.type === 'dimension' || source.type === 'leader') && (next.type === 'dimension' || next.type === 'leader')) {
    // A style may letter in another colour than it draws in.
    if (source.styleId !== undefined) copy('color')
    for (const key of ['arrowSize', 'arrow', 'extensionOffset', 'extensionBeyond', 'textGap', 'baselineSpacing']) copy(key)
    if (source.styleId === undefined) delete next.styleId
    else next.styleId = source.styleId
  }
  next.style = style as never
  return same(target, next) ? target : next
}

const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, entry]) => [key, sorted(entry)]))
}
