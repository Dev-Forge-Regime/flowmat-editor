import { mapLeader } from './Leader'
import { sum } from '../elements/TableElement'
import { getSpline, mapSpline, splinePoints, withHandles } from './Spline'
import type { Vec2 } from './Vec2'
import { createLineElement } from '../elements/LineElement'
import type { EditorElement } from '../model/EditorElement'
import type { DimensionElement, LeaderElement, LineElement } from '../model/EditorElement'
import { getPolylineBounds } from './Arc'
import { getElementBounds } from './Bounds'
import { boxCenter, boxFromPoints, normalizeBox, type Box2 } from './Box2'
import { getDimensionExtent, getDimensionLine } from './Dimension'

export function translateElement<T extends EditorElement>(element: T, delta: Vec2): T {
  return {
    ...element,
    x: element.x + delta.x,
    y: element.y + delta.y,
  }
}

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export function resizeBoxFromHandle(box: Box2, handle: ResizeHandle, point: Vec2, minSize = 8): Box2 {
  let left = box.x
  let top = box.y
  let right = box.x + box.width
  let bottom = box.y + box.height

  if (handle.includes('w')) left = point.x
  if (handle.includes('e')) right = point.x
  if (handle.includes('n')) top = point.y
  if (handle.includes('s')) bottom = point.y

  const next = normalizeBox({ x: left, y: top, width: right - left, height: bottom - top })
  return {
    x: next.x,
    y: next.y,
    width: Math.max(minSize, next.width),
    height: Math.max(minSize, next.height),
  }
}

export function resizeElementToBox<T extends EditorElement>(element: T, nextBox: Box2): T {
  const currentBox = getElementBounds(element)
  const widthScale = currentBox.width === 0 ? 1 : nextBox.width / currentBox.width
  const heightScale = currentBox.height === 0 ? 1 : nextBox.height / currentBox.height

  switch (element.type) {
    case 'rectangle':
    case 'ellipse':
    case 'group':
    case 'point':
    case 'image':
      return { ...element, x: nextBox.x, y: nextBox.y, width: nextBox.width, height: nextBox.height } as T
    case 'text':
      return {
        ...element,
        x: nextBox.x,
        y: nextBox.y,
        width: nextBox.width,
        height: nextBox.height,
        ...(element.wrapWidth === undefined ? null : { wrapWidth: element.wrapWidth * widthScale }),
      } as T
    case 'polygon':
    case 'wipeout':
      return {
        ...element,
        x: nextBox.x,
        y: nextBox.y,
        width: nextBox.width,
        height: nextBox.height,
        points: element.points.map((point) => ({ x: point.x * widthScale, y: point.y * heightScale })),
      } as T
    case 'freehand':
      return {
        ...element,
        x: nextBox.x,
        y: nextBox.y,
        width: nextBox.width,
        height: nextBox.height,
        points: element.points.map((point) => ({ x: point.x * widthScale, y: point.y * heightScale })),
      } as T
    case 'insert': {
      // A symbol has one scale, taken from the width.
      const scale = element.scale * widthScale
      return {
        ...element,
        x: nextBox.x,
        y: nextBox.y,
        width: element.width * widthScale,
        height: element.height * widthScale,
        scale: scale > 0 ? scale : element.scale,
      } as T
    }
    case 'polyline': {
      const spline = getSpline(element)
      if (spline) {
        // A curve through fit points is not the same one stretched, so it is drawn again from what defines it.
        const mapped = mapSpline(spline, (point) => ({ x: point.x * widthScale, y: point.y * heightScale }))
        // Stretched unevenly, fit points beside control points would no longer give that curve.
        const uneven = Math.abs(widthScale - heightScale) > 1e-9 * Math.max(widthScale, heightScale)
        const stretched = uneven && mapped.control ? withHandles(mapped, mapped.control) : mapped
        const drawn = splinePoints(stretched, element.closed)
        // Flattened to nothing, there is no curve to draw.
        if (!drawn) return element
        const bounds = boxFromPoints(drawn)
        const local = (point: Vec2) => ({ x: point.x - bounds.x, y: point.y - bounds.y })
        return {
          ...element,
          x: nextBox.x,
          y: nextBox.y,
          width: bounds.width,
          height: bounds.height,
          points: drawn.map(local),
          spline: mapSpline(stretched, local),
        } as T
      }
      // Arcs stay circular: a bulge is kept, so uneven scaling changes an arc's radius rather than making an ellipse.
      const points = element.points.map((point) => ({ ...point, x: point.x * widthScale, y: point.y * heightScale }))
      const bounds = getPolylineBounds(points, element.closed)
      return {
        ...element,
        x: nextBox.x,
        y: nextBox.y,
        width: bounds.width,
        height: bounds.height,
        points: points.map((point) => ({ ...point, x: point.x - bounds.x, y: point.y - bounds.y })),
      } as T
    }
    case 'table': {
      // The columns and rows stretch with the box; the lettering keeps its size.
      if (!(widthScale > 0 && heightScale > 0)) return element
      const columns = element.columns.map((size) => size * widthScale)
      const rows = element.rows.map((size) => size * heightScale)
      return { ...element, x: nextBox.x, y: nextBox.y, width: sum(columns), height: sum(rows), columns, rows } as T
    }
    case 'leader': {
      // Further lines may reach past the element's own box: what is stretched is the box round all of them.
      const offset = { x: currentBox.x - element.x, y: currentBox.y - element.y }
      const placed = {
        ...element,
        x: nextBox.x - offset.x * widthScale,
        y: nextBox.y - offset.y * heightScale,
        width: element.width * widthScale,
        height: element.height * heightScale,
      }
      return mapLeader(placed as LeaderElement, (point) => ({ x: point.x * widthScale, y: point.y * heightScale })) as T
    }
    case 'xline':
    case 'ray':
      return {
        ...element,
        x: nextBox.x,
        y: nextBox.y,
        width: nextBox.width,
        height: nextBox.height,
        points: element.points.map((point) => ({ ...point, x: point.x * widthScale, y: point.y * heightScale })),
      } as T
    case 'dimension':
      return resizeDimension(element, nextBox, widthScale, heightScale) as T
    case 'line':
      return {
        ...element,
        x: nextBox.x,
        y: nextBox.y,
        width: nextBox.width,
        height: nextBox.height,
        start: { x: element.start.x * widthScale, y: element.start.y * heightScale },
        end: { x: element.end.x * widthScale, y: element.end.y * heightScale },
      } as T
  }
}

