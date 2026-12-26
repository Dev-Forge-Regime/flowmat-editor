import { getTableGeometry, tableCellBox } from '../geometry/Table'
import { isConstructionLine } from '../geometry/Construction'
import { placeElements } from '../edit/Transforms'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { estimateTextWidth, placeByPoint } from '../elements/TextLayout'
import { findTopmostElementAtPoint } from '../geometry/HitTest'
import { boxFromPoints, unionBoxes, type Box2 } from '../geometry/Box2'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import { getElementPath } from '../edit/Path'
import { getPolylineBounds } from '../geometry/Arc'
import type { EditorDocument } from './EditorDocument'
import type { TableElement, EditorElement, InsertElement, TextElement } from './EditorElement'
import { applyLayers, type EditorLayer } from './EditorLayer'
import { createElementId, toElementId, type ElementId } from './ElementId'

/** ATTDEF: a named piece of text of a block, whose value each insert of it gives. */
export interface AttributeDefinition {
  tag: string
  /** What to ask for when a value is wanted. */
  prompt?: string
  /** Shown by an insert that says nothing of its own. */
  default?: string
  /** Where its baseline starts, in the block's own coordinates. */
  at: Vec2
  fontSize: number
  /** Degrees clockwise. */
  rotation?: number
  /** A hidden one is kept with each insert but not drawn. */
  visible: boolean
}

/** A named group of elements that can be placed many times. */
export interface BlockDefinition {
  id: string
  name: string
  /** The point that lands where an insert is placed, in the block's own coordinates. */
  base: Vec2
  /** In the block's own coordinates, whose origin is the top left of an insert's box. */
  elements: readonly EditorElement[]
  attributeDefinitions?: readonly AttributeDefinition[]
}

/** How deep blocks may hold blocks. */
export const MAX_BLOCK_DEPTH = 16
/** How many elements the inserts of one drawing may expand to; what is over is not drawn. */
const MOST_EXPANDED = 100_000

export function getBlockById(blocks: readonly BlockDefinition[] | undefined, id: string): BlockDefinition | undefined {
  return blocks?.find((block) => block.id === id)
}

/**
 * A block that holds itself, directly or through others, or starts a chain of more than `MAX_BLOCK_DEPTH` blocks; null when
 * there is none. Whether there is one does not depend on the order of the blocks. Missing blocks count for nothing.
 */
export function findBlockCycle(blocks: readonly BlockDefinition[]): string | null {
  const byId = new Map(blocks.map((block) => [block.id, block]))
  /** The longest chain of blocks starting at each one already looked at. */
  const heights = new Map<string, number>()
  const open = new Set<string>()
  let offending: string | null = null

  const height = (id: string): number => {
    const known = heights.get(id)
    if (known !== undefined) return known
    const block = byId.get(id)
    if (!block || offending !== null) return 0
    // Open already: it holds itself. More open than the limit: too deep, and no need to walk on.
    if (open.has(id) || open.size >= MAX_BLOCK_DEPTH) {
      offending = id
      return 0
    }
    open.add(id)
    let below = 0
    for (const element of block.elements) {
      if (element.type === 'insert') below = Math.max(below, height(element.blockId))
    }
    open.delete(id)
    heights.set(id, below + 1)
    if (below + 1 > MAX_BLOCK_DEPTH && offending === null) offending = id
    return below + 1
  }

  for (const block of blocks) {
    height(block.id)
    if (offending !== null) return offending
  }
  return null
}

/** Where a point of an insert's block, already scaled, lands on the canvas. */
export function placeInBox(insert: Pick<InsertElement, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'mirrored'>): (point: Vec2) => Vec2 {
  const place = toCanvasPoint(insert)
  return insert.mirrored ? (point) => place({ x: insert.width - point.x, y: point.y }) : place
}

