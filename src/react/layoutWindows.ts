import { isConstructionLine } from '../geometry/Construction'
import type { EditorDocument, LengthUnit } from '../model/EditorDocument'
import { paperSizeOf, type Layout, type Viewport } from '../model/Layout'
import { toSvgFragment } from '../renderer/svg/SvgExport'

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
/** Scales drawings are usually plotted at, and ten times each. */
const STEPS = [1, 2, 2.5, 3, 4, 5, 6]
/** Kept clear round a new layout's viewport, in millimetres. */
const MARGIN = 10

/** The smallest usual scale at least as large as `needed`. */
function usualScale(needed: number): number {
  for (let power = 0.01; ; power *= 10) {
    const found = STEPS.map((step) => step * power).find((scale) => scale >= needed * (1 - 1e-9))
    if (found !== undefined) return Number(found.toPrecision(6))
  }
}

export const millimetresOf = (document: EditorDocument) => (document.units ? MILLIMETRES[document.units] : 25.4 / 96)

/** What the model covers, construction lines aside; null when it draws nothing. */
function modelBounds(document: EditorDocument) {
  return toSvgFragment(document.elements.filter((element) => !isConstructionLine(element)), { layers: document.layers, blocks: document.blocks }).bounds
}

/** The window a new sheet has: the paper with the margin kept clear. */
export function fullWindow(sheet: Pick<Layout, 'paper' | 'landscape'>) {
  const { width, height } = paperSizeOf(sheet)
  return { x: MARGIN, y: MARGIN, width: width - MARGIN * 2, height: height - MARGIN * 2 }
}

/**
 * The layout on another paper. A sheet still as it was made, one window filling it, has the window sized to the new
 * paper, about the same point; where what it showed no longer fits at its scale, the scale goes up to a usual one that
 * holds it. Windows that were set otherwise are left alone.
 */
export function onPaper(document: EditorDocument, layout: Layout, changes: Partial<Pick<Layout, 'paper' | 'landscape'>>): Layout {
  const next = { ...layout, ...changes }
  const [view, ...others] = layout.viewports
  const was = fullWindow(layout)
  if (!view || others.length > 0 || (['x', 'y', 'width', 'height'] as const).some((key) => Math.abs(view[key] - was[key]) > 1e-6)) return next
  const size = fullWindow(next)
  if (!(size.width > 0 && size.height > 0)) return next
  const unit = millimetresOf(document)
  const bounds = modelBounds(document)
  let scale = view.scale
  if (bounds) {
    // How far from the middle the part that was in sight reaches, each way, in the model.
    const reach = (from: number, length: number, center: number, paper: number) => {
      const half = (paper * view.scale) / unit / 2
      const [low, high] = [Math.max(from, center - half), Math.min(from + length, center + half)]
      return low <= high ? Math.max(Math.abs(low - center), Math.abs(high - center)) : 0
    }
    const needed = Math.max(
      (2 * reach(bounds.x, bounds.width, view.center.x, view.width) * unit) / size.width,
      (2 * reach(bounds.y, bounds.height, view.center.y, view.height) * unit) / size.height,
    )
    if (needed > scale * (1 + 1e-9)) scale = usualScale(needed)
  }
  return { ...next, viewports: [{ ...view, ...size, scale }] }
}

/** The window with the whole model in the middle of it, at a usual scale; as it is when there is nothing. */
export function showingAll(document: EditorDocument, view: Viewport): Pick<Viewport, 'center' | 'scale'> {
  const bounds = modelBounds(document)
  if (!bounds) return { center: view.center, scale: view.scale }
  const unit = millimetresOf(document)
  const needed = Math.max((bounds.width * unit) / view.width, (bounds.height * unit) / view.height)
  return {
    center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    scale: needed > 0 ? usualScale(needed) : 1,
  }
}

/** Not counted up: two people adding one at once must not give it one id. */
export const freshId = (kind: string) => `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** A window half the sheet's size in its middle, with the whole model in it. */
export function newViewport(document: EditorDocument, layout: Layout): Viewport {
  const paper = paperSizeOf(layout)
  const box = { x: paper.width / 4, y: paper.height / 4, width: paper.width / 2, height: paper.height / 2 }
  const view = { id: freshId('viewport'), ...box, center: { x: 0, y: 0 }, scale: 1 }
  return { ...view, ...showingAll(document, view) }
}

/** A new A3 sheet with one viewport that shows the whole model. */
export function newLayout(document: EditorDocument, id: string, name: string): Layout {
  const view = { id: 'viewport-1', ...fullWindow({ paper: 'A3', landscape: true }), center: { x: 0, y: 0 }, scale: 1 }
  return { id, name, paper: 'A3', landscape: true, viewports: [{ ...view, ...showingAll(document, view) }], elements: [] }
}
