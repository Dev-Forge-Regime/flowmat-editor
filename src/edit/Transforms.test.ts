import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { getDimensionGeometry } from '../geometry/Dimension'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { arrayPolar, arrayRectangular, mirrorElements, rotateElementsAbout, scaleElementsAbout } from './Transforms'

const id = toElementId
const o = { x: 0, y: 0 }

/** The canvas places of an element's own points, whatever its type. */
function places(element: EditorElement): Vec2[] {
  const place = toCanvasPoint(element)
  switch (element.type) {
    case 'line':
      return [element.start, element.end].map(place)
    case 'polyline':
    case 'polygon':
      return element.points.map(place)
    case 'dimension':
      return [element.from, element.to, ...getDimensionGeometry(element).line!].map(place)
    default:
      return [{ x: 0, y: 0 }, { x: element.width, y: 0 }, { x: element.width, y: element.height }, { x: 0, y: element.height }].map(place)
  }
}

const sorted = (points: Vec2[]) =>
  points.map((p) => `${(p.x + 0).toFixed(6)},${(p.y + 0).toFixed(6)}`.replace(/-0\.000000/g, '0.000000')).sort()

const line = createLineElement({ id: id('l'), start: { x: 10, y: 0 }, end: { x: 30, y: 5 }, rotation: 20 })
const polyline = createPolylineElement({ id: id('p'), points: [{ x: 1, y: 2, bulge: 0.5 }, { x: 20, y: 4 }, { x: 25, y: 30 }] })
const rect = createRectangleElement({ id: id('r'), x: 5, y: 5, width: 20, height: 10, rotation: 30 })
const dimensions = [
  createDimensionElement({ id: id('a'), from: { x: 3, y: 4 }, to: { x: 40, y: 20 }, offset: 7 }),
  createDimensionElement({ id: id('h'), from: { x: 3, y: 4 }, to: { x: 40, y: 20 }, offset: 7, kind: 'linear' }),
  createDimensionElement({ id: id('v'), from: { x: 3, y: 4 }, to: { x: 4, y: 50 }, offset: 7, kind: 'linear' }),
]
const all = [line, polyline, rect, ...dimensions]

describe('similarity transforms', () => {
  it.each(all.map((element) => [element.id, element] as const))('moves every point of %s as the canvas moves', (_, element) => {
    const cases: [EditorElement[], (p: Vec2) => Vec2][] = [
      [rotateElementsAbout([element], { x: 2, y: 3 }, 90), (p) => ({ x: 2 - (p.y - 3), y: 3 + (p.x - 2) })],
      [scaleElementsAbout([element], { x: 2, y: 3 }, 2.5), (p) => ({ x: 2 + (p.x - 2) * 2.5, y: 3 + (p.y - 3) * 2.5 })],
      [mirrorElements([element], o, { x: 0, y: 10 }), (p) => ({ x: -p.x, y: p.y })],
      [mirrorElements([element], o, { x: 10, y: 10 }), (p) => ({ x: p.y, y: p.x })],
    ]
    for (const [[result], map] of cases) {
      expect(sorted(places(result))).toEqual(sorted(places(element).map(map)))
    }
  })

  it('turns arcs the other way in a mirror', () => {
    const [mirrored] = mirrorElements([polyline], o, { x: 0, y: 1 })
    expect((mirrored as typeof polyline).points[0].bulge).toBe(-0.5)
  })

  it('keeps mirrored text readable and scales its size', () => {
    const text = createTextElement({ id: id('t'), x: 10, y: 10, width: 40, height: 20, text: 'a', rotation: 10 })
    expect(mirrorElements([text], o, { x: 0, y: 1 })[0].rotation).toBe(350)
    expect((scaleElementsAbout([text], o, 2)[0] as typeof text).style.fontSize).toBe(28)
  })

  it('keeps a binding only when its target moves too', () => {
    const bound = createLineElement({ id: id('b'), start: o, end: { x: 1, y: 1 }, startBinding: { elementId: rect.id, anchor: 'top' } })
    expect(rotateElementsAbout([bound], o, 45)[0]).toMatchObject({ startBinding: null })
    expect(rotateElementsAbout([bound, rect], o, 45)[0]).toMatchObject({ startBinding: bound.startBinding })
    expect(mirrorElements([bound, rect], o, { x: 0, y: 1 })[0]).toMatchObject({ startBinding: null })
  })

  it('refuses a zero factor and a mirror line without length', () => {
    expect(() => scaleElementsAbout([rect], o, 0)).toThrow('Scale factor')
    expect(() => mirrorElements([rect], o, o)).toThrow('two different points')
  })
})

describe('arrays', () => {
  let next = 0
  const nextId = () => id(`copy-${(next += 1)}`)
  const square = createRectangleElement({ id: id('s'), x: 100, y: -5, width: 10, height: 10, order: 3 })

  it('fills rows and columns around the original', () => {
    const copies = arrayRectangular([square], { rows: 2, columns: 3, rowSpacing: 50, columnSpacing: -20 }, nextId)
    expect(copies.map(({ x, y }) => [x, y])).toEqual([[80, -5], [60, -5], [100, 45], [80, 45], [60, 45]])
    expect(copies.map((copy) => copy.order)).toEqual([4, 5, 6, 7, 8])
    expect(new Set(copies.map((copy) => copy.id)).size).toBe(5)
  })

  it('leaves copies of a connector unbound', () => {
    const bound = createLineElement({ id: id('b'), start: o, end: { x: 1, y: 1 }, endBinding: { elementId: square.id, anchor: 'top' } })
    const [copy] = arrayRectangular([bound], { rows: 1, columns: 2, rowSpacing: 0, columnSpacing: 5 }, nextId)
    expect(copy).toMatchObject({ endBinding: null })
  })

  it('spaces copies round a full circle or along part of one', () => {
    const full = arrayPolar([square], { center: { x: 0, y: 0 }, count: 4 }, nextId)
    expect(full.map((copy) => copy.rotation)).toEqual([90, 180, 270])
    expect(full[0].x + 5).toBeCloseTo(0, 9)
    expect(full[0].y + 5).toBeCloseTo(105, 9)
    const half = arrayPolar([square], { center: { x: 0, y: 0 }, count: 3, angle: 180, rotateItems: false }, nextId)
    expect(half.map((copy) => copy.rotation)).toEqual([0, 0])
    expect(half[1].x + 5).toBeCloseTo(-105, 9)
  })

  it('refuses counts that are not whole or too large', () => {
    expect(() => arrayRectangular([square], { rows: 0, columns: 1, rowSpacing: 1, columnSpacing: 1 }, nextId)).toThrow('Array counts')
    expect(() => arrayPolar([square], { center: o, count: 1e9 }, nextId)).toThrow('Array counts')
    expect(arrayPolar([square], { center: o, count: 1 }, nextId)).toEqual([])
  })
})
