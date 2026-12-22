import type { EditorDocument } from '../model/EditorDocument'
import type { ElementId } from '../model/ElementId'

/** DRAWORDER: puts the elements over all others, keeping their order among themselves. */
export function bringToFront(document: EditorDocument, ids: readonly ElementId[]): EditorDocument {
  return reorder(document, ids, 'front')
}

/** Puts the elements under all others. */
export function sendToBack(document: EditorDocument, ids: readonly ElementId[]): EditorDocument {
  return reorder(document, ids, 'back')
}

function reorder(document: EditorDocument, ids: readonly ElementId[], end: 'front' | 'back'): EditorDocument {
  const chosen = new Set(ids)
  const moved = document.elements.filter((element) => chosen.has(element.id)).sort((a, b) => a.order - b.order)
  const others = document.elements.filter((element) => !chosen.has(element.id))
  if (moved.length === 0 || others.length === 0) return document
  const orders = others.map((element) => element.order)
  const first = end === 'front' ? Math.max(...orders) + 1 : Math.min(...orders) - moved.length
  const placed = new Map(moved.map((element, index) => [element.id, first + index]))
  return {
    ...document,
    elements: document.elements
      .map((element) => (placed.has(element.id) ? { ...element, order: placed.get(element.id)! } : element))
      .sort((a, b) => a.order - b.order),
  }
}
