import type { EditorDocument } from './EditorDocument'
import type { EditorElement } from './EditorElement'
import type { Layout } from './Layout'

/** Whether two values of a document say the same, whatever order their keys are in. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = (value: object) => Object.keys(value).filter((key) => (value as Record<string, unknown>)[key] !== undefined)
  const left = keys(a)
  return (
    left.length === keys(b).length &&
    left.every((key) => same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
  )
}

interface Item {
  id: string
}

/**
 * The list with the change from `from` to `to` made to the items that are still as `from` has them; `keep` says which of
 * the items to be removed must stay.
 */
function applyItems<T extends Item>(
  current: readonly T[],
  from: readonly T[],
  to: readonly T[],
  keep: (item: T) => boolean = () => false,
  accept: (item: T) => boolean = () => true,
): readonly T[] {
  const before = new Map(from.map((item) => [item.id, item]))
  const after = new Map(to.map((item) => [item.id, item]))
  let changed = false
  const result = current.flatMap((item) => {
    const was = before.get(item.id)
    const will = after.get(item.id)
    // Not part of the step, or changed since by someone else: it stays as it is.
    if (!was || was === will || !same(item, was) || (will && same(was, will))) return [item]
    if (will ? !accept(will) : keep(item)) return [item]
    changed = true
    return will ? [will] : []
  })
  const present = new Set(current.map((item) => item.id))
  for (const item of to) {
    if (before.has(item.id) || present.has(item.id) || !accept(item)) continue
    changed = true
    result.push(item)
  }
  return changed ? result : current
}

/**
 * A layout with what the step changed on it changed, where that is still as `from` has it: its elements and viewports
 * one by one, its other fields each by itself. Itself when nothing of the step is left to do.
 */
function applyLayout(current: Layout, from: Layout, to: Layout, placeable: (element: EditorElement) => boolean): Layout {
  const [now, was, will] = [current, from, to] as unknown as Record<string, unknown>[]
  const fields: Record<string, unknown> = { ...now }
  let changed = false
  for (const key of new Set([...Object.keys(was), ...Object.keys(will)])) {
    if (key === 'id' || key === 'elements' || key === 'viewports' || same(was[key], will[key]) || !same(now[key], was[key])) continue
    changed = true
    if (will[key] === undefined) delete fields[key]
    else fields[key] = will[key]
  }
  const elements = applyItems(current.elements, from.elements, to.elements, undefined, placeable)
  const viewports = applyItems(current.viewports, from.viewports, to.viewports)
  if (!changed && elements === current.elements && viewports === current.viewports) return current
  return { ...(fields as unknown as Layout), elements, viewports }
}

/** The layouts with the step taken on each, and those it adds or takes away, as long as nobody has changed them. */
function applyLayouts(
  current: readonly Layout[],
  from: readonly Layout[],
  to: readonly Layout[],
  placeable: (element: EditorElement) => boolean,
): readonly Layout[] {
  const before = new Map(from.map((layout) => [layout.id, layout]))
  const after = new Map(to.map((layout) => [layout.id, layout]))
  const merged = current.map((layout) => {
    const [was, will] = [before.get(layout.id), after.get(layout.id)]
    return was && will && was !== will ? applyLayout(layout, was, will, placeable) : layout
  })
  const kept = merged.some((layout, index) => layout !== current[index]) ? merged : current
  // Whole layouts come and go as items do: one another has changed since stays.
  const gone = from.filter((layout) => !after.has(layout.id))
  const come = to.filter((layout) => !before.has(layout.id))
  return applyItems(kept, gone, come, undefined, (layout) => layout.elements.every(placeable))
}

/**
 * Whether the step worked on a layout that is not in the document any more: there is nothing of that to take back, and
 * what came before it is not what was asked for.
 */
export function stepLostItsLayout(current: EditorDocument, from: EditorDocument, to: EditorDocument): boolean {
  return (from.layouts ?? []).some((was) => {
    const will = to.layouts?.find((layout) => layout.id === was.id)
    return (!will || !same(was, will)) && !current.layouts?.some((layout) => layout.id === was.id)
  })
}

/**
 * The document with a list that may be left out altogether. Where nothing is in it, it is there or not as the step
 * says, as long as that is still as `from` has it.
 */
