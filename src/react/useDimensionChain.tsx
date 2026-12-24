import { useRef, useState } from 'react'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import { parsePointInput } from '../input/PointInput'
import { getDrawnElements, pickElement } from '../model/Block'
import { anchorAt } from '../model/DimensionAnchors'
import type { EditorDocument } from '../model/EditorDocument'
import type { DimensionAnchor, DimensionElement } from '../model/EditorElement'
import { toElementId, type ElementId } from '../model/ElementId'
import type { ObjectSnap } from '../snapping/ObjectSnap'
import { canChain, chainDimension, type ChainMode } from '../tools/DimensionChain'
import { resolveDrawingPoint, type SnapSettings } from '../tools/DrawingPoint'
import { toReferenceElements, type ReferenceBox } from '../tools/ReferenceBox'
import { SnapMarker } from './SnapMarker'
import type { SvgEditorPointerEvent } from './SvgEditorSurface'

export interface UseDimensionChainOptions {
  document: EditorDocument
  /** `continue` or `baseline`, or null when the tool is off. */
  mode: ChainMode | null
  /** The dimension to go on from; `findChainBase` gives the usual one. */
  base: ElementId | null
  /** Called with each finished dimension; add it to the document here. */
  /** Returns the id it was added under, when that is not the one it came with. */
  onDimension: (dimension: DimensionElement) => ElementId | void
  nextId: () => ElementId
  snapPixels?: number
  /** Snap kinds, tracking and the like. */
  snapping?: SnapSettings
  pickPixels?: number
  gridSize?: number
  references?: readonly ReferenceBox[]
}

interface Running {
  key: string
  /** A base picked while running, and the end of it that was picked. */
  picked: { id: ElementId; origin: 'from' | 'to' } | null
  /** Waiting for a base to be picked. */
  picking: boolean
  made: readonly ElementId[]
  cursor: Vec2 | null
  snap: ObjectSnap | null
}

/** DIMCONTINUE and DIMBASELINE on an `SvgEditorSurface`: each click is the next point measured to. */
export function useDimensionChain(options: UseDimensionChainOptions) {
  const { document, gridSize, mode, base, onDimension, nextId, snapPixels = 10, pickPixels = 6, references = [] } = options
  const key = `${mode} ${base}`
  const fresh: Running = { key, picked: null, picking: false, made: [], cursor: null, snap: null }
  const [stored, setStored] = useState<Running>(fresh)
  // Events can arrive faster than renders, so handlers read the latest state from here.
  const latest = useRef(stored)
  latest.current = stored
  const state = () => (latest.current.key === key ? latest.current : fresh)
  function update(next: Running) {
    latest.current = next
    setStored(next)
  }

  /** The dimension to measure from now, and how far out a baseline would be; undone ones no longer count. */
  function at(running: Running) {
    const there = running.made.flatMap((id) => document.elements.filter((element) => element.id === id && canChain(element)))
    const next = mode === 'continue' ? there[there.length - 1] : undefined
    const start = running.picked?.id ?? base
    const from = next || document.elements.find((element) => element.id === start)
    // Only the first from a picked base starts at the end it was picked by; a continued one goes on from its end.
    return from && canChain(from) ? { from, step: there.length + 1, origin: next ? undefined : running.picked?.origin } : null
  }

  function make(point: Vec2, id: ElementId, anchor?: DimensionAnchor | null): DimensionElement | null {
    const found = mode && at(state())
    const order = Math.max(0, ...document.elements.map((element) => element.order)) + 1
    return found ? chainDimension(found.from, point, mode, { id, order, step: found.step, origin: found.origin, anchor }) : null
  }

  function place(point: Vec2, snap?: ObjectSnap | null) {
    const anchor = snap ? anchorAt(document, snap.elementIds[0], point) : null
    if (!make(point, toElementId('dimension-preview'))) return
    const made = make(point, nextId(), anchor)!
    const id = onDimension(made) ?? made.id
    update({ ...state(), made: [...state().made, id], cursor: null, snap: null })
  }

  /** Takes the dimension at a point for the base, by the end nearer the point. */
  function pick(point: Vec2): boolean {
    const found = pickElement(document, point, pickPixels / document.camera.zoom)
    if (!found || !canChain(found)) return false
    const far = (end: 'from' | 'to') => {
      const at = chainPoint(found, end)
      return Math.hypot(at.x - point.x, at.y - point.y)
    }
    update({ ...fresh, picked: { id: found.id, origin: far('from') <= far('to') ? 'from' : 'to' } })
    return true
  }

  function follow(pointer: Vec2): Vec2 {
    const found = resolveDrawingPoint([...getDrawnElements(document), ...toReferenceElements(references)], pointer, {
      snapRadius: snapPixels / document.camera.zoom,
      gridSize,
      ...options.snapping,
    })
    update({ ...state(), cursor: found.point, snap: found.snap })
    return found.point
  }

  const running = stored.key === key ? stored : fresh
  return {
    /** Whether a click now chooses the base instead of a point to measure to. */
    picking: mode !== null && running.picking,
    /** Choose another base: the next click or typed point picks a dimension. */
    pickBase() {
      update({ ...state(), picking: true, cursor: null, snap: null })
    },
    previewElement: mode && !running.picking && running.cursor ? make(running.cursor, toElementId('dimension-preview')) : null,
    overlay: mode && running.snap ? <SnapMarker snap={running.snap} size={6 / document.camera.zoom} /> : null,
    onPointerDown(event: SvgEditorPointerEvent) {
      if (!mode || event.originalEvent.button !== 0) return
      if (state().picking) pick(event.point)
      else {
        const point = follow(event.point)
        place(point, latest.current.snap)
      }
    },
    onPointerMove(event: SvgEditorPointerEvent) {
      if (mode && !state().picking) follow(event.point)
    },
    /** A typed point; `@` is from the point last measured to. False when it is not one. */
    submit(text: string): boolean {
      if (mode && state().picking) {
        const at = parsePointInput(text, { units: document.units })
        return at !== null && pick(at)
      }
      const found = mode && at(state())
      if (!found) return false
      const last = chainPoint(found.from, mode === 'continue' ? 'to' : 'from')
      const point = parsePointInput(text, { from: last, cursor: state().cursor ?? undefined, units: document.units })
      if (point) place(point)
      return point !== null
    },
    cancel() {
      update(fresh)
    },
  }
}

function chainPoint(element: DimensionElement, end: 'from' | 'to'): Vec2 {
  return toCanvasPoint(element)(element[end])
}