/** The points scale with the box and the offset across its line; the box then follows the new geometry. */
function resizeDimension(element: DimensionElement, nextBox: Box2, widthScale: number, heightScale: number): DimensionElement {
  const straight = element.kind === 'linear' || element.kind === 'aligned'
  // The offset scales across the dimension line; an arc's radius by the mean of the two scales.
  let offsetScale = Math.sqrt(widthScale * heightScale)
  if (straight) {
    const [start] = getDimensionLine({ ...element, offset: 1 })
    offsetScale = Math.hypot((start.x - element.from.x) * widthScale, (start.y - element.from.y) * heightScale)
  }
  const scale = (point: Vec2) => ({ x: point.x * widthScale, y: point.y * heightScale })
  const scaled = {
    ...element,
    from: scale(element.from),
    to: scale(element.to),
    ...(element.vertex ? { vertex: scale(element.vertex) } : null),
    offset: element.offset * offsetScale,
  }
  const bounds = boxFromPoints(getDimensionExtent(scaled))
  const shift = (point: Vec2) => ({ x: point.x - bounds.x, y: point.y - bounds.y })
  return {
    ...scaled,
    from: shift(scaled.from),
    to: shift(scaled.to),
    ...(scaled.vertex ? { vertex: shift(scaled.vertex) } : null),
    x: nextBox.x,
    y: nextBox.y,
    width: bounds.width,
    height: bounds.height,
  }
}

export function resizeElementWithinBox<T extends EditorElement>(element: T, baseBox: Box2, nextBox: Box2): T {
  const currentBox = getElementBounds(element)
  const widthScale = baseBox.width === 0 ? 1 : nextBox.width / baseBox.width
  const heightScale = baseBox.height === 0 ? 1 : nextBox.height / baseBox.height
  return resizeElementToBox(element, {
    x: nextBox.x + (currentBox.x - baseBox.x) * widthScale,
    y: nextBox.y + (currentBox.y - baseBox.y) * heightScale,
    width: currentBox.width * widthScale,
    height: currentBox.height * heightScale,
  })
}