/** The elements of an insert's block where the insert puts them. */
function placeBlock(insert: InsertElement, elements: readonly EditorElement[]): EditorElement[] {
  const scale = Number.isFinite(insert.scale) && insert.scale > 0 ? insert.scale : 1
  const place = placeInBox(insert)
  const placed = placeElements(elements, {
    map: (point) => place({ x: point.x * scale, y: point.y * scale }),
    // Flipping left to right is flipping top to bottom and turning half round.
    turn: (rotation) => (insert.mirrored ? insert.rotation + 180 - rotation : insert.rotation + rotation),
    scale,
    mirrored: insert.mirrored === true,
  })
  if (!insert.mirrored) return placed
  // A symbol flips whole, hatching included.
  return placed.map((element) =>
    'style' in element && 'hatch' in element.style && element.style.hatch
      ? ({ ...element, style: { ...element.style, hatch: { ...element.style.hatch, angle: -element.style.hatch.angle } } } as EditorElement)
      : element,
  )
}

/**
 * The texts an insert shows for its block's attribute definitions, in the block's coordinates. With `hidden`, those not
 * drawn and those without words too.
 */
function attributeTexts(insert: InsertElement, block: BlockDefinition, hidden = false): TextElement[] {
  return (block.attributeDefinitions ?? []).flatMap((definition) => {
    const words = insert.attributes?.[definition.tag] ?? definition.default ?? ''
    if (!hidden && (!definition.visible || words.trim() === '')) return []
    const { fontSize } = definition
    const box = {
      width: Math.max(fontSize, estimateTextWidth(words, fontSize)),
      height: fontSize * 1.3,
      rotation: definition.rotation ?? 0,
    }
    return [
      createTextElement({
        id: toElementId(`attribute-${definition.tag}`),
        ...placeByPoint(box, { x: 0, y: fontSize }, definition.at),
        ...box,
        text: words,
        style: { fontSize },
        // Ink, or the colour of the insert's layer.
        byLayer: { color: true },
        ...(insert.layerId === undefined ? null : { layerId: insert.layerId }),
      }),
    ]
  })
}

/** An insert's attribute texts where it puts them, the hidden ones too; in the order of the block's definitions. */
export function placeAttributes(insert: InsertElement, block: BlockDefinition): TextElement[] {
  return placeBlock(insert, attributeTexts(insert, block, true)) as TextElement[]
}

/** A point of the canvas in the coordinates of an insert's block. */
export function toBlockPoint(insert: InsertElement, point: Vec2): Vec2 {
  const radians = (-insert.rotation * Math.PI) / 180
  const dx = point.x - insert.x - insert.width / 2
  const dy = point.y - insert.y - insert.height / 2
  const x = insert.width / 2 + dx * Math.cos(radians) - dy * Math.sin(radians)
  const y = insert.height / 2 + dx * Math.sin(radians) + dy * Math.cos(radians)
  return { x: (insert.mirrored ? insert.width - x : x) / insert.scale + 0, y: y / insert.scale + 0 }
}

/** Gives a block its attribute definitions; with none, the field is removed. */
export function setAttributeDefinitions(
  document: EditorDocument,
  blockId: string,
  definitions: readonly AttributeDefinition[],
): EditorDocument {
  return {
    ...document,
    blocks: document.blocks?.map((block) => {
      if (block.id !== blockId) return block
      const { attributeDefinitions: _, ...rest } = block
      return definitions.length > 0 ? { ...rest, attributeDefinitions: [...definitions] } : rest
    }),
  }
}

/**
 * Replaces each insert with the elements of its block, where they stand on the canvas. They carry the insert's id and
 * order, so that drawing, hit testing and snapping can treat them as the insert. An insert whose block is missing becomes a
 * crossed box. Elements inside with no layer of their own follow the insert's layer.
 */
