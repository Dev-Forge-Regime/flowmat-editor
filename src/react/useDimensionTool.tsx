import { useRef, useState } from 'react'
import type { Vec2 } from '../geometry/Vec2'
import { parsePointInput } from '../input/PointInput'
import type { EditorDocument } from '../model/EditorDocument'
import type { DimensionElement, DimensionStyle } from '../model/EditorElement'
import { anchorAt } from '../model/DimensionAnchors'
import { getDrawnElements } from '../model/Block'
import { toElementId, type ElementId } from '../model/ElementId'
import { paperFontSize } from '../model/PaperSize'
import type { ObjectSnap } from '../snapping/ObjectSnap'
import { dimensionAt, dimensionPreview,
  dimensionWord, getDimensionStep, startDimension, type DimensionToolState } from '../tools/DimensionTool'
import { resolveDrawingPoint, type SnapSettings } from '../tools/DrawingPoint'
import { toReferenceElements, type ReferenceBox } from '../tools/ReferenceBox'
import { SnapMarker } from './SnapMarker'
import type { SvgEditorPointerEvent } from './SvgEditorSurface'

export interface UseDimensionToolOptions {
  document: EditorDocument
  /** The host's boxes to snap to; not part of the document. */
  references?: readonly ReferenceBox[]
  /** The kind being placed, or null when the tool is off. */
  kind: DimensionElement['kind'] | null
  /** Called with a finished dimension; add it to the document here. */
  onDimension: (dimension: DimensionElement) => void
  /** An id for the next dimension. */
  nextId: () => ElementId
  style?: Partial<DimensionStyle>
  layerId?: string | null
  snapPixels?: number
  /** Snap kinds, tracking and the like. */
  snapping?: SnapSettings
  gridSize?: number
  pickPixels?: number
}

interface Running {
  state: DimensionToolState
  cursor: Vec2 | null
  snap: ObjectSnap | null
}

/** Places dimensions on an `SvgEditorSurface`: pass it `previewElement`, the pointer handlers and `overlay`. */
export function useDimensionTool(options: UseDimensionToolOptions) {
  const { document, gridSize, kind, onDimension, nextId, style, layerId, snapPixels = 10, pickPixels = 6, references = [] } = options
  const fresh = (): Running => ({ state: startDimension(kind ?? 'aligned'), cursor: null, snap: null })
  const [stored, setStored] = useState<Running>(fresh)
  // Events can arrive faster than renders, so handlers read the latest state from here.
  const latest = useRef(stored)
  if (latest.current.state.kind !== (kind ?? 'aligned')) latest.current = fresh()
  const running = stored.state.kind === (kind ?? 'aligned') ? stored : latest.current

  const elements = () => [...getDrawnElements(document), ...toReferenceElements(references)]
  const toolOptions = (id: ElementId) => ({
    id,
    // In a drawing with a scale, lettering is sized as it will be on paper.
    style: { ...(paperFontSize(document) === null ? null : { fontSize: paperFontSize(document)! }), ...style },
    layerId,
    order: Math.max(0, ...document.elements.map((element) => element.order)) + 1,
    tolerance: pickPixels / document.camera.zoom,
  })

  function update(next: Running) {
    latest.current = next
    setStored(next)
  }

  /** The pointer, snapped while a measured point is awaited. */
  function follow(pointer: Vec2): Vec2 {
    const step = getDimensionStep(latest.current.state)
    const snapping = step === 'first-point' || step === 'second-point' || step === 'datum'
    const found = snapping
      ? resolveDrawingPoint(elements(), pointer, { snapRadius: snapPixels / document.camera.zoom, gridSize, ...options.snapping })
      : // Where the line stands lands on the grid too; a circle or line picked does not move.
        step === 'position' || step === 'leader-end' ? resolveDrawingPoint([], pointer, { snapRadius: 0, gridSize }) : { point: pointer, snap: null }
    update({ ...latest.current, cursor: found.point, snap: found.snap })
    return found.point
  }

  /** A click or a typed point. Only a clicked object snap ties the dimension to what it measures. */
  function take(point: Vec2, snap: ObjectSnap | null): boolean {
    const state = latest.current.state
    // An id is taken only when this point can finish a dimension.
    const step = getDimensionStep(state)
    const id = step === 'position' || step === 'circle' || step === 'leader-end' ? nextId() : toElementId('dimension-preview')
    const anchor = snap && (step === 'first-point' || step === 'second-point') ? anchorAt(document, snap.elementIds[0], point) : null
    const result = dimensionAt(state, elements(), point, { ...toolOptions(id), anchor })
    if (result.state === state && !result.dimension) return false
    update({ ...latest.current, state: result.state, snap: null })
    if (result.dimension) onDimension(result.dimension)
    return true
  }

  const preview = kind && running.cursor ? dimensionPreview(running.state, running.cursor, toolOptions(toElementId('dimension-preview')), elements()) : null

  return {
    step: kind ? getDimensionStep(running.state) : null,
    state: running.state,
    previewElement: preview,
    overlay: kind && running.snap ? <SnapMarker snap={running.snap} size={6 / document.camera.zoom} /> : null,
    onPointerDown(event: SvgEditorPointerEvent) {
      if (!kind || event.originalEvent.button !== 0) return
      const point = follow(event.point)
      take(point, latest.current.snap)
    },
    onPointerMove(event: SvgEditorPointerEvent) {
      if (kind) follow(event.point)
    },
    /**
     * A typed point, or a distance towards the pointer: a measured point, the place of the dimension line, or where the
     * circle or line is picked. False when the text is not understood or there is nothing there to pick.
     */
    submit(text: string): boolean {
      if (!kind) return false
      const { state, cursor } = latest.current
      const said = dimensionWord(state, text)
      if (said) {
        update({ ...latest.current, state: said, snap: null })
        return true
      }
      const point = parsePointInput(text, { from: state.points[state.points.length - 1], cursor: cursor ?? undefined, units: document.units })
      return point !== null && take(point, null)
    },
    cancel() {
      update(fresh())
    },
  }
}