/**
 * Resize a single rotated element by handle-drag, keeping the corner/edge opposite
 * the dragged handle visually pinned in world space (rhwp's `calcResizedBboxRotated`
 * technique). `resizeElementWithinBox`'s plain axis-aligned math is only correct for
 * rotation === 0 — a rotated shape's on-screen handles are rotated too (see
 * `SelectionHandles`), so the drag point has to be read in the shape's local,
 * unrotated frame before the existing resize math applies, and the resulting box
 * has to be re-anchored back into world space afterward.
 */
export function resizeRotatedElementFromHandle<T extends EditorElement>(
  element: T,
  baseBounds: Box2,
  handle: ResizeHandle,
  point: Vec2,
  minSize = 8,
): T {
  const rotation = element.rotation
  const center = boxCenter(baseBounds)
  const localPoint = rotateVector(subtractVec(point, center), -rotation)
  const localPointAbsolute = { x: center.x + localPoint.x, y: center.y + localPoint.y }
  const nextBox = resizeBoxFromHandle(baseBounds, handle, localPointAbsolute, minSize)

  const desiredAnchor = worldAnchorPoint(baseBounds, handle, center, rotation)
  const naiveCenter = boxCenter(nextBox)
  const naiveAnchorOffset = rotateVector(anchorOffsetFromCenter(nextBox, handle), rotation)
  const naiveAnchor = { x: naiveCenter.x + naiveAnchorOffset.x, y: naiveCenter.y + naiveAnchorOffset.y }

  const correctedBox: Box2 = {
    ...nextBox,
    x: nextBox.x + (desiredAnchor.x - naiveAnchor.x),
    y: nextBox.y + (desiredAnchor.y - naiveAnchor.y),
  }
  return resizeElementToBox(element, correctedBox)
}

function worldAnchorPoint(box: Box2, handle: ResizeHandle, center: Vec2, rotation: number): Vec2 {
  const offset = rotateVector(anchorOffsetFromCenter(box, handle), rotation)
  return { x: center.x + offset.x, y: center.y + offset.y }
}

/** The box-local point (relative to its own center) that a handle drag keeps fixed. */
function anchorOffsetFromCenter(box: Box2, handle: ResizeHandle): Vec2 {
  const x = handle.includes('w') ? box.width : 0
  const y = handle.includes('n') ? box.height : 0
  return { x: x - box.width / 2, y: y - box.height / 2 }
}

function subtractVec(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y }
}

function rotateVector(v: Vec2, degrees: number): Vec2 {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return { x: v.x * cos - v.y * sin, y: v.x * sin + v.y * cos }
}

export function rotateElement<T extends EditorElement>(element: T, rotation: number): T {
  return {
    ...element,
    rotation: normalizeRotation(rotation),
  }
}

export type LineEndpoint = 'start' | 'end'

export function moveLineEndpoint(element: LineElement, endpoint: LineEndpoint, point: Vec2): LineElement {
  if (element.rotation !== 0) return element

  const start = {
    x: element.x + element.start.x,
    y: element.y + element.start.y,
  }
  const end = {
    x: element.x + element.end.x,
    y: element.y + element.end.y,
  }

  const rebuilt = createLineElement({
    id: element.id,
    start: endpoint === 'start' ? point : start,
    end: endpoint === 'end' ? point : end,
    rotation: element.rotation,
    opacity: element.opacity,
    parentId: element.parentId,
    locked: element.locked,
    hidden: element.hidden,
    order: element.order,
    style: element.style,
    // Dragging one endpoint by hand detaches only that side from its anchor shape;
    // the other side keeps following its binding on the next recompute.
    startBinding: endpoint === 'start' ? null : element.startBinding,
    endBinding: endpoint === 'end' ? null : element.endBinding,
  })
  return { ...element, ...rebuilt }
}

export function normalizeRotation(rotation: number): number {
  const normalized = rotation % 360
  return normalized < 0 ? normalized + 360 : normalized
}

export function angleBetween(center: Vec2, point: Vec2): number {
  return (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI
}
