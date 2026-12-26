import type { EditorDocument } from './EditorDocument'
import type { DimensionElement, DimensionStyle, EditorElement, LeaderElement, Tolerance } from './EditorElement'
import { applyLayers } from './EditorLayer'
import type { ElementId } from './ElementId'
import { fromPaper, paperFontSize } from './PaperSize'

/** A dimension style (DIMSTYLE). Lengths are millimetres on paper; what is left out is as usual. */
export interface DimensionStyleDefinition {
  id: string
  name: string
  textHeight: number
  arrowSize?: number
  arrow?: NonNullable<DimensionStyle['arrow']>
  extensionOffset?: number
  extensionBeyond?: number
  textGap?: number
  baselineSpacing?: number
  precision?: number
  /** Multiplies a measured length before it is written (DIMLFAC). Angles and leaders' notes are left as they are. */
  factor?: number
  /** Written before and after a measured length (DIMPOST). */
  prefix?: string
  suffix?: string
  /** Written with a measured length (DIMTOL, DIMLIM). */
  tolerance?: Tolerance
  color?: string
  textColor?: string
}

type Annotation = DimensionElement | LeaderElement

export const isAnnotation = (element: EditorElement): element is Annotation =>
  element.type === 'dimension' || element.type === 'leader'

const LENGTHS = ['arrowSize', 'extensionOffset', 'extensionBeyond', 'textGap', 'baselineSpacing'] as const

/** What a style says about the number itself: only a dimension takes these. */
export const DIMENSION_WORDING = ['factor', 'prefix', 'suffix', 'tolerance'] as const

type Scaled = Pick<EditorDocument, 'drawingScale' | 'units'>

/** What a style writes on an element: a value, or undefined for "as usual". Colours it does not say are left alone. */
function values(document: Scaled, definition: DimensionStyleDefinition): Map<string, unknown> {
  // Without a scale the drawing is taken as printed at 1:1.
  const scaled = { units: document.units, drawingScale: document.drawingScale ?? 1 }
  const made = new Map<string, unknown>([['fontSize', paperFontSize(scaled, definition.textHeight)], ['arrow', definition.arrow]])
  for (const key of LENGTHS) {
    const length = definition[key]
    made.set(key, length === undefined ? undefined : fromPaper(scaled, length))
  }
  for (const key of DIMENSION_WORDING) made.set(key, definition[key])
  if (definition.color !== undefined) made.set('stroke', definition.color)
  if (definition.textColor !== undefined) made.set('color', definition.textColor)
  return made
}

const written = (style: DimensionStyle, key: string) => (style as unknown as Record<string, unknown>)[key]

const same = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number'
    ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))
    : typeof a === 'object' && a !== null
      ? JSON.stringify(a) === JSON.stringify(b)
      : a === b

function withValues(element: Annotation, changes: Iterable<readonly [string, unknown]>): Annotation {
  const style = { ...element.style } as unknown as Record<string, unknown>
  for (const [key, value] of changes) {
    if (value === undefined) delete style[key]
    else style[key] = value
  }
  return { ...element, style: style as unknown as DimensionStyle }
}

/** The values of a style that this kind of element takes. */
const fitting = (element: Annotation, made: Map<string, unknown>) =>
  element.type === 'dimension' ? made : new Map([...made].filter(([key]) => !(DIMENSION_WORDING as readonly string[]).includes(key)))

/** A dimension writing its number as the style says. */
export const inWording = (element: DimensionElement, definition: DimensionStyleDefinition): DimensionElement =>
  withValues(element, DIMENSION_WORDING.map((key) => [key, definition[key]] as const)) as DimensionElement

/** Every length a dimension or leader has written on it. */
const WRITTEN = ['fontSize', ...LENGTHS] as const

/**
 * A dimension or leader taken from one drawing to another, its lettering and arrowheads as large on paper as they were.
 * A drawing without a scale is taken as printed at 1:1.
 */
export function keepPaperSize(element: Annotation, from: Scaled, to: Scaled): Annotation {
  const one = (document: Scaled) => fromPaper({ units: document.units, drawingScale: document.drawingScale ?? 1 }, 1)!
  const ratio = one(to) / one(from)
  if (same(ratio, 1)) return element
  return withValues(element, WRITTEN.flatMap((key) => {
    const value = written(element.style, key)
    return typeof value === 'number' ? [[key, value * ratio] as const] : []
  }))
}

