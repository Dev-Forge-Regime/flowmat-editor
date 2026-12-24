import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import { createLineElement } from '../elements/LineElement'
import type { BlockDefinition } from './Block'
import type { EditorDocument } from './EditorDocument'
import type { EditorElement, LineElement } from './EditorElement'
import { applyLayers, type EditorLayer } from './EditorLayer'
import type { ElementId } from './ElementId'
import { renameElementIds } from './ElementRefs'
import { cleanupEmptyEditorGroups } from './EditorGroupOperations'

export interface OverkillOptions {
  /** Canvas units two numbers may differ by and still be the same. */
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

/** Numbers to the nearest multiple of the tolerance, keys in one order, so that what is alike reads alike. */
function written(value: unknown, tolerance: number): string {
  return JSON.stringify(value, (_, entry: unknown) =>
    typeof entry === 'number'
      ? Math.round(entry / tolerance)
      : entry && typeof entry === 'object' && !Array.isArray(entry)
        ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
        : entry,
  )
}

/** A line's ends on the canvas, the lesser first, so that either way of drawing it is the same. */
function endsOf(line: LineElement): [Vec2, Vec2] {
  const place = toCanvasPoint(line)
  const [a, b] = [place(line.start), place(line.end)]
  return a.x < b.x || (a.x === b.x && a.y <= b.y) ? [a, b] : [b, a]
}

/** All about a line but where it is. */
function lookOf(line: LineElement, tolerance: number): string {
  const { id: _, order: __, x: ___, y: ____, width: _____, height: ______, rotation: _______, start: ________, end: _________, ...rest } = line
  return written(rest, tolerance)
}

/** Connectors and lines with arrowheads mean more than where they run, so they are only dropped as exact copies. */
const plain = (line: LineElement) =>
  !line.startBinding && !line.endBinding && line.style.startArrow !== 'arrow' && line.style.endArrow !== 'arrow'

/**
 * OVERKILL: drops lines of no length and exact copies, keeping the one drawn on top, and makes one line of lines of the
 * same look, layer and group that lie along each other. Locked elements and hidden ones are left as they are. What
 * hung on a dropped element hangs on the one kept; run the result through `updateAnchoredDimensions`.
 */
export function findOverkill(document: EditorDocument, options: OverkillOptions = {}): Overkill {
  const tolerance = options.tolerance !== undefined && options.tolerance > 0 ? options.tolerance : 1e-6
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

  const seen = new Map<string, ElementId>()
  // From the top, so that the one kept is the one that shows.
  const fromTop = [...document.elements].reverse().sort((a, b) => b.order - a.order)
  for (const element of fromTop) {
    if (!open.has(element.id)) continue
    if (element.type === 'line') {
      const [a, b] = endsOf(element)
      if (Math.hypot(b.x - a.x, b.y - a.y) <= tolerance) {
        gone.set(element.id, null)
        result.empty.push(element.id)
        continue
      }
    }
    const { id: _, order: __, ...rest } = element
    const key = written(element.type === 'line' ? [lookOf(element, tolerance), endsOf(element)] : rest, tolerance)
    const kept = seen.get(key)
    if (kept === undefined) seen.set(key, element.id)
    else {
      gone.set(element.id, kept)
      result.duplicates.push(element.id)
    }
  }

  // Lines along one another, gathered by look and by the endless line they are on.
  const groups = new Map<string, LineElement[]>()
  for (const element of fromTop) {
    if (element.type !== 'line' || !open.has(element.id) || gone.has(element.id) || !plain(element)) continue
    const [a, b] = endsOf(element)
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length]
    // The direction and how far the endless line passes from the origin, coarsely: the exact test follows.
    const key = `${lookOf(element, tolerance)} ${Math.round(Math.atan2(uy, ux) * 1e4)} ${Math.round((a.x * uy - a.y * ux) * 1e2)}`
    groups.set(key, [...(groups.get(key) ?? []), element])
  }
  for (const lines of groups.values()) {
    if (lines.length < 2) continue
    const [first, second] = endsOf(lines[0])
    const length = Math.hypot(second.x - first.x, second.y - first.y)
    const [ux, uy] = [(second.x - first.x) / length, (second.y - first.y) / length]
    const along = (point: Vec2) => (point.x - first.x) * ux + (point.y - first.y) * uy
    const off = (point: Vec2) => Math.abs((point.x - first.x) * uy - (point.y - first.y) * ux)
    const spans = lines
      .filter((line) => endsOf(line).every((point) => off(point) <= tolerance))
      .map((line) => {
        const [a, b] = endsOf(line)
        return { line, from: Math.min(along(a), along(b)), to: Math.max(along(a), along(b)), a, b }
      })
      .sort((x, y) => x.from - y.from)
    let run = spans.slice(0, 1)
    let reach = run[0]?.to ?? 0
    const close = () => {
      if (run.length < 2) return
      const kept = run.reduce((top, span) => (span.line.order > top.line.order ? span : top)).line
      const start = run[0]
      const end = run.reduce((far, span) => (span.to > far.to ? span : far))
      const made = createLineElement({ id: kept.id, start: along(start.a) <= along(start.b) ? start.a : start.b, end: along(end.a) >= along(end.b) ? end.a : end.b })
      const { x, y, width, height, start: from, end: to } = made
      changed.set(kept.id, { ...kept, x, y, width, height, start: from, end: to, rotation: 0 })
      for (const { line } of run) {
        if (line.id === kept.id) continue
        gone.set(line.id, kept.id)
        result.merged.push(line.id)
      }
    }
    for (const span of spans.slice(1)) {
      const joins = options.joinTouching ? span.from <= reach + tolerance : span.from < reach - tolerance
      if (joins) {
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

  if (gone.size === 0) return result
  const rename = (id: ElementId) => (gone.has(id) ? gone.get(id)! : id)
  const elements = document.elements
    .filter((element) => !gone.has(element.id))
    .map((element) => {
      const own = changed.get(element.id) ?? element
      const refers =
        (own.type === 'dimension' && Object.values(own.anchors ?? {}).some((anchor) => gone.has(anchor.elementId))) ||
        (own.type === 'line' && (gone.has(own.startBinding?.elementId as ElementId) || gone.has(own.endBinding?.elementId as ElementId)))
      return refers ? renameElementIds(own, rename) : own
    })
  result.document = cleanupEmptyEditorGroups({ ...document, elements, selectedIds: document.selectedIds.filter((id) => !gone.has(id)) })
  return result
}

export interface Unused {
  /** Layers with nothing on them, neither in the drawing nor in a block that stays. */
  layers: EditorLayer[]
  /** Blocks the drawing does not place, directly or inside another block it places. */
  blocks: BlockDefinition[]
}

/** PURGE: what the drawing does not use. A locked layer is kept, and so is `keepLayer`, such as the current one. */
export function findUnused(document: EditorDocument, keepLayer?: string | null): Unused {
  const byId = new Map((document.blocks ?? []).map((block) => [block.id, block]))
  const used = new Set<string>()
  const visit = (elements: readonly EditorElement[]) => {
    for (const element of elements) {
      if (element.type !== 'insert' || used.has(element.blockId)) continue
      used.add(element.blockId)
      visit(byId.get(element.blockId)?.elements ?? [])
    }
  }
  visit(document.elements)
  const onLayers = new Set(
    [...document.elements, ...(document.blocks ?? []).filter((block) => used.has(block.id)).flatMap((block) => block.elements)].map(
      (element) => element.layerId,
    ),
  )
  return {
    layers: (document.layers ?? []).filter((layer) => !layer.locked && layer.id !== keepLayer && !onLayers.has(layer.id)),
    blocks: (document.blocks ?? []).filter((block) => !used.has(block.id)),
  }
}

/** The document without what `findUnused` finds, as one change; the given one when there is nothing. */
export function purge(document: EditorDocument, keepLayer?: string | null): EditorDocument {
  const { layers, blocks } = findUnused(document, keepLayer)
  if (layers.length === 0 && blocks.length === 0) return document
  const gone = new Set([...layers, ...blocks].map((entry) => entry.id))
  return {
    ...document,
    ...(document.layers ? { layers: document.layers.filter((layer) => !gone.has(layer.id)) } : null),
    ...(document.blocks ? { blocks: document.blocks.filter((block) => !gone.has(block.id)) } : null),
  }
}
