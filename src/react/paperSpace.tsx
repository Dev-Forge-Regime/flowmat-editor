import type { ReactNode } from 'react'
import { translateElement } from '../geometry/Transform'
import type { EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { paperSizeOf, type Layout } from '../model/Layout'
import type { useDocumentHistory } from './useDocumentHistory'

/** The width of the view the paper is drawn in, so that snapping reaches as far as on the model. */
const VIEW_WIDTH = 1200

/** What makes the editor draw on a layout's paper instead of a drawing of its own. */
export interface PaperSpace {
  /** The one history of the drawing, seen as the paper's. */
  history: ReturnType<typeof useDocumentHistory>
  width: number
  height: number
  /** The sheet and what its windows show, under what is drawn. */
  underlay: ReactNode
  /** What new lettering is as tall as, where not as on the model. */
  textSize?: string
  /** The drawing's one setting of wipeout outlines; without `toggle` it cannot be changed from here. */
  frames: { any: boolean; framed: boolean; toggle?: () => void }
}

export function paperView(layout: Layout): { width: number; height: number; zoom: number } {
  const paper = paperSizeOf(layout)
  const zoom = VIEW_WIDTH / paper.width
  return { width: VIEW_WIDTH, height: paper.height * zoom, zoom }
}

const made = new WeakMap<EditorDocument, Map<string, EditorDocument>>()
/**
 * The editor counts from the point (0, 0), upwards. So that on paper this is the sheet's lower left corner, its elements
 * are drawn on the editor a sheet's height higher than they are kept.
 */
const lifted = new WeakMap<EditorElement, { by: number; element: EditorElement }>()
const lowered = new WeakMap<EditorElement, EditorElement>()

/** The same element gives the same one back, as the editor tells an unchanged element by that. */
function lift(element: EditorElement, by: number): EditorElement {
  const known = lifted.get(element)
  if (known?.by === by) return known.element
  const moved = translateElement(element, { x: 0, y: -by })
  lifted.set(element, { by, element: moved })
  lowered.set(moved, element)
  return moved
}

/** Back onto the paper; one that was not changed is the very element it was. */
const lower = (element: EditorElement, by: number) => lowered.get(element) ?? translateElement(element, { x: 0, y: by })

/**
 * A layout's paper as a drawing of its own, in millimetres: its elements, with the drawing's layers, blocks, styles and
 * numbering. The same document gives the same object, as the editor tells an unchanged drawing by that.
 */
export function paperDocument(document: EditorDocument, layoutId: string): EditorDocument {
  const known = made.get(document)?.get(layoutId)
  if (known) return known
  const layout = document.layouts!.find((entry) => entry.id === layoutId)!
  const { layouts: _, extra: __, camera: ___, ...rest } = document
  const paper: EditorDocument = {
    ...rest,
    elements: layout.elements.map((element) => lift(element, paperSizeOf(layout).height)),
    selectedIds: [],
    camera: { x: 0, y: paperView(layout).height, zoom: paperView(layout).zoom },
    units: 'mm',
    // Paper is lettered at its own size.
    drawingScale: 1,
  }
  if (!made.has(document)) made.set(document, new Map())
  made.get(document)!.set(layoutId, paper)
  return paper
}

interface Named {
  id: string
}

/** The paper's list, with whatever it no longer has that something outside the paper still uses. */
function keeping<T extends Named>(next: readonly T[] | undefined, was: readonly T[] | undefined, used: ReadonlySet<string | null | undefined>) {
  const there = new Set(next?.map((item) => item.id))
  const back = (was ?? []).filter((item) => !there.has(item.id) && used.has(item.id))
  return back.length > 0 ? [...(next ?? []), ...back] : next
}

/**
 * The drawing with what was drawn on a layout's paper put back. A layer, block or style taken out while drawing on the
 * paper stays where the model or another layout uses it.
 */
export function writeBack(document: EditorDocument, layoutId: string, paper: EditorDocument): EditorDocument {
  const layouts = document.layouts!.map((layout) =>
    layout.id === layoutId ? { ...layout, elements: paper.elements.map((element) => lower(element, paperSizeOf(layout).height)) } : layout,
  )
  const elsewhere: EditorElement[] = [...document.elements, ...layouts.filter((layout) => layout.id !== layoutId).flatMap((layout) => layout.elements)]
  const blocks = keeping(
    paper.blocks,
    document.blocks,
    new Set([...elsewhere, ...(paper.blocks ?? []).flatMap((block) => block.elements)].map((element) => (element.type === 'insert' ? element.blockId : null))),
  )
  const anywhere = [...elsewhere, ...(blocks ?? []).flatMap((block) => block.elements)]
  const layers = keeping(paper.layers, document.layers, new Set(anywhere.map((element) => element.layerId)))
  const styles = keeping(
    paper.dimensionStyles,
    document.dimensionStyles,
    new Set(anywhere.map((element) => (element.type === 'dimension' || element.type === 'leader' ? element.styleId : null))),
  )
  return {
    ...document,
    layouts,
    nextElementSeq: Math.max(document.nextElementSeq, paper.nextElementSeq),
    ...(layers ? { layers } : null),
    ...(blocks ? { blocks } : null),
    ...(styles ? { dimensionStyles: styles } : null),
  }
}

/** The drawing's history, as the history of one layout's paper. */
export function paperHistory(history: ReturnType<typeof useDocumentHistory>, layoutId: string): ReturnType<typeof useDocumentHistory> {
  return {
    current: {
      get current() {
        return paperDocument(history.current.current, layoutId)
      },
      set current(_) {},
    },
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    commit(next: EditorDocument) {
      if (next !== paperDocument(history.current.current, layoutId)) history.commit(writeBack(history.current.current, layoutId, next))
    },
    merge() {},
    undo: history.undo,
    redo: history.redo,
  }
}
