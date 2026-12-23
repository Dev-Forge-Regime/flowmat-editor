import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { Vec2 } from '../geometry/Vec2'
import { clampZoom, pinchCamera, screenToCanvasPoint, zoomCameraAtScreenPoint, type Camera } from '../model/Camera'
import { clientToViewBox, type SvgEditorPointerEvent } from './SvgEditorSurface'

/** How far a finger may wander and still be a tap, in screen pixels. */
const TAP_SLACK = 8

type Handler = (event: SvgEditorPointerEvent) => void

/** How long a gesture has to rest before the drawing is drawn again, in milliseconds. */
const SETTLE = 150

/**
 * The view of an `SvgEditorSurface`: put `ref` and `gestures` on the element around it for wheel zoom, middle-button pan
 * and two-finger pinch, and pass its pointer events through `press`, `drag` and `release`, which hold a first finger back
 * until it is clear that it is not the start of a pinch.
 */
export function useViewport(initial: Camera, width: number, height: number, options: { defer?: boolean } = {}) {
  /** The camera the drawing was last drawn with. */
  const [camera, setState] = useState(initial)
  const latest = useRef(camera)
  const shown = useRef(camera)
  const settle = useRef<number | undefined>(undefined)
  const setCamera = (next: Camera) => {
    window.clearTimeout(settle.current)
    settle.current = undefined
    latest.current = next
    setState(next)
  }
  // A document with another camera (another drawing) brings its view with it.
  const from = `${initial.x} ${initial.y} ${initial.zoom}`
  const [seen, setSeen] = useState(from)
  if (seen !== from) {
    setSeen(from)
    setCamera(initial)
  }

  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const pointers = useRef(new Map<number, Vec2>())
  const pan = useRef<{ id: number; at: Vec2 } | null>(null)
  const tap = useRef<{ event: SvgEditorPointerEvent; at: Vec2 } | null>(null)
  /** Set once two fingers have been down, until all are lifted. */
  const pinched = useRef(false)

  const toView = (client: Vec2) => clientToViewBox(element!.getBoundingClientRect(), width, height, client)

  const surface = () => element?.querySelector<SVGSVGElement>('svg.flowmat-editor-surface') ?? null

  // Cleared in the same frame as the drawing for the new camera appears.
  useLayoutEffect(() => {
    shown.current = camera
    const drawing = surface()
    if (drawing && settle.current === undefined) drawing.style.transform = ''
  })
  useEffect(() => () => window.clearTimeout(settle.current), [])

  /**
   * The camera during a wheel, drag or pinch. With `defer`, a large drawing is not drawn at every step: the picture
   * already painted is moved and scaled, and drawn again once the gesture rests.
   */
  function move(next: Camera) {
    const drawing = options.defer ? surface() : null
    if (!drawing) return setCamera(next)
    latest.current = next
    const was = shown.current
    const rect = element!.getBoundingClientRect()
    const fit = Math.min(rect.width / width, rect.height / height) || 1
    const scale = next.zoom / was.zoom
    const offset = { x: (rect.width - width * fit) / 2, y: (rect.height - height * fit) / 2 }
    drawing.style.transformOrigin = '0 0'
    drawing.style.willChange = 'transform'
    drawing.style.transform = `translate(${offset.x * (1 - scale) + fit * (next.x - scale * was.x)}px, ${
      offset.y * (1 - scale) + fit * (next.y - scale * was.y)
    }px) scale(${scale})`
    window.clearTimeout(settle.current)
    settle.current = window.setTimeout(() => setCamera(latest.current), SETTLE)
  }

  const zoomed = (point: Vec2, factor: number) =>
    zoomCameraAtScreenPoint(latest.current, point, clampZoom(latest.current.zoom * factor))

  useEffect(() => {
    if (!element) return
    // React's wheel listener cannot stop the page from scrolling.
    function wheel(event: WheelEvent) {
      event.preventDefault()
      const lines = event.deltaMode === 1 ? 16 : 1
      move(zoomed(toView({ x: event.clientX, y: event.clientY }), Math.exp(-event.deltaY * lines * 0.0015)))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  })

  const at = (event: PointerEvent): Vec2 => ({ x: event.clientX, y: event.clientY })

  const gestures = {
    onPointerDownCapture(event: PointerEvent) {
      if (event.pointerType === 'touch') {
        pointers.current.set(event.pointerId, at(event))
        if (pointers.current.size > 1) {
          pinched.current = true
          tap.current = null
        }
      } else if (event.button === 1) {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        pan.current = { id: event.pointerId, at: at(event) }
      }
    },
    onPointerMoveCapture(event: PointerEvent) {
      if (pan.current && pan.current.id === event.pointerId) {
        const was = toView(pan.current.at)
        const now = toView(at(event))
        pan.current.at = at(event)
        move({ ...latest.current, x: latest.current.x + now.x - was.x, y: latest.current.y + now.y - was.y })
        return
      }
      if (!pointers.current.has(event.pointerId)) return
      const before = [...pointers.current.values()].slice(0, 2)
      pointers.current.set(event.pointerId, at(event))
      const after = [...pointers.current.values()].slice(0, 2)
      if (before.length === 2) {
        move(pinchCamera(latest.current, [toView(before[0]), toView(before[1])], [toView(after[0]), toView(after[1])]))
      }
    },
    onPointerUpCapture: end,
    onPointerCancelCapture(event: PointerEvent) {
      tap.current = null
      end(event)
    },
  }

  function end(event: PointerEvent) {
    if (pan.current?.id === event.pointerId) pan.current = null
    // Removed after the surface has seen the release, which asks whether a pinch is under way.
    queueMicrotask(() => {
      pointers.current.delete(event.pointerId)
      if (pointers.current.size === 0) pinched.current = false
    })
  }

  /** The event's point under the current camera, which may have moved since it was made. */
  const fresh = (event: SvgEditorPointerEvent): SvgEditorPointerEvent => ({
    ...event,
    point: screenToCanvasPoint(
      toView({ x: event.originalEvent.clientX, y: event.originalEvent.clientY }),
      latest.current,
    ),
  })

  return {
    camera,
    setCamera,
    ref: setElement,
    gestures,
    /** Zoom about the middle of the view. */
    zoomBy(factor: number) {
      setCamera(zoomed({ x: width / 2, y: height / 2 }, factor))
    },
    /** Move the drawing by screen units. */
    panBy(x: number, y: number) {
      setCamera({ ...latest.current, x: latest.current.x + x, y: latest.current.y + y })
    },
    press(event: SvgEditorPointerEvent, down: Handler) {
      // A click while the picture is still being moved: its point is worked out from the camera meant, and the drawing
      // is brought up to date.
      const moving = settle.current !== undefined && event.originalEvent.button === 0
      if (moving) setCamera(latest.current)
      if (event.originalEvent.pointerType !== 'touch') down(moving ? fresh(event) : event)
      else if (!pinched.current) tap.current = { event, at: at(event.originalEvent) }
    },
    drag(event: SvgEditorPointerEvent, down: Handler, move: Handler) {
      if (pinched.current || pan.current || settle.current !== undefined) return
      const held = tap.current
      if (held) {
        const now = at(event.originalEvent)
        if (Math.hypot(now.x - held.at.x, now.y - held.at.y) <= TAP_SLACK) return
        tap.current = null
        down(fresh(held.event))
      }
      move(event)
    },
    release(event: SvgEditorPointerEvent, down: Handler, up: Handler) {
      const held = tap.current
      tap.current = null
      if (pinched.current) return
      if (held) down(fresh(held.event))
      up(event)
    },
  }
}
