import type { EditorDocument } from './EditorDocument'
import type { EditorElement } from './EditorElement'
import type { ElementId } from './ElementId'

/**
 * The element with every id it holds, its own included, put through `rename`: its parent, a group's members, what a line's
 * ends are bound to and what a dimension's points follow. A reference `rename` gives null for is dropped.
 */
export function renameElementIds(element: EditorElement, rename: (id: ElementId) => ElementId | null): EditorElement {
  const next = {
    ...element,
    id: rename(element.id) ?? element.id,
    parentId: element.parentId === null ? null : rename(element.parentId),
  } as EditorElement
  if (next.type === 'group') {
    next.childIds = next.childIds.flatMap((id) => rename(id) ?? [])
  } else if (next.type === 'line') {
    for (const end of ['startBinding', 'endBinding'] as const) {
      const binding = next[end]
      if (!binding) continue
      const id = rename(binding.elementId)
      next[end] = id === null ? null : { ...binding, elementId: id }
    }
  } else if (next.type === 'dimension' && next.anchors) {
    const anchors = Object.fromEntries(
      Object.entries(next.anchors).flatMap(([key, anchor]) => {
        const id = rename(anchor.elementId)
        return id === null ? [] : [[key, { ...anchor, elementId: id }]]
      }),
    )
    if (Object.keys(anchors).length > 0) next.anchors = anchors
    else delete next.anchors
  }
  return next
}

/**
 * The document with one element under another id, everything that pointed at it pointing there too: for a host that
 * finds two elements made under one id.
 */
export function renameElement(document: EditorDocument, from: ElementId, to: ElementId): EditorDocument {
  const rename = (id: ElementId) => (id === from ? to : id)
  return {
    ...document,
    elements: document.elements.map((element) => renameElementIds(element, rename)),
    selectedIds: document.selectedIds.map(rename),
  }
}

/** Copies made together: what a dimension among them followed, it follows among the copies; the rest is let go. */
export function relinkAnchors(copies: readonly EditorElement[], originals: readonly EditorElement[]): EditorElement[] {
  const made = new Map(originals.map((element, index) => [element.id, copies[index].id]))
  return copies.map((copy) => {
    if (copy.type !== 'dimension' || !copy.anchors) return copy
    const own = renameElementIds(copy, (id) => (id === copy.id ? id : (made.get(id) ?? null)))
    return { ...own, parentId: copy.parentId }
  })
}
