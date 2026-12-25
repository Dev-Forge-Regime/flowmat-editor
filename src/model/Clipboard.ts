import { scaleElementsAbout } from '../edit/Transforms'
import { getElementBounds } from '../geometry/Bounds'
import { unionBoxes } from '../geometry/Box2'
import { translateElement } from '../geometry/Transform'
import type { Vec2 } from '../geometry/Vec2'
import type { BlockDefinition } from './Block'
import { DIMENSION_STYLE_LOOK, isAnnotation, keepPaperSize, type DimensionStyleDefinition } from './DimensionStyles'
import { createEmptyEditorDocument, type EditorDocument, type LengthUnit } from './EditorDocument'
import { fromSerializedEditorDocument, toSerializedEditorDocument } from './EditorDocumentSerializer'
import type { EditorElement } from './EditorElement'
import type { EditorLayer } from './EditorLayer'
import { createElementId, type ElementId } from './ElementId'
import { renameElementIds } from './ElementRefs'
import { allElements } from './Layout'

/** What was copied: a drawing of just those elements with the layers, blocks and dimension styles they use, and the point to place by. */
export interface ClipboardContent {
  document: EditorDocument
  base: Vec2
}

/** The most text read from a clipboard, and the most elements taken from it. */
export const CLIPBOARD_LIMIT = 5_000_000
const MOST_ELEMENTS = 20_000
const MARK = 'flowmat-clipboard'
const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }

/** The blocks an element list draws, and those they draw, inner ones first. */
function blocksUsed(elements: readonly EditorElement[], blocks: readonly BlockDefinition[]): BlockDefinition[] {
  const used: BlockDefinition[] = []
  const seen = new Set<string>()
  const visit = (list: readonly EditorElement[]) => {
    for (const element of list) {
      if (element.type !== 'insert' || seen.has(element.blockId)) continue
      seen.add(element.blockId)
      const block = blocks.find((entry) => entry.id === element.blockId)
      if (!block) continue
      visit(block.elements)
      used.push(block)
    }
  }
  visit(elements)
  return used
}

/**
 * Whether an element can be taken along: an insert whose block is missing cannot, or it would show whatever block the
 * drawing it is pasted into has under that id.
 */
const complete = (blocks: readonly BlockDefinition[]) => {
  const there = new Set(blocks.map((block) => block.id))
  return (element: EditorElement) => element.type !== 'insert' || there.has(element.blockId)
}

/**
 * The chosen elements as something to paste; null when none are chosen. Without a base point the lower left corner of
 * what was chosen is it.
 */
export function copyElements(document: EditorDocument, ids: readonly ElementId[], base?: Vec2): ClipboardContent | null {
  const chosen = new Set(ids)
  const whole = complete(document.blocks ?? [])
  const taken = document.elements.filter(
    (element) =>
      chosen.has(element.id) && whole(element) && (element.type !== 'group' || element.childIds.every((id) => chosen.has(id))),
  )
  if (taken.length === 0) return null
  const inside = new Set(taken.map((element) => element.id))
  const elements = taken.map((element) => renameElementIds(element, (id) => (inside.has(id) ? id : null)))
  const blocks = blocksUsed(elements, document.blocks ?? []).map((block) => ({ ...block, elements: block.elements.filter(whole) }))
  const layerIds = new Set([...elements, ...blocks.flatMap((block) => block.elements)].map((element) => element.layerId))
  const layers = (document.layers ?? []).filter((layer) => layerIds.has(layer.id))
  const styleIds = new Set([...elements, ...blocks.flatMap((block) => block.elements)].map((element) => (isAnnotation(element) ? element.styleId : undefined)))
  const styles = (document.dimensionStyles ?? []).filter((style) => styleIds.has(style.id))
  const box = unionBoxes(elements.filter((element) => element.type !== 'group').map(getElementBounds))
  return {
    base: base ?? (box ? { x: box.x, y: box.y + box.height } : { x: 0, y: 0 }),
    document: {
      ...createEmptyEditorDocument(),
      elements,
      ...(document.units === undefined ? null : { units: document.units }),
      ...(layers.length ? { layers } : null),
      ...(blocks.length ? { blocks } : null),
      // The scale says how large on paper what a style wrote is.
      ...(styles.length ? { dimensionStyles: styles, ...(document.drawingScale === undefined ? null : { drawingScale: document.drawingScale }) } : null),
    },
  }
}