/** What makes a style, its own id and name aside. */
export const DIMENSION_STYLE_LOOK = ['textHeight', ...LENGTHS, 'arrow', 'precision', ...DIMENSION_WORDING, 'color', 'textColor'] as const

/** The element drawn in a style, naming it. */
export function inDimensionStyle(document: Scaled, element: Annotation, definition: DimensionStyleDefinition): Annotation {
  const next = withValues(element, fitting(element, values(document, definition)))
  return {
    ...next,
    styleId: definition.id,
    ...(next.type === 'dimension' && definition.precision !== undefined ? { precision: definition.precision } : null),
  }
}

const unlocked = (document: EditorDocument) =>
  new Set(applyLayers(document.elements, document.layers).filter((element) => !element.locked).map((element) => element.id))

/** Puts the chosen dimensions and leaders in a style; locked ones are left. */
export function applyDimensionStyle(document: EditorDocument, ids: readonly ElementId[], styleId: string): EditorDocument {
  const definition = document.dimensionStyles?.find((entry) => entry.id === styleId)
  if (!definition) return document
  const chosen = new Set(ids)
  const open = unlocked(document)
  let changed = false
  const elements = document.elements.map((element) => {
    if (!isAnnotation(element) || !chosen.has(element.id) || !open.has(element.id)) return element
    changed = true
    return inDimensionStyle(document, element, definition)
  })
  return changed ? { ...document, elements } : document
}

/**
 * Adds a style or changes the one with its id. In the dimensions and leaders of a changed style only the values that
 * are still the old style's change: another value is taken to have been set by hand, though one set by hand to the
 * same as the style cannot be told apart and changes too. `changed` counts the elements that changed.
 */
export function saveDimensionStyle(
  document: EditorDocument,
  definition: DimensionStyleDefinition,
): { document: EditorDocument; changed: number } {
  if (!definition.name.trim() || !(definition.textHeight > 0 && Number.isFinite(definition.textHeight))) {
    throw new Error('A dimension style needs a name and a text height above 0.')
  }
  const styles = document.dimensionStyles ?? []
  if (styles.some((entry) => entry.id !== definition.id && entry.name === definition.name)) {
    throw new Error(`There is a dimension style of this name already: ${definition.name}`)
  }
  const old = styles.find((entry) => entry.id === definition.id)
  const next = {
    ...document,
    dimensionStyles: old ? styles.map((entry) => (entry === old ? definition : entry)) : [...styles, definition],
  }
  if (!old) return { document: next, changed: 0 }

  const [before, after] = [values(document, old), values(document, definition)]
  const open = unlocked(document)
  let changed = 0
  const elements = document.elements.map((element) => {
    if (!isAnnotation(element) || element.styleId !== definition.id || !open.has(element.id)) return element
    const changes: [string, unknown][] = []
    for (const key of fitting(element, new Map([...before, ...after])).keys()) {
      const value = written(element.style, key)
      // A colour a style only now speaks of is taken over; one it no longer speaks of stays.
      if (!after.has(key) || (before.has(key) && !same(value, before.get(key))) || same(value, after.get(key))) continue
      changes.push([key, after.get(key)])
    }
    const precision =
      element.type === 'dimension' && element.precision === old.precision && definition.precision !== old.precision
    if (changes.length === 0 && !precision) return element
    changed += 1
    const made = withValues(element, changes)
    if (!precision) return made
    const { precision: _, ...rest } = made as DimensionElement
    return definition.precision === undefined ? rest : { ...rest, precision: definition.precision }
  })
  return { document: changed > 0 ? { ...next, elements } : next, changed }
}

/** Takes a style out. What was drawn in it looks as it did. */
export function removeDimensionStyle(document: EditorDocument, id: string): EditorDocument {
  const styles = document.dimensionStyles?.filter((entry) => entry.id !== id)
  return styles && styles.length < document.dimensionStyles!.length ? { ...document, dimensionStyles: styles } : document
}
