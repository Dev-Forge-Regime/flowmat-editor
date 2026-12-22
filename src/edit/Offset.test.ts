import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { getElementBounds } from '../geometry/Bounds'
import { toElementId } from '../model/ElementId'
import { offsetElement } from './Offset'

const id = toElementId('o')
const source = toElementId('s')

/** The canvas points of a result, rounded. */
function points(element: ReturnType<typeof offsetElement>) {
  if (!element) return null
  const local = element.type === 'line' ? [element.start, element.end] : element.type === 'polygon' || element.type === 'polyline' ? element.points : []
  return local.map((point) => [Math.round((element.x + point.x) * 1e6) / 1e6 + 0, Math.round((element.y + point.y) * 1e6) / 1e6 + 0])
}

const corner = createPolylineElement({ id: source, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] })
const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]

const rounded = ({ x, y, width, height }: ReturnType<typeof getElementBounds>) => [x, y, width, height].map((v) => Math.round(v * 1e6) / 1e6)

describe('offsetElement', () => {
  it('moves a line to the side given', () => {
    const line = createLineElement({ id: source, start: { x: 0, y: 0 }, end: { x: 100, y: 0 } })
    expect(points(offsetElement(line, 10, { x: 5, y: -3 }, id))).toEqual([[0, -10], [100, -10]])
    expect(points(offsetElement(line, 10, { x: 5, y: 3 }, id))).toEqual([[0, 10], [100, 10]])
  })

  it('joins the pieces of an open polyline', () => {
    expect(points(offsetElement(corner, 10, { x: 50, y: 20 }, id))).toEqual([[0, 10], [90, 10], [90, 100]])
    expect(points(offsetElement(corner, 10, { x: 50, y: -20 }, id))).toEqual([[0, -10], [110, -10], [110, 100]])
  })

  it('offsets closed outlines in or out, whichever way round they run', () => {
    for (const vertices of [square, [...square].reverse()]) {
      const polygon = createPolygonElement({ id: source, points: vertices })
      const inner = offsetElement(polygon, 10, { x: 50, y: 50 }, id)!
      expect(rounded(getElementBounds(inner))).toEqual([10, 10, 80, 80])
      const outer = offsetElement(polygon, 10, { x: 500, y: 50 }, id)!
      expect(rounded(getElementBounds(outer))).toEqual([-10, -10, 120, 120])
    }
  })

  it('gives nothing when the shape is used up', () => {
    const polygon = createPolygonElement({ id: source, points: square })
    expect(offsetElement(polygon, 60, { x: 50, y: 50 }, id)).toBeNull()
    const circle = createEllipseElement({ id: source, x: 0, y: 0, width: 20, height: 20 })
    expect(offsetElement(circle, 10, { x: 10, y: 10 }, id)).toBeNull()
  })

  it('changes a circle radius and a rectangle size, rotation kept', () => {
    const circle = createEllipseElement({ id: source, x: 0, y: 0, width: 20, height: 20 })
    expect(offsetElement(circle, 5, { x: 100, y: 0 }, id)).toMatchObject({ x: -5, y: -5, width: 30, height: 30 })
    const rect = createRectangleElement({ id: source, x: 0, y: 0, width: 40, height: 20, rotation: 90, cornerRadius: 4 })
    expect(offsetElement(rect, 5, { x: 20, y: 10 }, id)).toMatchObject({ x: 5, y: 5, width: 30, height: 10, rotation: 90, cornerRadius: 0 })
    // Outside the turned rectangle, though inside its unturned box.
    expect(offsetElement(rect, 5, { x: 2, y: 10 }, id)).toMatchObject({ width: 50, cornerRadius: 9 })
  })

  it('keeps arcs concentric and joined', () => {
    // A straight run, then a tangent quarter circle of radius 50.
    const bend = createPolylineElement({
      id: source,
      points: [{ x: 0, y: 0 }, { x: 100, y: 0, bulge: -Math.tan(Math.PI / 8) }, { x: 150, y: 50 }],
    })
    const inner = offsetElement(bend, 10, { x: 50, y: 10 }, id)!
    expect(points(inner)).toEqual([[0, 10], [100, 10], [140, 50]])
    expect(inner.type === 'polyline' && inner.points[1].bulge).toBeCloseTo(-Math.tan(Math.PI / 8), 9)
    const outer = offsetElement(bend, 10, { x: 50, y: -10 }, id)!
    expect(points(outer)).toEqual([[0, -10], [100, -10], [160, 50]])
    expect(offsetElement(bend, 60, { x: 50, y: 10 }, id)).toBeNull()
  })

  it('is a new element that keeps the look and drops bindings and groups', () => {
    const line = createLineElement({
      id: source, start: { x: 0, y: 0 }, end: { x: 9, y: 0 }, layerId: 'walls', parentId: toElementId('g'),
      endBinding: { elementId: toElementId('x'), anchor: 'top' },
    })
    expect(offsetElement(line, 1, { x: 0, y: 5 }, id)).toMatchObject({ id, layerId: 'walls', parentId: null, endBinding: null })
  })

  it('refuses what has no offset', () => {
    const text = createTextElement({ id: source, x: 0, y: 0, width: 5, height: 5, text: 'a' })
    const oval = createEllipseElement({ id: source, x: 0, y: 0, width: 20, height: 10 })
    expect(offsetElement(text, 1, { x: 0, y: 0 }, id)).toBeNull()
    expect(offsetElement(oval, 1, { x: 90, y: 0 }, id)).toBeNull()
    expect(offsetElement(corner, 0, { x: 0, y: 5 }, id)).toBeNull()
  })
})
