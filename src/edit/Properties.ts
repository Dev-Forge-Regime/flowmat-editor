import { createLineElement } from '../elements/LineElement'
import { fitTextBox } from '../elements/TextLayout'
import { arcFromBulge } from '../geometry/Arc'
import { toCanvasPoint } from '../geometry/Placement'
import { translateElement } from '../geometry/Transform'
import type { Vec2 } from '../geometry/Vec2'
import { createInsertElement, placeInBox, type BlockDefinition } from '../model/Block'
import type { EditorElement, InsertElement, LineElement, PolylineElement } from '../model/EditorElement'
import { measureElement } from './Measure'
import { rotateElementsAbout } from './Transforms'

/**
 * What PROPERTIES shows of an element's shape. Coordinates and angles are as they are typed: y goes up and angles turn
 * counterclockwise.
 */
export const PROPERTY_KEYS = [
  'x', 'y', 'x2', 'y2', 'length', 'angle', 'radius', 'radius-x', 'radius-y', 'width', 'height', 'rotation', 'scale',
  'text-height', 'area',
] as const
export type PropertyKey = (typeof PROPERTY_KEYS)[number]

export interface Property {
  value: number
  editable: boolean
}

/** Only sizes above 0 are taken for these. */
export const SIZES: ReadonlySet<PropertyKey> = new Set(['length', 'radius', 'radius-x', 'radius-y', 'width', 'height', 'scale', 'text-height'])

const round = (element: EditorElement) =>
  element.type === 'ellipse' && Math.abs(element.width - element.height) <= 1e-9 * Math.max(element.width, element.height)

/** The one arc a polyline is, where it is one, about a centre on the canvas. */
function onlyArc(element: PolylineElement) {
  if (element.closed || element.points.length !== 2 || element.spline) return null
  const arc = arcFromBulge(element.points[0], element.points[1], element.points[0].bulge)
  return arc ? { center: toCanvasPoint(element)(arc.center), radius: arc.radius } : null
}

const insertionPoint = (element: InsertElement, block: BlockDefinition): Vec2 =>
  placeInBox(element)({ x: block.base.x * element.scale, y: block.base.y * element.scale })

const endsOf = (element: LineElement) => {
  const place = toCanvasPoint(element)
  return [place(element.start), place(element.end)] as const
}

/** The point of the canvas that the element's X and Y say. Null where it has none to give. */
function anchorOf(element: EditorElement, blocks: readonly BlockDefinition[]): Vec2 | null {
  const at = (x: number, y: number) => toCanvasPoint(element)({ x, y })
  switch (element.type) {
    case 'line':
      return endsOf(element)[0]
    case 'ellipse':
    case 'point':
      return at(element.width / 2, element.height / 2)
    case 'text':
      // Where the first line's baseline starts.
      return at(0, element.style.fontSize)
    case 'insert': {
      const block = blocks.find((entry) => entry.id === element.blockId)
      return block ? insertionPoint(element, block) : null
    }
    case 'polyline':
      return onlyArc(element)?.center ?? at(0, element.height)
    case 'rectangle':
    case 'polygon':
    case 'freehand':
    case 'table':
      return at(0, element.height)
    default:
      // A dimension and a leader say where they measure and point; construction lines have no end.
      return null
  }
}

const turned = (degrees: number) => ((degrees % 360) + 360) % 360

export function propertiesOf(element: EditorElement, blocks: readonly BlockDefinition[] = []): Map<PropertyKey, Property> {
  const found = new Map<PropertyKey, Property>()
  const say = (key: PropertyKey, value: number, editable = true) => found.set(key, { value: value + 0, editable })
  const anchor = anchorOf(element, blocks)
  if (anchor) {
    say('x', anchor.x)
    say('y', -anchor.y)
  }
  if (element.type === 'line') {
    const [start, end] = endsOf(element)
    say('x2', end.x)
    say('y2', -end.y)
    say('length', Math.hypot(end.x - start.x, end.y - start.y))
    say('angle', turned((Math.atan2(start.y - end.y, end.x - start.x) * 180) / Math.PI))
  } else if (element.type === 'ellipse') {
    if (round(element)) say('radius', element.width / 2)
    else {
      say('radius-x', element.width / 2)
      say('radius-y', element.height / 2)
    }
  } else if (element.type === 'polyline') {
    const arc = onlyArc(element)
    if (arc) say('radius', arc.radius)
  } else if (element.type === 'rectangle') {
    say('width', element.width)
    say('height', element.height)
  }
  if (element.type === 'insert') say('scale', element.scale)
  const turns = element.type === 'rectangle' || element.type === 'text' || element.type === 'insert' || (element.type === 'ellipse' && !round(element))
  if (turns && anchor) say('rotation', turned(-element.rotation))
  if (element.type === 'text' || element.type === 'dimension' || element.type === 'leader') say('text-height', element.style.fontSize)
  if (element.type !== 'line') {
    const measure = measureElement(element)
    if (measure && element.type !== 'dimension' && element.type !== 'leader') {
      say('length', measure.length, false)
      if (measure.area !== null) say('area', measure.area, false)
    }
  }
  return found
}

