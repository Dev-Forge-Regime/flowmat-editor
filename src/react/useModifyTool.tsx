import type { PlacingProblem } from '../edit/Divide'
import { useRef, useState } from 'react'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorDocument } from '../model/EditorDocument'
import { getDrawnElements } from '../model/Block'
import type { ElementId } from '../model/ElementId'
import type { ObjectSnap } from '../snapping/ObjectSnap'
import { resolveDrawingPoint, type SnapSettings } from '../tools/DrawingPoint'
import { toReferenceElements, type ReferenceBox } from '../tools/ReferenceBox'
import {
  getModifyStep,
  modifyAt,
  modifyTyped,
  startModify,
  type ModifyCommand,
  type ModifyResult,
  type ModifyState,
  type ModifyStep,
} from '../tools/ModifyTool'
import { SnapMarker } from './SnapMarker'
import type { SvgEditorPointerEvent } from './SvgEditorSurface'

export interface ModifyToolOptions {
  document: EditorDocument
  /** The host's boxes to snap to; not part of the document. */
  references?: readonly ReferenceBox[]
  /** The running command, or null when the tool is off. */
  command: ModifyCommand | null
  selection?: readonly ElementId[]
  /** Called when a command could not do what was asked with the object clicked. */
  onRefused?: (reason: PlacingProblem) => void
  /** Called with the changed document; record history here. */
  onChange: (document: EditorDocument) => void
  snapPixels?: number
  /** Snap kinds, tracking and the like. */
  snapping?: SnapSettings
  pickPixels?: number
  ortho?: boolean
  /** Points land on multiples of this where no object snap is near; 0 or unset for none. */
  gridSize?: number
}

/** Steps that take a point in the drawing, as opposed to picking an object or a side. */
const POINT_STEPS: ReadonlySet<ModifyStep> = new Set([
  'base-point',
  'destination',
  'angle',
  'reference-point',
  'factor',
  'mirror-first',
  'mirror-second',
  'window-first',
  'window-opposite',
  'array-center',
  'source-point',
  'target-point',
  'second-source',
  'second-target',
])
const PREVIEWED: ReadonlySet<ModifyStep> = new Set(['destination', 'angle', 'factor', 'mirror-second', 'second-target'])

interface Running {
  key: string
  state: ModifyState
  cursor: Vec2 | null
  snap: ObjectSnap | null
}

/**
 * Runs an edit command on an `SvgEditorSurface`: draw `previewDocument` while it is set, pass the pointer handlers and
 * `overlay`, and give `submit` and `cancel` to a `PointInputField`.
 */
export function useModifyTool(options: ModifyToolOptions) {
  const { document, gridSize, command, selection = [], onChange, snapPixels = 10, pickPixels = 6, ortho, references = [] } = options
  // A new command or selection starts over.
  const key = JSON.stringify([command, selection])
  const fresh = (): Running => ({ key, state: startModify(command ?? { type: 'move' }, selection), cursor: null, snap: null })
  const [stored, setStored] = useState<Running>(fresh)
  const running = stored.key === key ? stored : fresh()
  // Events can arrive faster than renders, so handlers read the latest state from here.
  const latest = useRef(running)
  if (latest.current.key !== key || stored === latest.current) latest.current = running

  function update(next: Running) {
    latest.current = next
    setStored(next)
  }

  function follow(pointer: Vec2): Vec2 {
    const { state } = latest.current
    if (!POINT_STEPS.has(getModifyStep(state))) {
      update({ ...latest.current, cursor: pointer, snap: null })
      return pointer
    }
    const found = resolveDrawingPoint([...getDrawnElements(document), ...toReferenceElements(references)], pointer, {
      from: state.points[0],
      snapRadius: snapPixels / document.camera.zoom,
      ortho,
      gridSize,
      ...options.snapping,
    })
    update({ ...latest.current, cursor: found.point, snap: found.snap })
    return found.point
  }

  function take(result: ModifyResult) {
    update({ ...latest.current, state: result.state, snap: null })
    if (result.refused) options.onRefused?.(result.refused)
    if (result.document !== document) onChange(result.document)
  }

  const step = command ? getModifyStep(running.state) : null

  return {
    step,
    previewDocument:
      step && PREVIEWED.has(step) && running.cursor ? modifyAt(running.state, document, running.cursor).document : null,
    overlay: command && running.snap ? <SnapMarker snap={running.snap} size={6 / document.camera.zoom} /> : null,
    onPointerDown(event: SvgEditorPointerEvent) {
      if (!command || event.originalEvent.button !== 0) return
      const point = follow(event.point)
      take(modifyAt(latest.current.state, document, point, { tolerance: pickPixels / document.camera.zoom }))
    },
    onPointerMove(event: SvgEditorPointerEvent) {
      if (command) follow(event.point)
    },
    /** Typed input; false when it is not understood at this step. */
    submit(text: string): boolean {
      if (!command) return false
      const result = modifyTyped(latest.current.state, document, text, latest.current.cursor ?? undefined)
      if (result) take(result)
      return result !== null
    },
    cancel() {
      update(fresh())
    },
  }
}
