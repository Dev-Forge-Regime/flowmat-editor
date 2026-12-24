import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { addVertex, dragGrip, getGrips, removeVertex, setSegmentBulge, type Grip, type VertexElement } from '../edit/Grips'
import type { Box2 } from '../geometry/Box2'
import type { Vec2 } from '../geometry/Vec2'
import { parsePointInput } from '../input/PointInput'
import { getDrawnElements } from '../model/Block'
import type { EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import type { ObjectSnap } from '../snapping/ObjectSnap'
import { resolveDrawingPoint, type SnapSettings } from '../tools/DrawingPoint'
import { toReferenceElements, type ReferenceBox } from '../tools/ReferenceBox'
import { SnapMarker } from './SnapMarker'
import type { SvgEditorPointerEvent } from './SvgEditorSurface'

/** How far the pointer may move between press and release and still be a click, in screen pixels. */
const CLICK_SLACK = 4
/** The bulge of a new arc: a quarter circle. */
const NEW_BULGE = Math.tan(Math.PI / 8)

export interface UseGripEditOptions {
  document: EditorDocument
  /** The elements whose grips show: the selected ones that may be edited. */
  elements: readonly EditorElement[]
  /** Called once for each finished change; put the element in place of the one with its id. */
  onElement: (element: EditorElement) => void
  /** Called when a grip is taken with the keyboard, so that its new place can be typed. */
  onPicked?: () => void
  references?: readonly ReferenceBox[]
  /** What of the canvas is on screen: grips outside it are not shown. */
  view: Box2
  ortho?: boolean
  gridSize?: number
  snapPixels?: number
  /** Snap kinds, tracking and the like. */
  snapping?: SnapSettings
  gripPixels?: number
  /** With more grips than this in view, none show: they would hide the drawing. */
  most?: number
  /** Names a grip for a screen reader. */
  gripLabel?: (grip: Grip) => string
}

interface Held {
  elementId: ElementId
  gripId: string
  cursor: Vec2 | null
  snap: ObjectSnap | null
  /** Where the pointer went down on it, until it comes up. */
  pressed: Vec2 | null
}

const NONE: ReadonlySet<ElementId> = new Set()

/**
 * Grips on the selected elements of an `SvgEditorSurface`, to drag, or to click and then click or type where it goes.
 * Draw `overlay` over the surface and `preview` in place of the elements in `omit`, and pass the pointer events: the
 * handlers say whether they took them.
 */
export function useGripEdit(options: UseGripEditOptions) {
  const { document, elements, onElement, onPicked, references = [], view, ortho, gridSize, snapPixels = 10, gripPixels = 7, most = 500, gripLabel } = options
  const zoom = document.camera.zoom

  const all = useMemo(() => {
    if (elements.length > most) return []
    return elements.flatMap((element) => getGrips(element, document.blocks).map((grip) => ({ element, grip })))
  }, [elements, document.blocks, most])
  const inView = all.filter(
    ({ grip }) => grip.point.x >= view.x && grip.point.x <= view.x + view.width && grip.point.y >= view.y && grip.point.y <= view.y + view.height,
  )
  const shown = inView.length > most ? [] : inView
  const crowded = elements.length > 0 && shown.length === 0 && (elements.length > most || inView.length > most)

  const [stored, setStored] = useState<Held | null>(null)
  // Events can arrive faster than renders, so handlers read the latest state from here.
  const latest = useRef(stored)
  latest.current = stored
  function update(next: Held | null) {
    latest.current = next
    setStored(next)
  }

  /** The grip held and its element, as long as both are still there. */
  function holding(held: Held | null) {
    const element = held && elements.find((entry) => entry.id === held.elementId)
    const grip = element && getGrips(element, document.blocks).find((entry) => entry.id === held.gripId)
    return element && grip ? { held, element, grip } : null
  }
  const current = holding(stored)

  // What can be snapped to while dragging: everything but the element itself.
  const editing = current?.element.id
  const others = useMemo(
    () => (editing === undefined ? [] : getDrawnElements({ ...document, elements: document.elements.filter((entry) => entry.id !== editing) })),
    [document.elements, document.layers, document.blocks, editing],
  )

  function follow(pointer: Vec2): Vec2 | null {
    const found = holding(latest.current)
    if (!found) return null
    const at = resolveDrawingPoint([...others, ...toReferenceElements(references)], pointer, {
      from: found.grip.point,
      snapRadius: snapPixels / zoom,
      ortho,
      gridSize,
      ...options.snapping,
    })
    update({ ...found.held, cursor: at.point, snap: at.snap })
    return at.point
  }

  /** Puts the held grip at a point, and lets it go. */
  function place(point: Vec2) {
    const found = holding(latest.current)
    update(null)
    if (!found) return
    const next = dragGrip(found.element, found.grip.id, point, document.blocks)
    if (next !== found.element) onElement(next)
  }

  function change(make: (element: VertexElement, index: number) => EditorElement) {
    const found = holding(latest.current)
    if (!found || (found.element.type !== 'polyline' && found.element.type !== 'polygon')) return false
    const next = make(found.element, found.grip.index)
    update(null)
    if (next !== found.element) onElement(next)
    return true
  }

  const shape = current && (current.element.type === 'polyline' || current.element.type === 'polygon') ? current.element : null
  const curved = shape?.type === 'polyline' && current!.grip.kind === 'edge' && Boolean(shape.points[current!.grip.index].bulge)
  const preview =
    current && current.held.cursor ? dragGrip(current.element, current.grip.id, current.held.cursor, document.blocks) : null

  // The grips of an element being changed go with its new shape.
  const moved = preview ? new Map(getGrips(preview, document.blocks).map((grip) => [grip.id, grip.point])) : null

  const size = gripPixels / zoom
  const overlay = (
    <>
      {shown.map(({ element, grip }) => {
        const held = current?.element.id === element.id && current.grip.id === grip.id
        const at =
          held && current.held.cursor ? current.held.cursor : ((element.id === preview?.id ? moved?.get(grip.id) : undefined) ?? grip.point)
        const half = grip.kind === 'edge' ? size * 0.55 : size * 0.7
        return (
          <rect
            key={`${element.id} ${grip.id}`}
            className={`flowmat-drafting-grip${held ? ' flowmat-drafting-grip--held' : ''}`}
            data-grip={grip.id}
            data-grip-of={element.id}
            x={at.x - half}
            y={at.y - half}
            width={half * 2}
            height={half * 2}
            tabIndex={0}
            role="button"
            aria-label={gripLabel?.(grip) ?? grip.id}
            aria-pressed={held}
            vectorEffect="non-scaling-stroke"
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              update({ elementId: element.id, gripId: grip.id, cursor: null, snap: null, pressed: null })
              onPicked?.()
            }}
          />
        )
      })}
      {current?.held.snap && <SnapMarker snap={current.held.snap} size={6 / zoom} />}
    </>
  )

  return {
    held: current ? current.grip : null,
    crowded,
    overlay,
    preview,
    omit: preview ? new Set([preview.id]) : NONE,
    onPointerDown(event: SvgEditorPointerEvent): boolean {
      if (holding(latest.current)) {
        const point = follow(event.point)
        if (point) place(point)
        return true
      }
      const reach = gripPixels / zoom
      // The last drawn lies on top.
      const found = [...shown].reverse().find(({ grip }) => Math.hypot(grip.point.x - event.point.x, grip.point.y - event.point.y) <= reach)
      if (!found) return false
      update({ elementId: found.element.id, gripId: found.grip.id, cursor: null, snap: null, pressed: event.point })
      return true
    },
    onPointerMove(event: SvgEditorPointerEvent): boolean {
      return follow(event.point) !== null
    },
    onPointerUp(event: SvgEditorPointerEvent): boolean {
      const held = latest.current
      if (!held?.pressed) return false
      if (Math.hypot(event.point.x - held.pressed.x, event.point.y - held.pressed.y) > CLICK_SLACK / zoom) {
        const point = follow(event.point)
        if (point) place(point)
      } else {
        update({ ...held, pressed: null, cursor: null, snap: null })
      }
      return true
    },
    /** A typed point or distance for the held grip; false when it is not understood. */
    submit(text: string): boolean {
      const found = holding(latest.current)
      if (!found) return false
      const point = parsePointInput(text, {
        from: found.grip.point,
        cursor: found.held.cursor ?? undefined,
        units: document.units,
      })
      if (point) place(point)
      return point !== null
    },
    /** Lets the grip go, leaving the element as it was; false when none was held. */
    cancel(): boolean {
      const was = latest.current !== null
      if (was) update(null)
      return was
    },
    /** What can be done with the held vertex or edge. */
    removeVertex: shape && current!.grip.kind === 'vertex' ? () => change(removeVertex) : null,
    addVertex: shape && current!.grip.kind === 'edge' ? () => change(addVertex) : null,
    toArc: shape && current!.grip.kind === 'edge' && !curved ? () => change((element, index) => setSegmentBulge(element, index, NEW_BULGE)) : null,
    toStraight: curved ? () => change((element, index) => setSegmentBulge(element, index, 0)) : null,
  }
}
