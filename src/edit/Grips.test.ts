import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { createSymbolBlock } from '../model/Symbols'
import { createInsertElement, getInsertionPoint } from '../model/Block'
import { getDimensionGeometry } from '../geometry/Dimension'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { addVertex, dragGrip, getGrips, removeVertex, setSegmentBulge, type VertexElement } from './Grips'

const id = toElementId('e')
const round = ({ x, y }: Vec2) => [Math.round(x * 1000) / 1000 + 0, Math.round(y * 1000) / 1000 + 0]
const points = (element: EditorElement, kind?: string) =>
  getGrips(element).filter((grip) => !kind || grip.kind === kind).map((grip) => round(grip.point))
const square = createPolylineElement({
  id, closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
})

describe('grips of each element', () => {
  it('moves a line by its end or by its middle', () => {
    const line = createLineElement({
      id, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, startBinding: { elementId: toElementId('a'), anchor: 'top' },
      endBinding: { elementId: toElementId('b'), anchor: 'top' },
    })
    expect(points(line)).toEqual([[0, 0], [100, 0], [50, 0]])
    const stretched = dragGrip(line, 'vertex-1', { x: 100, y: 40 })
    expect(points(stretched)).toEqual([[0, 0], [100, 40], [50, 20]])
    expect(stretched).toMatchObject({ startBinding: { elementId: 'a' }, endBinding: null })
    expect(points(dragGrip(line, 'move-0', { x: 60, y: 10 }))).toEqual([[10, 10], [110, 10], [60, 10]])
    expect(dragGrip(line, 'vertex-1', { x: 0, y: 0 })).toBe(line)
    expect(dragGrip(line, 'vertex-1', { x: 100, y: 0 })).toBe(line)
  })

  it('keeps a turned element turned, with the other points where they were', () => {
    const line = createLineElement({ id, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, rotation: 90 })
    expect(points(line, 'vertex')).toEqual([[50, -50], [50, 50]])
    const moved = dragGrip(line, 'vertex-1', { x: 80, y: 90 })
    expect(moved.rotation).toBe(90)
    expect(points(moved, 'vertex')).toEqual([[50, -50], [80, 90]])
  })

  it('moves a polyline vertex or a whole side, and bends an arc by its middle', () => {
    expect(points(dragGrip(square, 'vertex-2', { x: 130, y: 120 }), 'vertex')).toEqual([[0, 0], [100, 0], [130, 120], [0, 100]])
    expect(points(dragGrip(square, 'edge-1', { x: 120, y: 60 }), 'vertex')).toEqual([[0, 0], [120, 10], [120, 110], [0, 100]])

    const arc = setSegmentBulge(square, 0, 1) as VertexElement
    // A positive bulge turns counterclockwise on screen: from left to right it passes below.
    expect(points(arc, 'edge')[0]).toEqual([50, 50])
    const bent = dragGrip(arc, 'edge-0', { x: 50, y: -20 })
    expect(points(bent, 'edge')[0]).toEqual([50, -20])
    expect(points(bent, 'vertex')).toEqual(points(square, 'vertex'))
    expect(dragGrip(arc, 'edge-0', { x: 50, y: 0 })).toMatchObject({ points: [{ x: 0, y: 0 }, {}, {}, {}] })
  })

  it('adds and removes vertices, splitting an arc into its halves', () => {
    const open = createPolylineElement({ id, points: [{ x: 0, y: 0, bulge: 1 }, { x: 100, y: 0 }, { x: 100, y: 100 }] })
    const added = addVertex(open, 0)
    expect(points(added, 'vertex')).toEqual([[0, 0], [50, 50], [100, 0], [100, 100]])
    // Both halves lie on the same circle.
    expect(round(getGrips(added).find((grip) => grip.id === 'edge-0')!.point)).toEqual([14.645, 35.355])

    expect(points(removeVertex(added, 1), 'vertex')).toEqual(points(open, 'vertex'))
    expect(removeVertex(added, 1)).toMatchObject({ points: [{ x: 0 }, {}, {}] })
    const two = removeVertex(open, 2)
    expect(two.points).toHaveLength(2)
    expect(removeVertex(two, 0)).toBe(two)
    expect(removeVertex(square, 0).points).toHaveLength(3)
    expect(addVertex(open, 2)).toBe(open)
  })

  it('turns a polygon into a polyline when a side is bent', () => {
    const polygon = createPolygonElement({ id, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 8 }] })
    expect(addVertex(polygon, 2)).toMatchObject({ type: 'polygon' })
    expect(addVertex(polygon, 2).points).toHaveLength(4)
    expect(setSegmentBulge(polygon, 0, 0.5)).toMatchObject({ type: 'polyline', closed: true })
    expect(setSegmentBulge(polygon, 0, 0)).toBe(polygon)
  })

  it('resizes a rectangle from a corner or a side, turned or not', () => {
    const rect = createRectangleElement({ id, x: 0, y: 0, width: 100, height: 50 })
    expect(dragGrip(rect, 'corner-2', { x: 120, y: 80 })).toMatchObject({ x: 0, y: 0, width: 120, height: 80 })
    expect(dragGrip(rect, 'side-3', { x: 30, y: 999 })).toMatchObject({ x: 30, y: 0, width: 70, height: 50 })
    // Past the opposite corner it opens the other way.
    expect(dragGrip(rect, 'corner-2', { x: -10, y: -10 })).toMatchObject({ x: -10, y: -10, width: 10, height: 10 })
    expect(dragGrip(rect, 'side-0', { x: 0, y: 50 })).toBe(rect)

    const turned = { ...rect, rotation: 30 }
    const [a, , c] = getGrips(turned).map((grip) => grip.point)
    const resized = dragGrip(turned, 'corner-2', { x: c.x + 17, y: c.y + 5 })
    expect(resized.rotation).toBe(30)
    expect(round(getGrips(resized)[0].point)).toEqual(round(a))
    expect(round(getGrips(resized)[2].point)).toEqual(round({ x: c.x + 17, y: c.y + 5 }))
  })

  it('keeps a circle round and an ellipse centred', () => {
    const circle = createEllipseElement({ id, x: 0, y: 0, width: 100, height: 100 })
    expect(dragGrip(circle, 'quadrant-0', { x: 50, y: 130 })).toMatchObject({ x: -30, y: -30, width: 160, height: 160 })
    const ellipse = createEllipseElement({ id, x: 0, y: 0, width: 100, height: 60 })
    expect(dragGrip(ellipse, 'quadrant-1', { x: 999, y: 90 })).toMatchObject({ x: 0, y: -30, width: 100, height: 120 })
    expect(dragGrip(ellipse, 'move-0', { x: 60, y: 30 })).toMatchObject({ x: 10, y: 0, width: 100 })
  })

  it('moves a block by its base point and text by where it starts', () => {
    const block = createSymbolBlock('pump')
    const insert = createInsertElement(block, { id, at: { x: 100, y: 100 }, rotation: 45 })
    expect(getGrips(insert, [block]).map((grip) => round(grip.point))).toEqual([[100, 100]])
    const moved = dragGrip(insert, 'move-0', { x: 10, y: 20 }, [block])
    expect(moved.type === 'insert' && round(getInsertionPoint(moved, block))).toEqual([10, 20])

    const text = createTextElement({ id, x: 0, y: 0, width: 50, height: 20, text: 'a', style: { fontSize: 10 } })
    expect(points(text)).toEqual([[0, 10]])
    expect(dragGrip(text, 'move-0', { x: 5, y: 15 })).toMatchObject({ x: 5, y: 5 })
  })

  it('changes what a dimension measures, or where it stands', () => {
    const value = (element: EditorElement) => (element.type === 'dimension' ? getDimensionGeometry(element).value : NaN)
    const linear = createDimensionElement({ id, kind: 'linear', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20 })
    expect(points(linear)).toEqual([[0, 0], [100, 0], [50, -20]])
    expect(value(dragGrip(linear, 'vertex-1', { x: 150, y: 30 }))).toBe(150)
    expect(points(dragGrip(linear, 'offset-0', { x: 0, y: 40 }), 'offset')).toEqual([[50, 40]])

    const aligned = createDimensionElement({ id, from: { x: 0, y: 0 }, to: { x: 30, y: 40 }, offset: 10 })
    const stood = dragGrip(aligned, 'offset-0', { x: 0, y: 0 })
    expect(stood).toMatchObject({ offset: 0 })

    const angle = createDimensionElement({ id, kind: 'angular', vertex: { x: 0, y: 0 }, from: { x: 100, y: 0 }, to: { x: 0, y: 100 }, offset: 50 })
    expect(value(dragGrip(angle, 'vertex-1', { x: 100, y: 100 }))).toBeCloseTo(45)
    expect(dragGrip(angle, 'offset-0', { x: 80, y: 0 })).toMatchObject({ offset: 80 })

    const radius = createDimensionElement({ id, kind: 'radius', from: { x: 0, y: 0 }, to: { x: 10, y: 0 } })
    expect(value(dragGrip(radius, 'vertex-1', { x: 0, y: 25 }))).toBe(25)
    expect(points(dragGrip(radius, 'move-0', { x: 5, y: 5 }))).toEqual([[5, 5], [15, 5]])
  })
})
