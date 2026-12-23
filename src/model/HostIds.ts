import type { EditorDocument } from './EditorDocument'
import type { EditorElement } from './EditorElement'
import { toElementId, type ElementId } from './ElementId'
import { renameElementIds } from './ElementRefs'

/** What an id is asked for: an element of one of these sorts, a layer or a block. */
export type IdKind = 'shape' | 'insert' | 'dim' | 'group' | 'layer' | 'block'

/** How often a host is asked again for an id that is taken before one is made from its last answer. */
const MOST_ASKS = 100

/** Blocks the editor names itself, the same for everyone who places them. */
const BUILT_IN = /^symbol-/

const kindOf = (element: EditorElement): IdKind =>
  element.type === 'insert' || element.type === 'group' ? element.type : element.type === 'dimension' ? 'dim' : 'shape'

/** An id nothing has yet: the host's, asked for again if taken, at last with a number after it. */
function fresh(kind: IdKind, ask: (kind: IdKind) => string, taken: Set<string>): string {
  let answer = ask(kind)
  for (let asked = 1; asked < MOST_ASKS && (!answer || taken.has(answer)); asked += 1) answer = ask(kind)
  let id = answer || kind
  for (let copy = 2; taken.has(id); copy += 1) id = `${answer || kind}-${copy}`
  taken.add(id)
  return id
}

/**
 * `next` with every element, layer and block that `previous` does not have under an id the host gives, everything that
 * pointed at them pointing at the new ids, and `nextElementSeq` as it was. Also tells what an id of `next` became.
 */
export function assignHostIds(
  previous: EditorDocument,
  next: EditorDocument,
  ask: (kind: IdKind) => string,
): { document: EditorDocument; renamed: <T extends string>(id: T) => T } {
  const assign = <T extends { id: string }>(
    before: readonly T[],
    after: readonly T[],
    kind: (item: T) => IdKind,
    keep: (item: T) => boolean = () => false,
  ) => {
    const known = new Set(before.map((item) => item.id))
    const names = new Map<string, string>()
    // Nothing new may take an id that is or was here.
    const taken = new Set([...known, ...after.filter(keep).map((item) => item.id)])
    for (const item of after) if (!known.has(item.id) && !keep(item)) names.set(item.id, fresh(kind(item), ask, taken))
    return names
  }

  const elements = assign(previous.elements, next.elements, kindOf)
  const layers = assign(previous.layers ?? [], next.layers ?? [], () => 'layer')
  const blocks = assign(previous.blocks ?? [], next.blocks ?? [], () => 'block', (block) => BUILT_IN.test(block.id))

  const relink = (element: EditorElement): EditorElement => {
    let made = element
    if (made.layerId != null && layers.has(made.layerId)) made = { ...made, layerId: layers.get(made.layerId)! }
    if (made.type === 'insert' && blocks.has(made.blockId)) made = { ...made, blockId: blocks.get(made.blockId)! }
    return made
  }
  const element = (id: ElementId): ElementId => toElementId(elements.get(id) ?? id)
  const renamed = <T extends string>(id: T) => (elements.get(id) ?? layers.get(id) ?? blocks.get(id) ?? id) as T

  if (elements.size + layers.size + blocks.size === 0) {
    return { document: { ...next, nextElementSeq: previous.nextElementSeq }, renamed }
  }
  return {
    renamed,
    document: {
      ...next,
      elements: next.elements.map((each) => relink(renameElementIds(each, element))),
      selectedIds: next.selectedIds.map(element),
      ...(next.layers ? { layers: next.layers.map((layer) => ({ ...layer, id: layers.get(layer.id) ?? layer.id })) } : null),
      ...(next.blocks
        ? {
            blocks: next.blocks.map((block) => ({
              ...block,
              id: blocks.get(block.id) ?? block.id,
              // Ids inside a block are its own; only what they point at outside changes.
              elements: block.elements.map(relink),
            })),
          }
        : null),
      nextElementSeq: previous.nextElementSeq,
    },
  }
}
