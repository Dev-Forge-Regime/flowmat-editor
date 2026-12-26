import { mapLeader } from '../geometry/Leader'
import { MOST_PLACES, measurePlaces, type MeasuredPath, type PathPlace } from './Divide'
import { getSpline, mapSpline } from '../geometry/Spline'
import { unitVector } from '../geometry/Direction'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement, ElementBinding } from '../model/EditorElement'
import { cloneEditorElement } from '../model/EditorElementClone'
import { relinkAnchors } from '../model/ElementRefs'
import type { ElementId } from '../model/ElementId'

/** A move, turn, uniform scaling or reflection of the canvas. */
export interface Similarity {
  map: (point: Vec2) => Vec2
  /** An element's rotation afterwards. */
  turn: (rotation: number) => number
  scale: number
  mirrored: boolean
}

export function rotateElementsAbout(elements: readonly EditorElement[], base: Vec2, degrees: number): EditorElement[] {
  const direction = unitVector(degrees)
  return apply(elements, {
    map: (point) => {
      const x = point.x - base.x
      const y = point.y - base.y
      return { x: base.x + x * direction.x - y * direction.y, y: base.y + x * direction.y + y * direction.x }
    },
    turn: (rotation) => rotation + degrees,
    scale: 1,
    mirrored: false,
  })
}

/** Sizes and text sizes are multiplied; line widths are not. */
export function scaleElementsAbout(elements: readonly EditorElement[], base: Vec2, factor: number): EditorElement[] {
  if (!(factor > 0) || !Number.isFinite(factor)) {
    throw new Error('Scale factor must be a positive finite number.')
  }
  return apply(elements, {
    map: (point) => ({ x: base.x + (point.x - base.x) * factor, y: base.y + (point.y - base.y) * factor }),
    turn: (rotation) => rotation,
    scale: factor,
    mirrored: false,
  })
}

/** Reflects across the line through `a` and `b`. Text moves and turns but stays readable. */
export function mirrorElements(elements: readonly EditorElement[], a: Vec2, b: Vec2): EditorElement[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (!(length > 0)) {
    throw new Error('A mirror line needs two different points.')
  }
  const ux = (b.x - a.x) / length
  const uy = (b.y - a.y) / length
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI
  return apply(elements, {
    map: (point) => {
      const along = (point.x - a.x) * ux + (point.y - a.y) * uy
      return { x: 2 * (a.x + along * ux) - point.x, y: 2 * (a.y + along * uy) - point.y }
    },
    turn: (rotation) => 2 * angle - rotation,
    scale: 1,
    mirrored: true,
  })
}

export interface RectangularArray {
  rows: number
  columns: number
  /** From one row to the next; positive goes down the canvas. */
  rowSpacing: number
  /** From one column to the next; positive goes right. */
  columnSpacing: number
}

export interface PolarArray {
  center: Vec2
  /** How many there are in the end, the original included. */
  count: number
  /** The angle filled, in degrees clockwise on screen. 360 (the default) spaces them evenly round the circle. */
  angle?: number
  /** Turn each copy with its place (the default), or keep it upright. */
  rotateItems?: boolean
}

/** Gives each copy a new id. */
export type NextElementId = (source: EditorElement) => ElementId

const MOST_COPIES = 10_000

/** The new elements of a rectangular array; the originals stay as the first cell. */
export function arrayRectangular(
  elements: readonly EditorElement[],
  array: RectangularArray,
  nextId: NextElementId,
): EditorElement[] {
  const { rows, columns, rowSpacing, columnSpacing } = array
  checkCount(rows * columns * elements.length, rows, columns)
  const copies: EditorElement[] = []
  let order = highestOrder(elements)
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (row === 0 && column === 0) continue
      const offset = { x: column * columnSpacing, y: row * rowSpacing }
      const made = elements.map((element) => detach(cloneEditorElement(element, nextId(element), (order += 1), offset)))
      copies.push(...relinkAnchors(made, elements))
    }
  }
  return copies
}

