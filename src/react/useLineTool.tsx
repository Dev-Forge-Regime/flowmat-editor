import { useCallback, useRef, useState } from 'react'
import { createLineElement } from '../elements/LineElement'
import type { Vec2 } from '../geometry/Vec2'
import { parsePointInput } from '../input/PointInput'
import type { EditorDocument } from '../model/EditorDocument'
import type { LineStyle } from '../model/EditorElement'
import { getDrawnElements } from '../model/Block'
import { toElementId } from '../model/ElementId'
import type { ObjectSnapKind } from '../snapping/ObjectSnap'
import type { PolarTrackingOptions } from '../snapping/Tracking'
import { resolveDrawingPoint, type SnapSettings } from '../tools/DrawingPoint'
import { toReferenceElements, type ReferenceBox } from '../tools/ReferenceBox'
import { IDLE_LINE_TOOL, placeLinePoint, type LineSegment, type LineToolState } from '../tools/LineTool'
import { SnapMarker } from './SnapMarker'
import type { SvgEditorPointerEvent } from './SvgEditorSurface'

export interface LineToolOptions {
  document: EditorDocument
  /** The host's boxes to snap to; not part of the document. */
  references?: readonly ReferenceBox[]
  /** Called for each finished segment; add the element to the document here. */
  onSegment: (segment: LineSegment) => void
  /** Reach of object snap in screen pixels. 0 turns it off. */
  snapPixels?: number
  /** Snap kinds, tracking and the like. */
  snapping?: SnapSettings
  snapKinds?: readonly ObjectSnapKind[]
  ortho?: boolean
  polar?: PolarTrackingOptions
  gridSize?: number
  previewStyle?: Partial<LineStyle>
}

/**
 * Draws lines on an `SvgEditorSurface`: pass it `previewElement`, `onPointerDown`, `onPointerMove` and `overlay` (as its
 * children), and give `submit` and `cancel` to a `PointInputField`.
 */
export function useLineTool(options: LineToolOptions) {
  const { document, onSegment, snapPixels = 10, snapKinds, ortho, polar, gridSize, previewStyle, references = [] } = options
  const [state, setState] = useState<LineToolState>(IDLE_LINE_TOOL)
  // Events can arrive faster than renders, so handlers read the latest state from here.
  const latest = useRef(state)

  const update = useCallback((next: LineToolState) => {
    latest.current = next
    setState(next)
  }, [])

  function follow(pointer: Vec2): Vec2 {
    const found = resolveDrawingPoint([...getDrawnElements(document), ...toReferenceElements(references)], pointer, {
      from: latest.current.from ?? undefined,
      snapRadius: snapPixels / document.camera.zoom,
      snapKinds,
      ortho,
      polar,
      gridSize,
      ...options.snapping,
    })
    update({ from: latest.current.from, cursor: found.point, snap: found.snap })
    return found.point
  }

  function place(point: Vec2) {
    const next = placeLinePoint(latest.current, point)
    update(next.state)
    if (next.segment) onSegment(next.segment)
  }

  /** Places a typed point or distance. False when the text is not understood. */
  function submit(text: string): boolean {
    const point = parsePointInput(text, {
      from: latest.current.from ?? undefined,
      cursor: latest.current.cursor ?? undefined,
      units: document.units,
    })
    if (point) place(point)
    return point !== null
  }

  const { from, cursor, snap } = state

  return {
    from,
    cursor,
    snap,
    previewElement:
      from && cursor
        ? createLineElement({
            id: toElementId('line-tool-preview'),
            start: from,
            end: cursor,
            order: Number.MAX_SAFE_INTEGER,
            style: previewStyle,
          })
        : null,
    overlay: snap ? <SnapMarker snap={snap} size={6 / document.camera.zoom} /> : null,
    onPointerDown(event: SvgEditorPointerEvent) {
      if (event.originalEvent.button === 0) place(follow(event.point))
    },
    onPointerMove(event: SvgEditorPointerEvent) {
      follow(event.point)
    },
    submit,
    cancel: useCallback(() => update(IDLE_LINE_TOOL), [update]),
  }
}
