import { getGrips } from '../edit/Grips'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import { createLineElement } from '../elements/LineElement'
import type { BlockDefinition } from './Block'
import { isAnnotation, type DimensionStyleDefinition } from './DimensionStyles'
import type { EditorDocument } from './EditorDocument'
import type { DimensionElement, EditorElement, LineElement } from './EditorElement'
import { applyLayers, type EditorLayer } from './EditorLayer'
import type { ElementId } from './ElementId'
import { allElements } from './Layout'
import { renameElementIds } from './ElementRefs'
import { cleanupEmptyEditorGroups } from './EditorGroupOperations'

/** Canvas units two points may be apart and still be the same one. */
const SAME = 1e-6

export interface OverkillOptions {
  /** Canvas units two places or lengths may differ by and still be the same. */
  tolerance?: number
  /** Also join lines of one look that only touch end to end; overlapping ones are joined either way. */
  joinTouching?: boolean
  /** What to look through; everything when left out. */
  ids?: readonly ElementId[]
}

export interface Overkill {
  /** The document with it done; the given one when there is nothing to do. */
  document: EditorDocument
  /** The same as another element in every way but its id and place in the order. */
  duplicates: ElementId[]
  /** Lines of no length. */
  empty: ElementId[]
  /** Lines taken into a longer line that lies along them, which changes to cover them. */
  merged: ElementId[]
}

/** The fields, and the lists of numbers, that say where something is or how long it is. The tolerance is for these. */
const LENGTHS = new Set(['x', 'y', 'width', 'height', 'offset', 'cornerRadius', 'wrapWidth'])
const LENGTH_LISTS = new Set(['columns', 'rows'])

/**
 * A value as text that reads alike for what is alike, and apart from it the lengths it holds, to be compared within
 * the tolerance. Every other number has to be the same, but for the last digits of arithmetic.
 */
function shapeOf(value: unknown): { key: string; lengths: number[] } {
  const lengths: number[] = []
  const read = (entry: unknown, length: boolean): unknown => {
    if (typeof entry === 'number') {
      if (!length) return Math.round(entry * 1e9)
      lengths.push(entry)
      return '#'
    }
    if (Array.isArray(entry)) return entry.map((item) => read(item, length))
    if (!entry || typeof entry !== 'object') return entry
    return Object.fromEntries(
      Object.entries(entry)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, item]) => [name, read(item, LENGTHS.has(name) || LENGTH_LISTS.has(name))]),
    )
  }
  return { key: JSON.stringify(read(value, false)), lengths }
}

function endsOf(line: LineElement): [Vec2, Vec2] {
  const place = toCanvasPoint(line)
  return [place(line.start), place(line.end)]
}

/** All about a line but where it is. */
function lookOf(line: LineElement): string {
  const { id: _, order: __, x: ___, y: ____, width: _____, height: ______, rotation: _______, start: ________, end: _________, ...rest } = line
  return shapeOf(rest).key
}

/** Connectors and lines with arrowheads mean more than where they run, so they are only dropped as exact copies. */
const plain = (line: LineElement) =>
  !line.startBinding && !line.endBinding && line.style.startArrow !== 'arrow' && line.style.endArrow !== 'arrow'

/** The elements that are copies of one higher up, each with the one it is a copy of. */
function copies(fromTop: readonly EditorElement[], tolerance: number): Map<ElementId, ElementId> {
  const found = new Map<ElementId, ElementId>()
  // Those kept, by what they are and by which square of twice the tolerance they are in.
  const kept = new Map<string, { id: ElementId; lengths: number[] }[]>()
  const same = (a: readonly number[], b: readonly number[]) => a.every((value, index) => Math.abs(value - b[index]) <= tolerance)
  for (const element of fromTop) {
    let key: string
    let lengths: number[]
    let turned: number[] | null = null
    let at: [number, number]
    if (element.type === 'line') {
      const [a, b] = endsOf(element)
      key = `line ${lookOf(element)}`
      lengths = [a.x, a.y, b.x, b.y]
      // Drawn the other way round it is the same line, unless it says which end is which.
      if (plain(element)) turned = [b.x, b.y, a.x, a.y]
      at = [(a.x + b.x) / 2, (a.y + b.y) / 2]
    } else {
      const { id: _, order: __, ...rest } = element
      ;({ key, lengths } = shapeOf(rest))
      at = [lengths[0] ?? 0, lengths[1] ?? 0]
    }
    const [cx, cy] = at.map((value) => Math.floor(value / (2 * tolerance)))
    let original: ElementId | undefined
    for (let dx = -1; dx <= 1 && original === undefined; dx++) {
      for (let dy = -1; dy <= 1 && original === undefined; dy++) {
        original = kept
          .get(`${cx + dx} ${cy + dy} ${key}`)
          ?.find((entry) => same(lengths, entry.lengths) || (turned !== null && same(turned, entry.lengths)))?.id
      }
    }
    if (original !== undefined) found.set(element.id, original)
    else {
      const cell = `${cx} ${cy} ${key}`
      const list = kept.get(cell)
      if (list) list.push({ id: element.id, lengths })
      else kept.set(cell, [{ id: element.id, lengths }])
    }
  }
  return found
}