export function explodeInserts(
  elements: readonly EditorElement[],
  blocks: readonly BlockDefinition[] | undefined,
  layers?: readonly EditorLayer[],
): EditorElement[] {
  const budget = { left: MOST_EXPANDED }
  const expand = (element: EditorElement, seen: ReadonlySet<string>): EditorElement[] => {
    if (element.type !== 'insert') return [element]
    const block = getBlockById(blocks, element.blockId)
    if (!block) return placeholder(element)
    if (seen.has(block.id) || seen.size >= MAX_BLOCK_DEPTH) return []
    const inner = new Set(seen).add(block.id)
    const followed = block.elements.map((child) =>
      child.layerId == null && child.byLayer && element.layerId != null ? { ...child, layerId: element.layerId } : child,
    )
    const children = applyLayers([...followed, ...attributeTexts(element, block)], layers)
      .filter((child) => !child.hidden && child.type !== 'group')
      .slice()
      .sort((a, b) => a.order - b.order)
      .flatMap((child) => expand(child, inner))
      .slice(0, Math.max(0, budget.left))
    budget.left -= children.length
    return placeBlock(element, children).map((child) => ({
      ...child,
      id: element.id,
      order: element.order,
      opacity: child.opacity * element.opacity,
      parentId: element.parentId,
      locked: element.locked,
    }))
  }
  return elements.flatMap((element) => (element.hidden ? [element] : expand(element, new Set())))
}

/**
 * The element under a point, as a person picks it: an insert by what its block draws, not by its box, so that a large one
 * does not take every click inside it. Hidden and locked elements and layers are passed over.
 */
export function pickElement(document: EditorDocument, point: Vec2, tolerance?: number): EditorElement | null {
  const drawn = getDrawnElements(document).filter((element) => !element.hidden && !element.locked)
  let hit = findTopmostElementAtPoint(drawn, point, { tolerance })
  // An empty place of a table without a fill shows what lies under it, so that is what is picked, if anything is there.
  if (hit?.type === 'table' && isBare(hit, point, tolerance)) {
    const clear = hit
    hit = findTopmostElementAtPoint(drawn.filter((element) => element !== clear), point, { tolerance }) ?? clear
  }
  return hit ? (document.elements.find((element) => element.id === hit.id) ?? null) : null
}

/** Whether a point is in a table without a fill, away from its lines and from the cells that hold words. */
function isBare(table: TableElement, point: Vec2, tolerance = 6): boolean {
  if (table.style.fill !== undefined && table.style.fill !== 'none' && table.style.fill !== 'transparent') return false
  const middle = toCanvasPoint(table)({ x: table.width / 2, y: table.height / 2 })
  const radians = (-table.rotation * Math.PI) / 180
  const x = table.width / 2 + (point.x - middle.x) * Math.cos(radians) - (point.y - middle.y) * Math.sin(radians)
  const y = table.height / 2 + (point.x - middle.x) * Math.sin(radians) + (point.y - middle.y) * Math.cos(radians)
  const onLine = getTableGeometry(table).lines.some(
    ([a, b]) =>
      x >= Math.min(a.x, b.x) - tolerance && x <= Math.max(a.x, b.x) + tolerance &&
      y >= Math.min(a.y, b.y) - tolerance && y <= Math.max(a.y, b.y) + tolerance,
  )
  const written = table.cells.some((cell) => {
    if (cell.text === '') return false
    const box = tableCellBox(table, cell)
    return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
  })
  return !onLine && !written
}

/** The document's elements as they are drawn: layers applied and inserts opened. For snapping and cutting. */
export function getDrawnElements(document: EditorDocument): EditorElement[] {
  const { elements, layers, blocks } = document
  const known = drawnElements.get(elements)
  if (known && known.layers === layers && known.blocks === blocks) return known.drawn
  const drawn = explodeInserts(applyLayers(elements, layers), blocks, layers)
  drawnElements.set(elements, { layers, blocks, drawn })
  return drawn
}

/** Pointer moves ask for the same drawing over and over. */
const drawnElements = new WeakMap<
  readonly EditorElement[],
  { layers: EditorDocument['layers']; blocks: EditorDocument['blocks']; drawn: EditorElement[] }
>()