/** The new elements of a polar array around a point. */
export function arrayPolar(elements: readonly EditorElement[], array: PolarArray, nextId: NextElementId): EditorElement[] {
  const { center, count, angle = 360, rotateItems = true } = array
  checkCount(count * elements.length, count)
  if (elements.length === 0 || count < 2) return []
  // A full circle ends where it began, so it is divided by the count; a part of one has an item at both ends.
  const step = angle / (Math.abs(angle) >= 360 ? count : count - 1)
  const middle = middleOf(elements)
  const copies: EditorElement[] = []
  let order = highestOrder(elements)
  for (let index = 1; index < count; index += 1) {
    const turned = rotateElementsAbout(elements, center, step * index)
    // Upright copies keep their own angle and only take the place the turn gives the group's middle.
    const moved = middleOf(turned)
    const items = rotateItems
      ? turned
      : elements.map((element) => ({ ...element, x: element.x + moved.x - middle.x, y: element.y + moved.y - middle.y }))
    const made = items.map((item, position) =>
      detach(cloneEditorElement(item, nextId(elements[position]), (order += 1), { x: 0, y: 0 })),
    )
    copies.push(...relinkAnchors(made, elements))
  }
  return copies
}

export interface PathArray {
  /** How many there are in the end, the original included, spread over the whole path; or else `spacing`. */
  count?: number
  /** The distance along the path from one to the next, for as far as it goes. */
  spacing?: number
  /** Turn each copy as the path turns (the default), or keep it as the original. */
  align?: boolean
  /** Go from the path's end instead of its start. */
  fromEnd?: boolean
}

/**
 * ARRAYPATH: the new elements of an array along a path. The originals stay as the first item and stand for the start of
 * the path; each copy is moved, and with `align` turned, as far as its place is from there. Null when the numbers give no
 * place or too many.
 */
export function arrayPath(
  elements: readonly EditorElement[],
  path: MeasuredPath,
  array: PathArray,
  nextId: NextElementId,
): EditorElement[] | null {
  const { count, spacing, align = true, fromEnd = false } = array
  const way = (place: PathPlace): PathPlace => (fromEnd ? { at: place.at, angle: place.angle + 180 } : place)
  let places: PathPlace[] | null
  if (count !== undefined) {
    // An open path has an item at both its ends; a closed one ends where it began.
    const parts = path.closed ? count : count - 1
    places =
      Number.isInteger(count) && count >= 2 && count <= MOST_PLACES
        ? Array.from({ length: count - 1 }, (_, index) => {
            const along = (path.length * (index + 1)) / parts
            return path.place(fromEnd ? path.length - along : along)
          })
        : null
  } else places = spacing === undefined ? null : measurePlaces(path, spacing, fromEnd)
  if (!places || places.length === 0 || (places.length + 1) * elements.length > MOST_COPIES) return null

  const start = way(path.place(fromEnd ? path.length : 0))
  const copies: EditorElement[] = []
  let order = highestOrder(elements)
  for (const found of places) {
    const place = way(found)
    const by = { x: place.at.x - start.at.x, y: place.at.y - start.at.y }
    const moved = elements.map((element) => ({ ...element, x: element.x + by.x, y: element.y + by.y }))
    const turn = align ? place.angle - start.angle : 0
    const items = turn === 0 ? moved : rotateElementsAbout(moved, place.at, turn)
    const made = items.map((item, position) =>
      detach(cloneEditorElement(item, nextId(elements[position]), (order += 1), { x: 0, y: 0 })),
    )
    copies.push(...relinkAnchors(made, elements))
  }
  return copies
}

/** The elements under a similarity, as `rotateElementsAbout` and the others make it. */
export function placeElements(elements: readonly EditorElement[], similarity: Similarity): EditorElement[] {
  return apply(elements, similarity)
}

function apply(elements: readonly EditorElement[], similarity: Similarity): EditorElement[] {
  const moving = new Set(elements.map((element) => element.id))
  return elements.map((element) => transform(element, similarity, moving))
}

