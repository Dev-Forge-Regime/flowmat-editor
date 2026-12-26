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

const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `next`, with whatever it no longer has that is still used, taken from `was`. */
function keeping<T extends Named>(next: readonly T[], was: readonly T[] | undefined, used: ReadonlySet<unknown>): T[] {
  const there = new Set(next.map((item) => item.id))
  return [...next, ...(was ?? []).filter((item) => !there.has(item.id) && used.has(item.id))]
}

/**
 * What was added, changed or taken out between `opened` and `edited`, done to `now`, which others may have changed
 * meanwhile. A changed item takes over only what was changed in it. An added one whose id another has since used gets
 * a new id, told in `renamed`.
 */
function carryOver<T extends Named>(
  now: readonly T[] | undefined,
  opened: readonly T[] | undefined,
  edited: readonly T[] | undefined,
): { list: T[]; renamed: Map<string, string>; changed: Set<string> } {
  const before = new Map((opened ?? []).map((item) => [item.id, item]))
  const after = new Map((edited ?? []).map((item) => [item.id, item]))
  const renamed = new Map<string, string>()
  const changed = new Set<string>()
  const list = (now ?? []).flatMap((item) => {
    const [was, is] = [before.get(item.id), after.get(item.id)]
    if (!was) return [item]
    if (!is) return []
    if (alike(was, is)) return [item]
    const next = { ...item } as Record<string, unknown>
    for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
      const value = (is as Record<string, unknown>)[key]
      if (alike((was as Record<string, unknown>)[key], value)) continue
      if (value === undefined) delete next[key]
      else next[key] = value
    }
    changed.add(item.id)
    return [next as unknown as T]
  })
  const there = new Map((now ?? []).map((item) => [item.id, item]))
  for (const item of edited ?? []) {
    if (before.has(item.id)) continue
    const taken = there.get(item.id)
    if (taken && alike(taken, item)) continue
    let id = item.id
    if (taken) for (let n = 2; there.has(id) || after.has(id); n += 1) id = `${item.id}-${n}`
    if (id !== item.id) renamed.set(item.id, id)
    changed.add(id)
    list.push({ ...item, id })
  }
  return { list, renamed, changed }
}

/**
 * The drawing with a block's definition as it was edited. `opened` is what `openBlock` gave and `edited` what was made
 * of it; only what differs between them goes to the drawing as it is now, which others may have changed. Each insert of
 * the block, of any other block changed while editing, and of those that hold them keeps its base point where it was.
 * A block that another has taken out is made again. 'empty' where the block would be left with nothing, 'cycle' where
 * it would hold itself.
 */
