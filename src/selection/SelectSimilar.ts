import type { EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

/** What makes two elements alike: their type, their layer and, for blocks, which block. */
const likeness = (element: EditorElement) =>
  JSON.stringify([element.type, element.layerId ?? null, element.type === 'insert' ? element.blockId : null])

/**
 * SELECTSIMILAR: the ids of every candidate like one of the chosen elements, the chosen ones included. Give as candidates
 * what may be selected, so that hidden and locked things stay out.
 */
export function findSimilar(candidates: readonly EditorElement[], chosen: readonly ElementId[]): ElementId[] {
  const picked = new Set(chosen)
  const wanted = new Set(candidates.filter((element) => picked.has(element.id)).map(likeness))
  return candidates.filter((element) => wanted.has(likeness(element))).map((element) => element.id)
}
