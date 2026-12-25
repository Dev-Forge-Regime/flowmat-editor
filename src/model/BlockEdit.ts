import { translateElement } from '../geometry/Transform'
import {
  createBlock,
  createInsertElement,
  findBlockCycle,
  getInsertionPoint,
  type BlockDefinition,
} from './Block'
import type { EditorDocument } from './EditorDocument'
import type { EditorElement } from './EditorElement'

/** The block with this id and every block that holds it, directly or through others. */
export function blocksHolding(blocks: readonly BlockDefinition[], id: string): Set<string> {
  const found = new Set([id])
  for (let grew = true; grew; ) {
    grew = false
    for (const block of blocks) {
      if (found.has(block.id) || !block.elements.some((element) => element.type === 'insert' && found.has(element.blockId))) continue
      found.add(block.id)
      grew = true
    }
  }
  return found
}

/**
 * BEDIT: a block's definition as a drawing of its own, its base point at (0, 0). Only blocks that do not hold this one
 * can be placed in it. Null when there is no such block.
 */
export function openBlock(document: EditorDocument, blockId: string): EditorDocument | null {
  const block = document.blocks?.find((entry) => entry.id === blockId)
  if (!block) return null
  const holding = blocksHolding(document.blocks!, blockId)
  const { layouts: _, extra: __, ...rest } = document
  return {
    ...rest,
    blocks: document.blocks!.filter((entry) => !holding.has(entry.id)),
    elements: block.elements.map((element) => translateElement(element, { x: -block.base.x, y: -block.base.y })),
    selectedIds: [],
  }
}

interface Named {
  id: string
}

/** `next`, with whatever it no longer has that is still used. */
function keeping<T extends Named>(next: readonly T[] | undefined, was: readonly T[] | undefined, used: ReadonlySet<unknown>) {
  const there = new Set(next?.map((item) => item.id))
  const back = (was ?? []).filter((item) => !there.has(item.id) && used.has(item.id))
  return back.length > 0 ? [...(next ?? []), ...back] : next
}

/**
 * The drawing with a block's definition as it was edited in what `openBlock` gave, each insert of it, and of every block
 * that holds it, keeping its base point where it was. Null where the block is not there any more, would be left with
 * nothing, or would hold itself.
 */
export function saveBlock(document: EditorDocument, blockId: string, edited: EditorDocument): EditorDocument | null {
  const old = new Map((document.blocks ?? []).map((block) => [block.id, block]))
  const was = old.get(blockId)
  if (!was || (edited.elements.length === 0 && !was.attributeDefinitions?.length)) return null
  const holding = blocksHolding(document.blocks!, blockId)

  // What was made or changed while editing, then the block itself.
  const blocks = new Map(old)
  for (const block of edited.blocks ?? []) blocks.set(block.id, block)
  const lower = (at: { x: number; y: number }) => ({ x: at.x - was.base.x, y: at.y - was.base.y })
  const made = createBlock(
    {
      id: was.id,
      name: was.name,
      base: { x: 0, y: 0 },
      elements: edited.elements,
      attributeDefinitions: was.attributeDefinitions?.map((definition) => ({ ...definition, at: lower(definition.at) })),
    },
    [...blocks.values()],
  )
  blocks.set(blockId, { ...was, ...made })

  /** An insert of a changed block, its box measured anew about the same base point. */
  const refit = (element: EditorElement): EditorElement => {
    if (element.type !== 'insert' || !holding.has(element.blockId)) return element
    const [before, after] = [old.get(element.blockId)!, blocks.get(element.blockId)!]
    const { x, y, width, height } = createInsertElement(
      after,
      { id: element.id, at: getInsertionPoint(element, before), scale: element.scale, rotation: element.rotation, mirrored: element.mirrored },
      [...blocks.values()],
    )
    return { ...element, x, y, width, height }
  }

  // Each holder after those it holds.
  const done = new Set([blockId])
  const settle = (id: string) => {
    if (done.has(id)) return
    done.add(id)
    const block = blocks.get(id)!
    for (const element of block.elements) if (element.type === 'insert' && holding.has(element.blockId)) settle(element.blockId)
    blocks.set(id, { ...block, ...createBlock({ ...block, elements: block.elements.map(refit) }, [...blocks.values()]) })
  }
  const list = () => [...blocks.values()]
  if (findBlockCycle(list()) !== null) return null
  for (const id of holding) settle(id)

  const elements = document.elements.map(refit)
  const layouts = document.layouts?.map((layout) => ({ ...layout, elements: layout.elements.map(refit) }))
  const anywhere = [...elements, ...(layouts ?? []).flatMap((layout) => layout.elements), ...list().flatMap((block) => block.elements)]
  const layers = keeping(edited.layers, document.layers, new Set(anywhere.map((element) => element.layerId)))
  const styles = keeping(
    edited.dimensionStyles,
    document.dimensionStyles,
    new Set(anywhere.map((element) => (element.type === 'dimension' || element.type === 'leader' ? element.styleId : null))),
  )
  return {
    ...document,
    blocks: list(),
    elements,
    ...(layouts ? { layouts } : null),
    ...(layers ? { layers } : null),
    ...(styles ? { dimensionStyles: styles } : null),
    nextElementSeq: Math.max(document.nextElementSeq, edited.nextElementSeq),
  }
}