interface Run {
  line: LineElement
  a: Vec2
  b: Vec2
  length: number
}

/** How far along the base a point is, and how far off its endless line. */
function against(base: Run) {
  const [ux, uy] = [(base.b.x - base.a.x) / base.length, (base.b.y - base.a.y) / base.length]
  return {
    along: (point: Vec2) => (point.x - base.a.x) * ux + (point.y - base.a.y) * uy,
    off: (point: Vec2) => Math.abs((point.x - base.a.x) * uy - (point.y - base.a.y) * ux),
  }
}

/** Whether two lines lie along one another within the tolerance, and overlap or, when asked, touch. */
function joins(one: Run, other: Run, tolerance: number, touching: boolean): boolean {
  const [base, line] = one.length >= other.length ? [one, other] : [other, one]
  const { along, off } = against(base)
  if (off(line.a) > tolerance || off(line.b) > tolerance) return false
  const [a, b] = [along(line.a), along(line.b)]
  const shared = Math.min(base.length, Math.max(a, b)) - Math.max(0, Math.min(a, b))
  return touching ? shared >= -tolerance : shared > tolerance
}

/**
 * The lines that may become one, gathered by what overlaps what. Each is put in the squares it crosses, of a grid
 * whose squares are at least as long as it is, so only lines near one another are compared.
 */
function clusters(lines: readonly Run[], tolerance: number, touching: boolean): Run[][] {
  const levels = lines.map((line) => Math.ceil(Math.log2(line.length + 2 * tolerance)))
  const looks = lines.map((line) => lookOf(line.line))
  const cells = (index: number, level: number) => {
    const { a, b } = lines[index]
    const size = 2 ** level
    const span = (from: number, to: number) => {
      const first = Math.floor((Math.min(from, to) - tolerance) / size)
      const last = Math.floor((Math.max(from, to) + tolerance) / size)
      return Array.from({ length: last - first + 1 }, (_, step) => first + step)
    }
    return span(a.x, b.x).flatMap((x) => span(a.y, b.y).map((y) => `${level} ${x} ${y} ${looks[index]}`))
  }
  const grid = new Map<string, number[]>()
  lines.forEach((_, index) => {
    for (const cell of cells(index, levels[index])) {
      const list = grid.get(cell)
      if (list) list.push(index)
      else grid.set(cell, [index])
    }
  })
  const parent = lines.map((_, index) => index)
  const root = (index: number) => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]]
    return index
  }
  const present = [...new Set(levels)]
  lines.forEach((line, index) => {
    for (const level of present) {
      // Shorter lines look for this one; it looks only for those as long or longer.
      if (level < levels[index]) continue
      for (const cell of cells(index, level)) {
        for (const other of grid.get(cell) ?? []) {
          if ((level === levels[index] && other <= index) || root(other) === root(index)) continue
          if (joins(line, lines[other], tolerance, touching)) parent[root(other)] = root(index)
        }
      }
    }
  })
  const found = new Map<number, Run[]>()
  lines.forEach((line, index) => {
    const list = found.get(root(index))
    if (list) list.push(line)
    else found.set(root(index), [line])
  })
  return [...found.values()].filter((list) => list.length > 1)
}

/**
 * The dimension after elements were dropped or lengthened: it stays hung on a point only where that very point is
 * still a grip of the same kind, such as an end, of what takes the element's place. Otherwise it lets go there, and keeps its place and value.
 */