function placeholder(element: InsertElement): EditorElement[] {
  const width = element.width > 0 ? element.width : 24
  const height = element.height > 0 ? element.height : 24
  const place = toCanvasPoint(element)
  const style = { stroke: '#9ca3af', strokeWidth: 1, strokeStyle: 'dashed' as const, opacity: 1 }
  const base = { id: element.id, order: element.order }
  const box = createRectangleElement({ ...base, x: element.x, y: element.y, width, height, rotation: element.rotation, style: { ...style, fill: 'none' } })
  return [
    box,
    createLineElement({ ...base, start: place({ x: 0, y: 0 }), end: place({ x: width, y: height }), style }),
    createLineElement({ ...base, start: place({ x: width, y: 0 }), end: place({ x: 0, y: height }), style }),
  ]
}

/** The box around what the elements draw, in the coordinates they are given in. */
function contentBox(elements: readonly EditorElement[], blocks: readonly BlockDefinition[] | undefined): Box2 {
  const boxes = explodeInserts(elements, blocks).map((element) => {
    // A construction line counts by the points that give it, not by how far it runs.
    const path = isConstructionLine(element) ? null : getElementPath(element)
    if (path) return getPolylineBounds(path.points, path.closed)
    const place = toCanvasPoint(element)
    // A leader's further lines may reach past its box.
    const reaching = element.type === 'leader' ? (element.branches ?? []).flat() : []
    return boxFromPoints(
      [{ x: 0, y: 0 }, { x: element.width, y: 0 }, { x: element.width, y: element.height }, { x: 0, y: element.height }, ...reaching].map(place),
    )
  })
  return unionBoxes(boxes)
}

/** A definition from elements placed anywhere: moved so that their box starts at the origin. */
export function createBlock(
  input: {
    id: string
    name: string
    base: Vec2
    elements: readonly EditorElement[]
    attributeDefinitions?: readonly AttributeDefinition[]
  },
  blocks?: readonly BlockDefinition[],
): BlockDefinition {
  // A block of attributes alone starts at its base point.
  const box = input.elements.length > 0 ? contentBox(input.elements, blocks) : { ...input.base, width: 0, height: 0 }
  return {
    id: input.id,
    name: input.name,
    base: { x: input.base.x - box.x, y: input.base.y - box.y },
    elements: input.elements.map((element) => {
      const moved = { ...element, x: element.x - box.x, y: element.y - box.y, parentId: null }
      // Nothing inside a block follows anything.
      if (moved.type === 'dimension') delete moved.anchors
      return moved.type === 'line' ? { ...moved, startBinding: null, endBinding: null } : moved
    }),
    ...(input.attributeDefinitions?.length
      ? {
          attributeDefinitions: input.attributeDefinitions.map((definition) => ({
            ...definition,
            at: { x: definition.at.x - box.x, y: definition.at.y - box.y },
          })),
        }
      : null),
  }
}

export interface InsertOptions {
  id: ElementId
  /** Where the block's base point lands. */
  at: Vec2
  scale?: number
  rotation?: number
  attributes?: Readonly<Record<string, string>>
  mirrored?: boolean
  order?: number
  layerId?: string | null
}

/** An insert of a block with its base point at `at`, turned about that point. */
export function createInsertElement(
  block: BlockDefinition,
  options: InsertOptions,
  blocks?: readonly BlockDefinition[],
): InsertElement {
  const scale = options.scale !== undefined && options.scale > 0 ? options.scale : 1
  const rotation = options.rotation ?? 0
  const box = contentBox(block.elements, blocks)
  const width = Math.max(0, box.x + box.width) * scale
  const height = Math.max(0, box.y + box.height) * scale
  // The turn is about the box's middle, so find the corner that leaves the base point where it was asked for.
  const turned = placeInBox({ x: 0, y: 0, width, height, rotation, mirrored: options.mirrored })({
    x: block.base.x * scale,
    y: block.base.y * scale,
  })
  return {
    id: options.id,
    type: 'insert',
    blockId: block.id,
    scale,
    ...(options.attributes ? { attributes: { ...options.attributes } } : null),
    ...(options.mirrored ? { mirrored: true } : null),
    x: options.at.x - turned.x,
    y: options.at.y - turned.y,
    width,
    height,
    rotation,
    opacity: 1,
    parentId: null,
    locked: false,
    hidden: false,
    order: options.order ?? 0,
    ...(options.layerId === undefined ? null : { layerId: options.layerId }),
  }
}