export function saveBlock(
  document: EditorDocument,
  definition: BlockDefinition,
  opened: EditorDocument,
  edited: EditorDocument,
): EditorDocument | 'empty' | 'cycle' {
  const blockId = definition.id
  const old = new Map((document.blocks ?? []).map((block) => [block.id, block]))
  const was = old.get(blockId) ?? definition
  if (edited.elements.length === 0 && !was.attributeDefinitions?.length) return 'empty'

  const carried = carryOver(document.blocks, opened.blocks, edited.blocks)
  const layered = carryOver(document.layers, opened.layers, edited.layers)
  const styled = carryOver(document.dimensionStyles, opened.dimensionStyles, edited.dimensionStyles)
  /** What was drawn in the window, naming the ids it has in the drawing. */
  const renamed = (element: EditorElement): EditorElement => {
    let next = element
    const layer = element.layerId ? layered.renamed.get(element.layerId) : undefined
    if (layer) next = { ...next, layerId: layer }
    if (next.type === 'insert' && carried.renamed.has(next.blockId)) next = { ...next, blockId: carried.renamed.get(next.blockId)! }
    if ((next.type === 'dimension' || next.type === 'leader') && next.styleId && styled.renamed.has(next.styleId)) {
      next = { ...next, styleId: styled.renamed.get(next.styleId)! }
    }
    return next
  }

  const blocks = new Map(
    carried.list.map((block) => [block.id, carried.changed.has(block.id) ? { ...block, elements: block.elements.map(renamed) } : block]),
  )
  const drawn = edited.elements.map(renamed)
  // What is drawn may use a block that another has taken out meanwhile.
  const wanted = drawn.flatMap((element) => (element.type === 'insert' ? [element.blockId] : []))
  for (const id of wanted) {
    const block = blocks.get(id) ?? edited.blocks?.find((entry) => entry.id === id)
    if (!block) continue
    blocks.set(id, block)
    wanted.push(...block.elements.flatMap((element) => (element.type === 'insert' && !blocks.has(element.blockId) ? [element.blockId] : [])))
  }
  const lower = (at: { x: number; y: number }) => ({ x: at.x - was.base.x, y: at.y - was.base.y })
  blocks.set(blockId, { ...was, elements: drawn })
  // Taken out in the window, a block that the drawing or another block still places stays.
  const inserted = (elements: readonly EditorElement[]) => elements.flatMap((element) => (element.type === 'insert' ? [element.blockId] : []))
  const used = inserted([
    ...document.elements,
    ...(document.layouts ?? []).flatMap((layout) => layout.elements),
    ...[...blocks.values()].flatMap((block) => block.elements),
  ])
  for (const id of used) {
    const block = blocks.has(id) ? undefined : old.get(id)
    if (!block) continue
    blocks.set(id, block)
    used.push(...inserted(block.elements))
  }
  if (findBlockCycle([...blocks.values()]) !== null) return 'cycle'
  const made = createBlock(
    {
      id: was.id,
      name: was.name,
      base: { x: 0, y: 0 },
      elements: drawn,
      attributeDefinitions: was.attributeDefinitions?.map((item) => ({ ...item, at: lower(item.at) })),
    },
    [...blocks.values()],
  )
  blocks.set(blockId, { ...was, ...made })

  const list = () => [...blocks.values()]
  const moved = new Set([blockId, ...carried.changed].flatMap((id) => [...blocksHolding(list(), id)]))
  /** An insert of a changed block, its box measured anew about the same base point. */
  const refit = (element: EditorElement): EditorElement => {
    if (element.type !== 'insert' || !moved.has(element.blockId) || !old.has(element.blockId)) return element
    const [before, after] = [old.get(element.blockId)!, blocks.get(element.blockId)!]
    const { x, y, width, height } = createInsertElement(
      after,
      { id: element.id, at: getInsertionPoint(element, before), scale: element.scale, rotation: element.rotation, mirrored: element.mirrored },
      list(),
    )
    return { ...element, x, y, width, height }
  }

  // Each holder after those it holds.
  const done = new Set([blockId])
  const settle = (id: string) => {
    if (done.has(id)) return
    done.add(id)
    const block = blocks.get(id)!
    for (const element of block.elements) if (element.type === 'insert' && moved.has(element.blockId)) settle(element.blockId)
    blocks.set(id, { ...block, ...createBlock({ ...block, elements: block.elements.map(refit) }, list()) })
  }
  for (const id of moved) settle(id)

  const elements = document.elements.map(refit)
  const layouts = document.layouts?.map((layout) => ({ ...layout, elements: layout.elements.map(refit) }))
  // Taken out in the window, a layer or style still in use stays.
  const anywhere = [...elements, ...(layouts ?? []).flatMap((layout) => layout.elements), ...list().flatMap((block) => block.elements)]
  const layers = keeping(layered.list, [...(document.layers ?? []), ...(edited.layers ?? [])], new Set(anywhere.map((element) => element.layerId)))
  const styles = keeping(
    styled.list,
    [...(document.dimensionStyles ?? []), ...(edited.dimensionStyles ?? [])],
    new Set(anywhere.map((element) => (element.type === 'dimension' || element.type === 'leader' ? element.styleId : null))),
  )
  return {
    ...document,
    blocks: list(),
    elements,
    ...(layouts ? { layouts } : null),
    ...(document.layers || layers.length > 0 ? { layers } : null),
    ...(document.dimensionStyles || styles.length > 0 ? { dimensionStyles: styles } : null),
    nextElementSeq: Math.max(document.nextElementSeq, edited.nextElementSeq),
  }
}