function rehung(
  dimension: DimensionElement,
  gone: ReadonlyMap<ElementId, ElementId | null>,
  after: ReadonlyMap<ElementId, EditorElement>,
  blocks: EditorDocument['blocks'],
): DimensionElement {
  const anchors = dimension.anchors
  if (!anchors) return dimension
  const place = toCanvasPoint(dimension)
  const near = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) <= SAME && Math.abs(a.y - b.y) <= SAME
  const kept: NonNullable<DimensionElement['anchors']> = {}
  let changed = false
  for (const key of ['from', 'to', 'vertex'] as const) {
    const anchor = anchors[key]
    if (!anchor) continue
    const id = gone.has(anchor.elementId) ? gone.get(anchor.elementId)! : anchor.elementId
    const target = id === null ? undefined : after.get(id)
    const local = dimension[key]
    if (!target || !local) {
      // What was not touched stays as it was written.
      if (id === anchor.elementId) kept[key] = anchor
      else changed = true
      continue
    }
    const point = place(local)
    const there = getGrips(target, blocks).filter((grip) => anchor.grip.startsWith(`${grip.kind}-`) && near(grip.point, point))
    const grip = there.find((entry) => entry.id === anchor.grip) ?? there[0]
    // A radius also measures: the circle that takes its place has to be as large.
    const sized =
      (dimension.kind !== 'radius' && dimension.kind !== 'diameter') || key !== 'from' ||
      (target.type === 'ellipse' && Math.abs(target.width / 2 - Math.hypot(dimension.to.x - local.x, dimension.to.y - local.y)) <= SAME)
    if (!grip || !sized) {
      changed = true
      continue
    }
    kept[key] = grip.id === anchor.grip && target.id === anchor.elementId ? anchor : { elementId: target.id, grip: grip.id }
    changed ||= kept[key] !== anchor
  }
  if (!changed) return dimension
  const { anchors: _, ...rest } = dimension
  return Object.keys(kept).length > 0 ? { ...rest, anchors: kept } : rest
}

/**
 * OVERKILL: drops lines of no length and exact copies, keeping the one drawn on top, and makes one line of lines of the
 * same look, layer and group that lie along each other. The tolerance is for places and lengths only. Locked elements
 * and hidden ones are left as they are. A dimension or connector on a dropped element goes over to the one kept; a
 * dimension lets go where the point it measures is no longer a point of it. Run the result through
 * `updateAnchoredDimensions`.
 */
export function findOverkill(document: EditorDocument, options: OverkillOptions = {}): Overkill {
  const tolerance = options.tolerance !== undefined && options.tolerance > 0 ? options.tolerance : SAME
  const wanted = options.ids ? new Set(options.ids) : null
  const open = new Set(
    applyLayers(document.elements, document.layers)
      .filter((element) => !element.hidden && !element.locked && element.type !== 'group' && (!wanted || wanted.has(element.id)))
      .map((element) => element.id),
  )
  /** What each dropped element's place is taken by; null where nothing takes it. */
  const gone = new Map<ElementId, ElementId | null>()
  const changed = new Map<ElementId, LineElement>()
  const result: Overkill = { document, duplicates: [], empty: [], merged: [] }

  // From the top, so that the one kept is the one that shows.
  const fromTop = [...document.elements].reverse().sort((a, b) => b.order - a.order)
  const looked = fromTop.filter((element) => {
    if (!open.has(element.id)) return false
    if (element.type !== 'line') return true
    const [a, b] = endsOf(element)
    if (Math.hypot(b.x - a.x, b.y - a.y) > tolerance) return true
    gone.set(element.id, null)
    result.empty.push(element.id)
    return false
  })
  for (const [id, original] of copies(looked, tolerance)) {
    gone.set(id, original)
    result.duplicates.push(id)
  }

  const lines = looked.flatMap((element) => {
    if (element.type !== 'line' || gone.has(element.id) || !plain(element)) return []
    const [a, b] = endsOf(element)
    return [{ line: element, a, b, length: Math.hypot(b.x - a.x, b.y - a.y) }]
  })
  const merge = (members: readonly Run[], base: Run) => {
    const { along } = against(base)
    const spans = members
      .map(({ line, a, b }) => (along(a) <= along(b) ? { line, a, b, from: along(a), to: along(b) } : { line, a: b, b: a, from: along(b), to: along(a) }))
      .sort((x, y) => x.from - y.from)
    let run = spans.slice(0, 1)
    let reach = run[0].to
    const close = () => {
      if (run.length < 2) return
      const kept = run.reduce((top, span) => (span.line.order > top.line.order ? span : top)).line
      const made = createLineElement({ id: kept.id, start: run[0].a, end: run.reduce((far, span) => (span.to > far.to ? span : far)).b })
      const { x, y, width, height, start, end } = made
      changed.set(kept.id, { ...kept, x, y, width, height, start, end, rotation: 0 })
      for (const { line } of run) {
        if (line.id === kept.id) continue
        gone.set(line.id, kept.id)
        result.merged.push(line.id)
      }
    }
    for (const span of spans.slice(1)) {
      if (options.joinTouching ? span.from <= reach + tolerance : span.from < reach - tolerance) {
        run.push(span)
        reach = Math.max(reach, span.to)
      } else {
        close()
        run = [span]
        reach = span.to
      }
    }
    close()
  }
  for (const cluster of clusters(lines, tolerance, Boolean(options.joinTouching))) {
    // The longest line says where the one line runs; what is too far off it is looked at again on its own.
    let rest = [...cluster].sort((x, y) => y.length - x.length)
    while (rest.length > 1) {
      const base = rest[0]
      const { off } = against(base)
      const members: Run[] = []
      const others: Run[] = []
      for (const line of rest) (off(line.a) <= tolerance && off(line.b) <= tolerance ? members : others).push(line)
      merge(members, base)
      rest = others
    }
  }

  if (gone.size === 0) return result
  const rename = (id: ElementId) => (gone.has(id) ? gone.get(id)! : id)
  const after = new Map(document.elements.filter((element) => !gone.has(element.id)).map((element) => [element.id, changed.get(element.id) ?? element]))
  const elements = [...after.values()].map((element) => {
    if (element.type === 'dimension') return rehung(element, gone, after, document.blocks)
    const bound = element.type === 'line' && (gone.has(element.startBinding?.elementId as ElementId) || gone.has(element.endBinding?.elementId as ElementId))
    return bound ? renameElementIds(element, rename) : element
  })
  result.document = cleanupEmptyEditorGroups({ ...document, elements, selectedIds: document.selectedIds.filter((id) => !gone.has(id)) })
  return result
}

