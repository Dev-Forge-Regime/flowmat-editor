import { useRef, useState } from 'react'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import { parsePointInput } from '../input/PointInput'
import { getDrawnElements } from '../model/Block'
import type { EditorDocument } from '../model/EditorDocument'
import type { DimensionElement } from '../model/EditorElement'
import { toElementId, type ElementId } from '../model/ElementId'
import type { ObjectSnap } from '../snapping/ObjectSnap'
import { canChain, chainDimension, type ChainMode } from '../tools/DimensionChain'
import { resolveDrawingPoint } from '../tools/DrawingPoint'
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
  onDimension: (dimension: DimensionElement) => void
  nextId: () => ElementId
  snapPixels?: number
  gridSize?: number
  references?: readonly ReferenceBox[]
}

interface Running {
  key: string
  made: readonly ElementId[]
  cursor: Vec2 | null
  snap: ObjectSnap | null
}

/** DIMCONTINUE and DIMBASELINE on an `SvgEditorSurface`: each click is the next point measured to. */
export function useDimensionChain(options: UseDimensionChainOptions) {
  const { document, gridSize, mode, base, onDimension, nextId, snapPixels = 10, references = [] } = options
  const key = `${mode} ${base}`
  const fresh: Running = { key, made: [], cursor: null, snap: null }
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
    const from = (mode === 'continue' && there[there.length - 1]) || document.elements.find((element) => element.id === base)
    return from && canChain(from) ? { from, step: there.length + 1 } : null
  }

  function make(point: Vec2, id: ElementId): DimensionElement | null {
    const found = mode && at(state())
    const order = Math.max(0, ...document.elements.map((element) => element.order)) + 1
    return found ? chainDimension(found.from, point, mode, { id, order, step: found.step }) : null
  }

  function place(point: Vec2) {
    if (!make(point, toElementId('dimension-preview'))) return
    const made = make(point, nextId())!
    update({ ...state(), made: [...state().made, made.id], cursor: null, snap: null })
    onDimension(made)
  }

  function follow(pointer: Vec2): Vec2 {
    const found = resolveDrawingPoint([...getDrawnElements(document), ...toReferenceElements(references)], pointer, {
      snapRadius: snapPixels / document.camera.zoom,
      gridSize,
    })
    update({ ...state(), cursor: found.point, snap: found.snap })
    return found.point
  }

  const running = stored.key === key ? stored : fresh
  return {
    previewElement: mode && running.cursor ? make(running.cursor, toElementId('dimension-preview')) : null,
    overlay: mode && running.snap ? <SnapMarker snap={running.snap} size={6 / document.camera.zoom} /> : null,
    onPointerDown(event: SvgEditorPointerEvent) {
      if (mode && event.originalEvent.button === 0) place(follow(event.point))
    },
    onPointerMove(event: SvgEditorPointerEvent) {
      if (mode) follow(event.point)
    },
    /** A typed point; `@` is from the point last measured to. False when it is not one. */
    submit(text: string): boolean {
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
