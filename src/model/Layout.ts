import type { Vec2 } from '../geometry/Vec2'
import type { EditorDocument } from './EditorDocument'
import type { EditorElement } from './EditorElement'

/** As many layouts as a drawing holds, and viewports as a layout holds. */
export const LAYOUT_LIMITS = { layouts: 32, viewports: 32 } as const

export const LAYOUT_PAPERS = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189] } as const

/** A window on a layout that shows the model at a scale. Places and sizes on paper are millimetres. */
export interface Viewport {
  id: string
  x: number
  y: number
  width: number
  height: number
  /** The point of the model, in canvas units, that shows in the middle. */
  center: Vec2
  /** The n of 1:n. */
  scale: number
  /** Layers this viewport does not show; an id no layer has is passed over. */
  hiddenLayerIds?: readonly string[]
  locked?: boolean
}

/** A sheet of paper (paper space): viewports on the model, and elements of its own such as a frame and title block. */
export interface Layout {
  id: string
  name: string
  paper: keyof typeof LAYOUT_PAPERS | { width: number; height: number }
  /** For the named sizes, whether the longer side lies level; a size given in millimetres stands as given. */
  landscape: boolean
  viewports: readonly Viewport[]
  /** In millimetres on the paper. Their ids are numbered with the model's. */
  elements: readonly EditorElement[]
}

/** The paper of a layout as it lies, in millimetres. */
export function paperSizeOf({ paper, landscape }: Pick<Layout, 'paper' | 'landscape'>): { width: number; height: number } {
  if (typeof paper !== 'string') return { width: paper.width, height: paper.height }
  const [short, long] = LAYOUT_PAPERS[paper]
  return landscape ? { width: long, height: short } : { width: short, height: long }
}

/** The elements of the model and of every layout, in that order. */
export const allElements = (document: EditorDocument): EditorElement[] => [
  ...document.elements,
  ...(document.layouts ?? []).flatMap((layout) => layout.elements),
]

/** Layout names are told apart as DXF tells them: without regard to case. */
export const sameName = (a: string, b: string) => a.toUpperCase() === b.toUpperCase()

/** The layout with this name and id added; both have to be its own, and the drawing has to have room. */
export function addLayout(document: EditorDocument, layout: Layout): EditorDocument {
  const layouts = document.layouts ?? []
  if (layouts.length >= LAYOUT_LIMITS.layouts) throw new Error(`A drawing holds at most ${LAYOUT_LIMITS.layouts} layouts.`)
  if (layouts.some((entry) => entry.id === layout.id || sameName(entry.name, layout.name))) {
    throw new Error(`There is such a layout already: ${layout.name}`)
  }
  return { ...document, layouts: [...layouts, layout] }
}

/** The document without that layout. The last one taken out leaves an empty list, which says they were removed. */
export function removeLayout(document: EditorDocument, id: string): EditorDocument {
  const layouts = document.layouts?.filter((entry) => entry.id !== id)
  return layouts && layouts.length < document.layouts!.length ? { ...document, layouts } : document
}

/** Every wipeout of the drawing: in the model, on the layouts and in the blocks. */
export const allWipeouts = (document: EditorDocument) =>
  [...allElements(document), ...(document.blocks ?? []).flatMap((block) => block.elements)].filter((element) => element.type === 'wipeout')

/** The outlines of all of them shown or hidden, as AutoCAD's one frames setting does. */
export function withWipeoutFrames(document: EditorDocument, frame: boolean): EditorDocument {
  const all = <T extends { elements: readonly EditorElement[] }>(holder: T): T =>
    holder.elements.some((element) => element.type === 'wipeout' && element.frame !== frame)
      ? { ...holder, elements: holder.elements.map((element) => (element.type === 'wipeout' ? { ...element, frame } : element)) }
      : holder
  return {
    ...all(document),
    ...(document.blocks ? { blocks: document.blocks.map(all) } : null),
    ...(document.layouts ? { layouts: document.layouts.map(all) } : null),
  }
}