export function writeClipboard({ document, base }: ClipboardContent): string {
  return JSON.stringify({ type: MARK, version: 1, base, document: toSerializedEditorDocument(document) })
}

/**
 * What a clipboard's text holds, or null when it is not a copy of this editor's that passes the checks a document read
 * from anywhere has to pass. The text is not trusted.
 */
export function readClipboard(text: string): ClipboardContent | null {
  if (text.length > CLIPBOARD_LIMIT) return null
  try {
    const value = JSON.parse(text) as { type?: unknown; version?: unknown; base?: { x?: unknown; y?: unknown }; document?: unknown }
    if (value?.type !== MARK || value.version !== 1) return null
    const { x, y } = value.base ?? {}
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null
    const document = fromSerializedEditorDocument(value.document)
    const inBlocks = (document.blocks ?? []).flatMap((block) => block.elements)
    const elements = document.elements.length + inBlocks.length
    const whole = complete(document.blocks ?? [])
    if (!document.elements.every(whole) || !inBlocks.every(whole)) return null
    return document.elements.length > 0 && elements <= MOST_ELEMENTS ? { document, base: { x, y } } : null
  } catch {
    return null
  }
}

/** Keys in one order, so that two ways of writing the same thing compare equal. */
const written = (value: unknown): string =>
  JSON.stringify(value, (_, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  )

/** Whether a name is `name`, or what an earlier paste had to call it. */
const namedFor = (entry: string, name: string) => {
  const plain = (value: string) => value.toUpperCase().replace(/ \(\d+\)$/, '')
  return entry.toUpperCase() === name.toUpperCase() || plain(entry) === name.toUpperCase()
}

function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((entry) => entry.toUpperCase()))
  let free = name
  for (let copy = 2; used.has(free.toUpperCase()); copy += 1) free = `${name} (${copy})`
  return free
}

function freeKey(prefix: string, wanted: string, taken: readonly string[]): string {
  if (!taken.includes(wanted)) return wanted
  let number = 1
  while (taken.includes(`${prefix}-${number}`)) number += 1
  return `${prefix}-${number}`
}

/**
 * The document with a copy's elements placed so that its base point is at `at`, under new ids, and the ids of what was
 * added. Layers, blocks and dimension styles come along; one that has a name the document uses for something else is
 * given a new name. Between drawings with different units the copy keeps its real size, and what was drawn in a
 * dimension style keeps the size of its lettering and arrowheads on paper.
 */
