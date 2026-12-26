import { useRef, useState } from 'react'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorDocument } from '../model/EditorDocument'
import type { ByLayer, EditorElement } from '../model/EditorElement'
import { getDrawnElements } from '../model/Block'
import { toElementId, type ElementId } from '../model/ElementId'
import type { ObjectSnap } from '../snapping/ObjectSnap'
import { resolveDrawingPoint, type SnapSettings } from '../tools/DrawingPoint'
import { toReferenceElements, type ReferenceBox } from '../tools/ReferenceBox'
import {
  drawAt,
  drawBase,
  drawFinish,
  drawPreview,
  drawTyped,
  getDrawStep,
  startDraw,
  type DrawResult,
  type DrawShape,
  type DrawState,
} from '../tools/DrawTool'
import { SnapMarker } from './SnapMarker'
import type { SvgEditorPointerEvent } from './SvgEditorSurface'

export interface UseDrawToolOptions {
  document: EditorDocument
  /** The host's boxes to snap to; not part of the document. */
  references?: readonly ReferenceBox[]
  /** The shape being drawn, or null when the tool is off. */
  shape: DrawShape | null
  /** Called with a finished element; add it to the document here. */
  onElement: (element: EditorElement) => void
  /** An id for the next element. */
  nextId: () => ElementId
  sides?: number
  /** Whether a wipeout made now draws its outline. */
  frame?: boolean
  fontSize?: number
  layerId?: string | null
  byLayer?: ByLayer
  ortho?: boolean
  /** Points land on multiples of this where no object snap is near; 0 or unset for none. */
  gridSize?: number
  snapPixels?: number
  /** Snap kinds, tracking and the like. */
  snapping?: SnapSettings
}

interface Running {
  state: DrawState
  cursor: Vec2 | null
  snap: ObjectSnap | null
}

/** Draws shapes on an `SvgEditorSurface`: pass it `previewElement`, the pointer handlers and `overlay`. */
export function useDrawTool(options: UseDrawToolOptions) {
  const { document, shape, onElement, nextId, ortho, gridSize, snapPixels = 10, references = [] } = options
  const wanted = shape ?? 'polyline'
  const fresh = (): Running => ({ state: startDraw(wanted), cursor: null, snap: null })
  const [stored, setStored] = useState<Running>(fresh)
  // Events can arrive faster than renders, so handlers read the latest state from here.
  const latest = useRef(stored)
  if (latest.current.state.shape !== wanted) latest.current = fresh()
  const running = stored.state.shape === wanted ? stored : latest.current

  const drawOptions = (id: ElementId) => ({
    id,
    order: Math.max(0, ...document.elements.map((element) => element.order)) + 1,
    sides: options.sides,
    fontSize: options.fontSize,
    frame: options.frame,
    layerId: options.layerId,
    byLayer: options.byLayer,
  })
  const preview = toElementId('draw-preview')

  function update(next: Running) {
    latest.current = next
    setStored(next)
  }

  function follow(pointer: Vec2): Vec2 {
    const { state } = latest.current
    const found = resolveDrawingPoint([...getDrawnElements(document), ...toReferenceElements(references)], pointer, {
      from: drawBase(state),
      snapRadius: snapPixels / document.camera.zoom,
      ortho,
      gridSize,
      ...options.snapping,
    })
    update({ ...latest.current, cursor: found.point, snap: found.snap })
    return found.point
  }

  /** Runs an input once for its state, and again with a real id when it finishes an element. */
  function take(run: (id: ElementId) => DrawResult | null): boolean {
    let result = run(preview)
    if (!result) return false
    if (result.element) result = run(nextId())!
    update({ ...latest.current, state: result.state, snap: null })
    if (result.element) onElement(result.element)
    return true
  }

  return {
    step: shape ? getDrawStep(running.state) : null,
    state: running.state,
    previewElement: shape && running.cursor ? drawPreview(running.state, running.cursor, drawOptions(preview)) : null,
    overlay: shape && running.snap ? <SnapMarker snap={running.snap} size={6 / document.camera.zoom} /> : null,
    onPointerDown(event: SvgEditorPointerEvent) {
      if (!shape || event.originalEvent.button !== 0) return
      const point = follow(event.point)
      take((id) => drawAt(latest.current.state, point, drawOptions(id)))
    },
    onPointerMove(event: SvgEditorPointerEvent) {
      if (shape) follow(event.point)
    },
    /** Typed input; false when it is not understood at this step. */
    submit(text: string): boolean {
      if (!shape) return false
      const { state, cursor } = latest.current
      return take((id) => drawTyped(state, text, drawOptions(id), cursor ?? undefined, document.units))
    },
    /** Ends a polyline, keeping it. */
    finish(close = false) {
      const { state } = latest.current
      if (shape) take((id) => drawFinish(state, drawOptions(id), close))
    },
    cancel() {
      update(fresh())
    },
  }
}