/** A line between two points of the canvas, otherwise as it was; an end that moved lets go of what it was joined to. */
function between(element: LineElement, start: Vec2, end: Vec2): LineElement {
  const [was, to] = endsOf(element)
  const made = createLineElement({ id: element.id, start, end, style: element.style })
  const moved = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) > 1e-9
  return {
    ...element,
    x: made.x,
    y: made.y,
    width: made.width,
    height: made.height,
    rotation: 0,
    start: made.start,
    end: made.end,
    startBinding: moved(was, start) ? null : element.startBinding,
    endBinding: moved(to, end) ? null : element.endBinding,
  }
}

/** The element changed, its anchor kept where it was. */
function keeping(element: EditorElement, next: EditorElement, blocks: readonly BlockDefinition[]): EditorElement {
  const [was, now] = [anchorOf(element, blocks)!, anchorOf(next, blocks)!]
  return translateElement(next, { x: was.x - now.x, y: was.y - now.y })
}

/** The element with one property changed; null where it has no such property to change, or the value cannot be. */
export function setProperty(
  element: EditorElement,
  key: PropertyKey,
  value: number,
  blocks: readonly BlockDefinition[] = [],
): EditorElement | null {
  const has = propertiesOf(element, blocks).get(key)
  if (!has?.editable || !Number.isFinite(value) || (SIZES.has(key) && !(value > 0))) return null

  if (element.type === 'line' && key !== 'text-height') {
    const [start, end] = endsOf(element)
    if (key === 'x') return between(element, { x: value, y: start.y }, end)
    if (key === 'y') return between(element, { x: start.x, y: -value }, end)
    if (key === 'x2') return between(element, start, { x: value, y: end.y })
    if (key === 'y2') return between(element, start, { x: end.x, y: -value })
    const length = key === 'length' ? value : has && Math.hypot(end.x - start.x, end.y - start.y)
    const radians = key === 'angle' ? (-value * Math.PI) / 180 : Math.atan2(end.y - start.y, end.x - start.x)
    return between(element, start, { x: start.x + Math.cos(radians) * length, y: start.y + Math.sin(radians) * length })
  }

  if (key === 'x' || key === 'y') {
    const anchor = anchorOf(element, blocks)!
    return translateElement(element, key === 'x' ? { x: value - anchor.x, y: 0 } : { x: 0, y: -value - anchor.y })
  }
  if (key === 'rotation') {
    const degrees = -value - element.rotation
    return rotateElementsAbout([element], anchorOf(element, blocks)!, degrees)[0]
  }
  if (key === 'text-height') {
    if (element.type === 'text') return keeping(element, fitTextBox({ ...element, style: { ...element.style, fontSize: value } }), blocks)
    if (element.type === 'dimension' || element.type === 'leader') return { ...element, style: { ...element.style, fontSize: value } }
    return null
  }
  if (element.type === 'insert' && key === 'scale') {
    const block = blocks.find((entry) => entry.id === element.blockId)!
    const made = createInsertElement(
      block,
      { id: element.id, at: insertionPoint(element, block), scale: value, rotation: element.rotation, mirrored: element.mirrored },
      blocks,
    )
    return { ...element, x: made.x, y: made.y, width: made.width, height: made.height, scale: made.scale }
  }
  if (element.type === 'polyline' && key === 'radius') {
    const arc = onlyArc(element)!
    const factor = value / arc.radius
    const points = element.points.map((point) => ({ ...point, x: point.x * factor, y: point.y * factor }))
    const next = { ...element, points, width: element.width * factor, height: element.height * factor }
    return translateElement(next, { x: arc.center.x - onlyArc(next)!.center.x, y: arc.center.y - onlyArc(next)!.center.y })
  }
  if (element.type === 'ellipse') {
    const width = key === 'radius' || key === 'radius-x' ? value * 2 : element.width
    const height = key === 'radius' || key === 'radius-y' ? value * 2 : element.height
    return keeping(element, { ...element, width, height }, blocks)
  }
  if (element.type === 'rectangle' && (key === 'width' || key === 'height')) {
    return keeping(element, { ...element, [key]: value }, blocks)
  }
  return null
}