export interface Unused {
  /** Layers with nothing on them, neither in the drawing nor in a block that stays. */
  layers: EditorLayer[]
  /** Blocks the drawing does not place, directly or inside another block it places. */
  blocks: BlockDefinition[]
  /** Dimension styles nothing is drawn in. */
  styles: DimensionStyleDefinition[]
}

/** PURGE: what the drawing does not use. A locked layer is kept, and so is `keepLayer`, such as the current one. */
export function findUnused(document: EditorDocument, keepLayer?: string | null, keepStyle?: string | null): Unused {
  const byId = new Map((document.blocks ?? []).map((block) => [block.id, block]))
  const used = new Set<string>()
  const visit = (elements: readonly EditorElement[]) => {
    for (const element of elements) {
      if (element.type !== 'insert' || used.has(element.blockId)) continue
      used.add(element.blockId)
      visit(byId.get(element.blockId)?.elements ?? [])
    }
  }
  const shown = allElements(document)
  visit(shown)
  const drawn = [...shown, ...(document.blocks ?? []).filter((block) => used.has(block.id)).flatMap((block) => block.elements)]
  const onLayers = new Set(drawn.map((element) => element.layerId))
  const inStyles = new Set(drawn.map((element) => (isAnnotation(element) ? element.styleId : undefined)))
  return {
    styles: (document.dimensionStyles ?? []).filter((style) => style.id !== keepStyle && !inStyles.has(style.id)),
    layers: (document.layers ?? []).filter((layer) => !layer.locked && layer.id !== keepLayer && !onLayers.has(layer.id)),
    blocks: (document.blocks ?? []).filter((block) => !used.has(block.id)),
  }
}

/** The document without what `findUnused` finds, as one change; the given one when there is nothing. */
export function purge(document: EditorDocument, keepLayer?: string | null, keepStyle?: string | null): EditorDocument {
  const { layers, blocks, styles } = findUnused(document, keepLayer, keepStyle)
  if (layers.length === 0 && blocks.length === 0 && styles.length === 0) return document
  const styleIds = new Set(styles.map((style) => style.id))
  // A layer and a block may be called alike, so each is taken out by its own list.
  const layerIds = new Set(layers.map((layer) => layer.id))
  const blockIds = new Set(blocks.map((block) => block.id))
  return {
    ...document,
    ...(document.layers ? { layers: document.layers.filter((layer) => !layerIds.has(layer.id)) } : null),
    ...(document.dimensionStyles ? { dimensionStyles: document.dimensionStyles.filter((style) => !styleIds.has(style.id)) } : null),
    ...(document.blocks ? { blocks: document.blocks.filter((block) => !blockIds.has(block.id)) } : null),
  }
}