/** Where an insert's base point is on the canvas. */
export function getInsertionPoint(element: InsertElement, block: BlockDefinition): Vec2 {
  return placeInBox(element)({ x: block.base.x * element.scale, y: block.base.y * element.scale })
}

/** BLOCK: makes the chosen elements into a definition and puts one insert of it where they were. */
export function makeBlock(
  document: EditorDocument,
  ids: readonly ElementId[],
  name: string,
  base: Vec2,
): { document: EditorDocument; insertId: ElementId } | null {
  const chosen = new Set(ids)
  const elements = document.elements.filter((element) => chosen.has(element.id) && element.type !== 'group')
  if (elements.length === 0 || !name.trim()) return null

  const taken = new Set((document.blocks ?? []).map((block) => block.id))
  let number = 1
  while (taken.has(`block-${number}`)) number += 1
  const block = createBlock({ id: `block-${number}`, name: name.trim(), base, elements }, document.blocks)
  const blocks = [...(document.blocks ?? []), block]

  const { id: insertId, sequence } = freeId(document, 'insert')
  const insert = createInsertElement(block, { id: insertId, at: base, order: Math.max(...elements.map((e) => e.order)) }, blocks)
  return {
    insertId,
    document: {
      ...document,
      blocks,
      elements: [...document.elements.filter((element) => !elements.includes(element)), insert].sort((a, b) => a.order - b.order),
      selectedIds: [],
      nextElementSeq: sequence + 1,
    },
  }
}

/** Gives an insert its attributes; with none, the field is removed. */
export function setAttributes(
  document: EditorDocument,
  id: ElementId,
  attributes: Readonly<Record<string, string>>,
): EditorDocument {
  return {
    ...document,
    elements: document.elements.map((element) => {
      if (element.id !== id || element.type !== 'insert') return element
      const { attributes: _, ...rest } = element
      return Object.keys(attributes).length > 0 ? { ...rest, attributes: { ...attributes } } : rest
    }),
  }
}

/** EXPLODE: replaces an insert by its elements, one level deep, under new ids. */
export function explodeInsert(document: EditorDocument, id: ElementId): { document: EditorDocument; ids: ElementId[] } | null {
  const insert = document.elements.find((element) => element.id === id)
  if (insert?.type !== 'insert') return null
  const block = getBlockById(document.blocks, insert.blockId)
  if (!block) return null

  let sequence = Math.max(1, document.nextElementSeq)
  const taken = new Set(document.elements.map((element) => element.id))
  // What the attributes showed stays, as text.
  const placed = placeBlock(insert, [...block.elements, ...attributeTexts(insert, block)]).map((child) => {
    while (taken.has(createElementId(sequence, 'shape'))) sequence += 1
    const childId = createElementId(sequence, 'shape')
    taken.add(childId)
    const layerId = child.layerId ?? insert.layerId
    return { ...child, id: childId, order: insert.order, parentId: null, ...(layerId === undefined ? null : { layerId }) }
  })
  return {
    ids: placed.map((element) => element.id),
    document: {
      ...document,
      elements: document.elements.flatMap((element) => (element.id === id ? placed : [element])),
      nextElementSeq: sequence + 1,
    },
  }
}

function freeId(document: EditorDocument, prefix: string): { id: ElementId; sequence: number } {
  const taken = new Set(document.elements.map((element) => element.id))
  let sequence = Math.max(1, document.nextElementSeq)
  while (taken.has(createElementId(sequence, prefix)) || taken.has(toElementId(`shape-${sequence}`))) sequence += 1
  return { id: createElementId(sequence, prefix), sequence }
}
