import type { EditorDocument, LengthUnit } from './EditorDocument'
import type { EditorElement, Hatch } from './EditorElement'
import type { ElementId } from './ElementId'

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
/** A canvas unit of a drawing without units is a CSS pixel on paper. */
const PIXEL = 25.4 / 96
/** The height of a capital letter as a share of the font size. */
const CAP_HEIGHT = 0.72

/** The usual height of dimension lettering on paper, in millimetres. */
export const DIMENSION_TEXT_HEIGHT = 2.5

type Scaled = Pick<EditorDocument, 'drawingScale' | 'units'>

/** How long `millimetres` on paper are in the drawing, or null when the drawing has no scale. */
export function fromPaper(document: Scaled, millimetres: number): number | null {
  const { drawingScale, units } = document
  return drawingScale !== undefined && drawingScale > 0
    ? (millimetres * drawingScale) / (units ? MILLIMETRES[units] : PIXEL)
    : null
}

/** The font size whose capitals are `millimetres` high on paper, or null when the drawing has no scale. */
export function paperFontSize(document: Scaled, millimetres = DIMENSION_TEXT_HEIGHT): number | null {
  const height = fromPaper(document, millimetres)
  return height === null ? null : height / CAP_HEIGHT
}

/** The height on paper, in millimetres, of capitals of a font size; null when the drawing has no scale. */
export function paperTextHeight(document: Scaled, fontSize: number): number | null {
  const one = fromPaper(document, 1)
  return one === null ? null : (fontSize * CAP_HEIGHT) / one
}

/** A new font size for the chosen dimensions and leaders; arrowheads and gaps go with it. */
export function setDimensionTextSize(document: EditorDocument, ids: readonly ElementId[], fontSize: number): EditorDocument {
  if (!(fontSize > 0 && Number.isFinite(fontSize))) return document
  const chosen = new Set(ids)
  let changed = false
  const elements = document.elements.map((element) => {
    if (!chosen.has(element.id) || (element.type !== 'dimension' && element.type !== 'leader' && element.type !== 'table') || element.style.fontSize === fontSize) return element
    changed = true
    return { ...element, style: { ...element.style, fontSize } }
  })
  return changed ? { ...document, elements } : document
}

/** Whether an element has an inside that can be hatched. */
export function canHatch(
  element: EditorElement,
): element is Extract<EditorElement, { type: 'rectangle' | 'ellipse' | 'polygon' | 'polyline' }> {
  return (
    element.type === 'rectangle' ||
    element.type === 'ellipse' ||
    ((element.type === 'polygon' || element.type === 'polyline') && element.closed)
  )
}

/** Hatches the chosen closed shapes, or takes their hatching off (null). */
export function setHatch(document: EditorDocument, ids: readonly ElementId[], hatch: Hatch | null): EditorDocument {
  if (hatch && !(hatch.spacing > 0 && Number.isFinite(hatch.spacing) && Number.isFinite(hatch.angle))) return document
  const chosen = new Set(ids)
  let changed = false
  const elements = document.elements.map((element) => {
    if (!chosen.has(element.id) || !canHatch(element) || (!hatch && !element.style.hatch)) return element
    changed = true
    const { hatch: _, ...style } = element.style
    return { ...element, style: hatch ? { ...style, hatch: { ...hatch } } : style } as EditorElement
  })
  return changed ? { ...document, elements } : document
}