function withList<K extends 'dimensionStyles' | 'layouts'>(
  document: EditorDocument,
  key: K,
  was: readonly Item[],
  list: readonly Item[],
  from: EditorDocument,
  to: EditorDocument,
): EditorDocument {
  const turned = (from[key] === undefined) !== (to[key] === undefined) && (document[key] === undefined) === (from[key] === undefined)
  if (list === was && !(turned && list.length === 0)) return document
  const next = { ...document, [key]: list }
  if (list.length === 0 && to[key] === undefined) delete next[key]
  return next
}

const SETTINGS = ['units', 'drawingScale', 'extra'] as const

/**
 * Takes one step of a history on a document that may have been changed by others since: what the step changed from
 * `from` to `to` is changed, unless it is no longer as `from` has it. So undoing (`from` after, `to` before) and redoing
 * never take back anyone else's change. Returns `current` itself when nothing of the step is left to do.
 */
export function applyStep(current: EditorDocument, from: EditorDocument, to: EditorDocument): EditorDocument {
  // Nothing has happened since: the other side of the step is the document.
  if (current === from) return current.version === to.version ? to : { ...to, version: current.version }

  // Layers and blocks first get what they regain, so that elements coming back find them.
  const currentLayers = current.layers ?? []
  const currentBlocks = current.blocks ?? []
  const added = <T extends Item>(list: readonly T[], was: readonly T[], will: readonly T[]) =>
    applyItems(list, was, [...was, ...will.filter((item) => !was.some((other) => other.id === item.id))])
  const layersBack = added(currentLayers, from.layers ?? [], to.layers ?? [])
  const blocksBack = added(currentBlocks, from.blocks ?? [], to.blocks ?? [])

  const blockIds = new Set(blocksBack.map((block) => block.id))
  const placeable = (element: EditorElement) => element.type !== 'insert' || blockIds.has(element.blockId)
  const currentStyles = current.dimensionStyles ?? []
  const stylesBack = added(currentStyles, from.dimensionStyles ?? [], to.dimensionStyles ?? [])
  const elements = applyItems(current.elements, from.elements, to.elements, undefined, placeable)
  const currentLayouts = current.layouts ?? []
  const layouts = applyLayouts(currentLayouts, from.layouts ?? [], to.layouts ?? [], placeable)

  // Then what the step takes away goes, unless something still there uses it, on a layout too.
  const drawn = [...elements, ...layouts.flatMap((layout) => layout.elements)]
  const inBlocks = blocksBack.flatMap((block) => block.elements)
  const usedBlocks = new Set([...drawn, ...inBlocks].flatMap((element) => (element.type === 'insert' ? [element.blockId] : [])))
  const usedStyles = new Set(
    [...drawn, ...inBlocks].map((element) => (element.type === 'dimension' || element.type === 'leader' ? element.styleId : undefined)),
  )
  const styles = applyItems(stylesBack, from.dimensionStyles ?? [], to.dimensionStyles ?? [], (style) => usedStyles.has(style.id))
  const blocks = applyItems(blocksBack, from.blocks ?? [], to.blocks ?? [], (block) => usedBlocks.has(block.id))
  // What the blocks that stay draw on counts too.
  const usedLayers = new Set([...drawn, ...blocks.flatMap((block) => block.elements)].map((element) => element.layerId))
  const layers = applyItems(layersBack, from.layers ?? [], to.layers ?? [], (layer) => usedLayers.has(layer.id))

  let next = current
  if (elements !== current.elements) next = { ...next, elements }
  if (layers !== currentLayers) next = { ...next, layers }
  if (blocks !== currentBlocks) next = { ...next, blocks }
  next = withList(next, 'dimensionStyles', currentStyles, styles, from, to)
  // For layouts, none at all and an empty list are told apart, so that has to come back too.
  next = withList(next, 'layouts', currentLayouts, layouts, from, to)
  for (const key of SETTINGS) {
    if (same(from[key], to[key]) || !same(current[key], from[key])) continue
    next = { ...next, [key]: to[key] }
    if (to[key] === undefined) delete next[key]
  }
  if (next !== current && from.nextElementSeq !== to.nextElementSeq) {
    // Never lower: someone else may have used the numbers in between.
    next = { ...next, nextElementSeq: Math.max(current.nextElementSeq, to.nextElementSeq) }
  }
  return next
}
