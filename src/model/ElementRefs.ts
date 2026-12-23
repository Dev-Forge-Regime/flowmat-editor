import type { EditorElement } from './EditorElement'
import type { ElementId } from './ElementId'

/**
 * The element with every id it holds, its own included, put through `rename`: its parent, a group's members and what a
 * line's ends are bound to. A reference `rename` gives null for is dropped.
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
  }
  return next
}