export function pasteClipboard(
  document: EditorDocument,
  content: ClipboardContent,
  at: Vec2,
): { document: EditorDocument; ids: ElementId[] } {
  const source = content.document

  const layers = [...(document.layers ?? [])]
  const layerIds = new Map<string, string>()
  const look = ({ color, lineType, lineWeight }: EditorLayer) => written({ color, lineType: lineType ?? 'solid', lineWeight })
  for (const layer of source.layers ?? []) {
    const same = layers.find((entry) => namedFor(entry.name, layer.name) && look(entry) === look(layer))
    if (same) {
      layerIds.set(layer.id, same.id)
      continue
    }
    const id = freeKey('layer', layer.id, layers.map((entry) => entry.id))
    layers.push({ ...layer, id, name: freeName(layer.name, layers.map((entry) => entry.name)) })
    layerIds.set(layer.id, id)
  }
  const onLayer = <T extends EditorElement>(element: T): T => {
    if (element.layerId == null) return element
    const id = layerIds.get(element.layerId)
    if (id !== undefined) return { ...element, layerId: id }
    const { layerId: _, ...rest } = element
    return rest as T
  }

  const styles = [...(document.dimensionStyles ?? [])]
  const styleIds = new Map<string, string>()
  const styleLook = (style: DimensionStyleDefinition) => written(DIMENSION_STYLE_LOOK.map((key) => style[key] ?? null))
  for (const style of source.dimensionStyles ?? []) {
    const same = styles.find((entry) => namedFor(entry.name, style.name) && styleLook(entry) === styleLook(style))
    if (same) {
      styleIds.set(style.id, same.id)
      continue
    }
    const id = freeKey('dimstyle', style.id, styles.map((entry) => entry.id))
    styles.push({ ...style, id, name: freeName(style.name, styles.map((entry) => entry.name)) })
    styleIds.set(style.id, id)
  }
  // A style the copy does not bring is let go of, not taken for whatever has its id here.
  const inStyle = <T extends EditorElement>(element: T): T => {
    if (!isAnnotation(element) || element.styleId === undefined) return element
    const { styleId, ...rest } = element
    const id = styleIds.get(styleId)
    return (id === undefined ? rest : { ...rest, styleId: id }) as T
  }

  const blocks = [...(document.blocks ?? [])]
  const blockIds = new Map<string, string>()
  const inBlocks = <T extends EditorElement>(element: T): T =>
    element.type === 'insert' ? ({ ...element, blockId: blockIds.get(element.blockId) ?? element.blockId } as T) : element
  for (const block of blocksUsed(source.elements, source.blocks ?? [])) {
    const moved = { ...block, elements: block.elements.map((element) => inStyle(inBlocks(onLayer(element)))) }
    const body = ({ base, elements, attributeDefinitions }: BlockDefinition) => written({ base, elements, attributeDefinitions })
    const same = blocks.find((entry) => namedFor(entry.name, block.name) && body(entry) === body(moved))
    if (same) {
      blockIds.set(block.id, same.id)
      continue
    }
    const id = freeKey('block', block.id, blocks.map((entry) => entry.id))
    blocks.push({ ...moved, id, name: freeName(block.name, blocks.map((entry) => entry.name)) })
    blockIds.set(block.id, id)
  }

  const taken = new Set(allElements(document).map((element) => element.id))
  let sequence = Math.max(1, document.nextElementSeq)
  const renamed = new Map<ElementId, ElementId>()
  for (const element of source.elements) {
    const prefix = element.type === 'group' || element.type === 'insert' || element.type === 'dimension' ? element.type : 'shape'
    while (taken.has(createElementId(sequence, prefix))) sequence += 1
    renamed.set(element.id, createElementId(sequence, prefix))
    sequence += 1
  }

  // A unit of the source in units of the document; drawings that do not say are taken as they are.
  const factor = source.units && document.units ? MILLIMETRES[source.units] / MILLIMETRES[document.units] : 1
  let elements: EditorElement[] = source.elements.map((element) => {
    const taken = inBlocks(onLayer(renameElementIds(element, (id) => renamed.get(id) ?? null)))
    return isAnnotation(taken) && taken.styleId !== undefined ? inStyle(keepPaperSize(taken, source, document)) : inStyle(taken)
  })
  if (factor !== 1) {
    elements = scaleElementsAbout(elements, content.base, factor).map((element) =>
      'style' in element && 'hatch' in element.style && element.style.hatch
        ? ({ ...element, style: { ...element.style, hatch: { ...element.style.hatch, spacing: element.style.hatch.spacing * factor } } } as EditorElement)
        : element,
    )
  }
  const by = { x: at.x - content.base.x, y: at.y - content.base.y }
  const top = Math.max(0, ...document.elements.map((element) => element.order))
  const order = new Map(
    [...elements].sort((a, b) => a.order - b.order).map((element, index) => [element.id, top + index + 1]),
  )
  const placed = elements.map((element) => ({ ...translateElement(element, by), order: order.get(element.id)! }))

  return {
    ids: placed.map((element) => element.id),
    document: {
      ...document,
      elements: [...document.elements, ...placed],
      ...(layers.length ? { layers } : null),
      ...(blocks.length ? { blocks } : null),
      ...(styles.length ? { dimensionStyles: styles } : null),
      nextElementSeq: sequence,
    },
  }
}