function transform(element: EditorElement, similarity: Similarity, moving: ReadonlySet<ElementId>): EditorElement {
  const { map, turn, scale, mirrored } = similarity
  const width = element.width * scale
  const height = element.height * scale
  const center = map({ x: element.x + element.width / 2, y: element.y + element.height / 2 })
  let rotation = ((turn(element.rotation) % 360) + 360) % 360
  const box = { x: center.x - width / 2, y: center.y - height / 2, width, height }
  // A reflection is a turn after flipping the element's own geometry top to bottom.
  const local = <T extends Vec2>(point: T): T => ({
    ...point,
    x: point.x * scale,
    y: mirrored ? height - point.y * scale : point.y * scale,
  })

  switch (element.type) {
    case 'rectangle':
      return { ...element, ...box, rotation, cornerRadius: element.cornerRadius * scale }
    case 'ellipse':
    case 'group':
    case 'point':
    case 'image':
      return { ...element, ...box, rotation }
    case 'insert': {
      const { mirrored: was = false, ...rest } = element
      const placed = { ...rest, ...box, scale: element.scale * scale }
      if (!mirrored) return { ...placed, rotation, ...(was ? { mirrored: true } : null) }
      // An insert flips left to right where geometry flips top to bottom: the same, half a turn on.
      return { ...placed, rotation: (rotation + 180) % 360, ...(was ? null : { mirrored: true }) }
    }
    case 'table':
      // Mirrored, a table takes the mirrored place and still reads: columns keep their order, as text does.
      if (mirrored && rotation > 90 && rotation < 270) rotation = (rotation + 180) % 360
      return {
        ...element,
        ...box,
        rotation,
        ...(scale === 1 ? null : { columns: element.columns.map((size) => size * scale), rows: element.rows.map((size) => size * scale) }),
      }
    case 'text':
      if (mirrored && rotation > 90 && rotation < 270) rotation = (rotation + 180) % 360
      return {
        ...element,
        ...box,
        rotation,
        ...(element.wrapWidth === undefined ? null : { wrapWidth: element.wrapWidth * scale }),
        style: { ...element.style, fontSize: element.style.fontSize * scale },
      }
    case 'leader':
      return mapLeader({ ...element, ...box, rotation }, local)
    case 'polygon':
    case 'wipeout':
    case 'freehand':
    case 'xline':
    case 'ray':
      return { ...element, ...box, rotation, points: element.points.map(local) }
    case 'polyline':
      return {
        ...element,
        ...box,
        rotation,
        ...(element.spline && getSpline(element) ? { spline: mapSpline(element.spline, local) } : null),
        points: element.points.map((point) => {
          const placed = local(point)
          return mirrored && point.bulge ? { ...placed, bulge: -point.bulge } : placed
        }),
      }
    case 'line': {
      // A connector stays bound only while what it is bound to moves with it, and not through a reflection.
      const keep = (binding: ElementBinding | null | undefined) =>
        binding && (mirrored || !moving.has(binding.elementId)) ? null : binding
      return {
        ...element,
        ...box,
        rotation,
        start: local(element.start),
        end: local(element.end),
        ...(element.startBinding === undefined ? null : { startBinding: keep(element.startBinding) }),
        ...(element.endBinding === undefined ? null : { endBinding: keep(element.endBinding) }),
      }
    }
    case 'dimension': {
      // Flipping turns "above" into "below"; only a vertical dimension's left and right stay.
      const flips = element.kind === 'aligned' || (element.kind === 'linear' && element.axis !== 'vertical')
      const sign = mirrored && flips ? -1 : 1
      return {
        ...element,
        ...box,
        rotation,
        // Only a block's dimensions are scaled in text too, as the whole symbol grows.
        from: local(element.from),
        ...(element.vertex ? { vertex: local(element.vertex) } : null),
        to: local(element.to),
        offset: element.offset * scale * sign,
      }
    }
  }
}

/** A copy of a connector must not keep following what the original is bound to. */
function detach(element: EditorElement): EditorElement {
  return element.type === 'line' ? { ...element, startBinding: null, endBinding: null } : element
}

function middleOf(elements: readonly EditorElement[]): Vec2 {
  const xs = elements.map((element) => element.x + element.width / 2)
  const ys = elements.map((element) => element.y + element.height / 2)
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
}

function highestOrder(elements: readonly EditorElement[]): number {
  return Math.max(0, ...elements.map((element) => element.order))
}

function checkCount(total: number, ...counts: number[]): void {
  if (!counts.every((count) => Number.isInteger(count) && count >= 1) || !(total <= MOST_COPIES)) {
    throw new Error(`Array counts must be whole numbers from 1, giving at most ${MOST_COPIES} elements.`)
  }
}
