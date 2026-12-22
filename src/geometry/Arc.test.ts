import { describe, expect, it } from 'vitest'
import { createArcElement, createPolylineElement } from '../elements/PolylineElement'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { toElementId } from '../model/ElementId'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { polylineToPath } from '../renderer/svg/SvgRenderer'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { arcFromBulge, bulgeThrough, getArcBounds, intersectArcs, intersectSegmentArc, pointOnArc } from './Arc'
import { getElementBounds } from './Bounds'
import { hitTestElement } from './HitTest'
import { resizeElementToBox } from './Transform'

const id = toElementId('p')
const o = { x: 0, y: 0 }
const right = { x: 10, y: 0 }
/** A half circle from (0,0) to (10,0), below the chord on screen. */
const half = arcFromBulge(o, right, 1)!

const expectPoint = (actual: { x: number; y: number }, x: number, y: number) => {
  expect(actual.x).toBeCloseTo(x, 6)
  expect(actual.y).toBeCloseTo(y, 6)
}

describe('arc geometry', () => {
  it('reads a bulge as centre, radius and sweep', () => {
    expectPoint(half.center, 5, 0)
    expect(half.radius).toBeCloseTo(5, 9)
    expectPoint(pointOnArc(half, 0.5), 5, 5)
    expectPoint(pointOnArc(arcFromBulge(o, right, -1)!, 0.5), 5, -5)
    expectPoint(pointOnArc(half, 1), 10, 0)
  })

  it('finds the bulge through a third point, either way round and past a half turn', () => {
    expect(bulgeThrough(o, { x: 5, y: 5 }, right)).toBeCloseTo(1, 9)
    expect(bulgeThrough(o, { x: 5, y: -5 }, right)).toBeCloseTo(-1, 9)
    const wide = arcFromBulge(o, right, bulgeThrough(o, { x: 5, y: 12 }, right))!
    expectPoint(pointOnArc(wide, 0.5), 5, 12)
    expect(Math.abs(wide.sweep)).toBeGreaterThan(Math.PI)
    expect(bulgeThrough(o, { x: 5, y: 0 }, right)).toBe(0)
    expect(bulgeThrough(o, o, right)).toBe(0)
  })

  it('treats no bulge, a flat bulge and no length as straight', () => {
    expect(arcFromBulge(o, right, undefined)).toBeNull()
    expect(arcFromBulge(o, right, 1e-12)).toBeNull()
    expect(arcFromBulge(o, o, 1)).toBeNull()
    expect(arcFromBulge(o, right, Number.NaN)).toBeNull()
  })

  it('bounds only the part of the circle it covers', () => {
    const box = getArcBounds(half)
    expectPoint(box, 0, 0)
    expect(box.width).toBeCloseTo(10, 9)
    expect(box.height).toBeCloseTo(5, 9)
  })

  it('crosses segments and arcs, far from the origin too', () => {
    expect(intersectSegmentArc({ x: 5, y: -10 }, { x: 5, y: 10 }, half)).toHaveLength(1)
    expectPoint(intersectSegmentArc({ x: -5, y: 5 }, { x: 15, y: 5 }, half)[0], 5, 5)
    expect(intersectSegmentArc({ x: -5, y: -2 }, { x: 15, y: -2 }, half)).toEqual([])
    const other = arcFromBulge({ x: 5, y: 0 }, { x: 15, y: 0 }, 1)!
    expect(intersectArcs(half, other)).toHaveLength(1)
    expect(intersectArcs(half, half)).toEqual([])
    const far = arcFromBulge({ x: 1e9, y: 1e9 }, { x: 1e9 + 10, y: 1e9 }, 1)!
    expectPoint(intersectSegmentArc({ x: 1e9 + 5, y: 1e9 }, { x: 1e9 + 5, y: 1e9 + 9 }, far)[0], 1e9 + 5, 1e9 + 5)
  })
})

describe('polyline elements', () => {
  const shape = createPolylineElement({ id, points: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }, { x: 10, y: -10 }] })
  const doc = { ...createEmptyEditorDocument(), elements: [shape] }

  it('boxes its arcs', () => {
    expect(getElementBounds(shape).height).toBeCloseTo(15, 9)
    expect(shape.y).toBeCloseTo(-10, 9)
  })

  it('writes a path with arc commands', () => {
    expect(polylineToPath([{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }], false)).toBe('M 0 0 A 5 5 0 0 0 10 0')
    expect(polylineToPath([{ x: 0, y: 0, bulge: -2 }, { x: 10, y: 0 }], false)).toMatch(/ 0 1 1 10 0$/)
    expect(polylineToPath([o, right, { x: 10, y: 10 }], true)).toBe('M 0 0 L 10 0 L 10 10 L 0 0 Z')
  })

  it('round-trips as format 2 and refuses bad input', () => {
    const written = serializeEditorDocument(doc)
    expect(JSON.parse(written).schemaVersion).toBe(2)
    expect(deserializeEditorDocument(written).elements[0]).toEqual(shape)
    expect(() => deserializeEditorDocument(written.replace('"bulge":1', '"bulge":"1"'))).toThrow('bulge')
  })

  it('is exported with room for the arc', () => {
    const svg = toSvgDocument(doc, { padding: 0 })
    expect(svg).toContain('fill="none"')
    expect(Number(svg.match(/viewBox="\S+ \S+ \S+ (\S+?)"/)![1])).toBeCloseTo(16, 1)
  })

  it('is hit along the arc, and inside only when closed and filled', () => {
    const arc = createArcElement({ id, start: o, through: { x: 5, y: 5 }, end: right })
    expect(hitTestElement(arc, { x: 5, y: 5 })).toBe(true)
    expect(hitTestElement(arc, { x: 5, y: -5 }, { tolerance: 1 })).toBe(false)
    const closed = createPolylineElement({ id, points: [{ x: 0, y: 0, bulge: 1 }, right], closed: true, style: { fill: '#fff' } })
    expect(hitTestElement(closed, { x: 5, y: 2.5 }, { tolerance: 0.5 })).toBe(true)
    expect(hitTestElement({ ...closed, style: { ...closed.style, fill: 'none' } }, { x: 5, y: 2.5 }, { tolerance: 0.5 })).toBe(false)
  })

  it('snaps to arc ends, middle, centre and crossings', () => {
    const arc = createArcElement({ id, start: o, through: { x: 5, y: 5 }, end: right })
    const cross = createPolylineElement({ id: toElementId('c'), points: [{ x: 2, y: -5 }, { x: 2, y: 10 }] })
    const at = (x: number, y: number, kind: 'endpoint' | 'midpoint' | 'center' | 'intersection' | 'perpendicular') =>
      findObjectSnap([arc, cross], { x, y }, { radius: 1, kinds: [kind], from: { x: 5, y: 20 } })!
    expectPoint(at(10, 0.5, 'endpoint').point, 10, 0)
    expectPoint(at(5, 5.5, 'midpoint').point, 5, 5)
    expectPoint(at(5, 0.5, 'center').point, 5, 0)
    expectPoint(at(2, 4.2, 'intersection').point, 2, 4)
    expectPoint(at(5, 5.5, 'perpendicular').point, 5, 5)
  })

  it('does not take a joint for an intersection', () => {
    expect(findObjectSnap([shape], { x: 10, y: 0 }, { radius: 1, kinds: ['intersection'] })).toBeNull()
  })

  it('stays circular when resized unevenly', () => {
    const box = getElementBounds(shape)
    const wide = resizeElementToBox(shape, { ...box, width: box.width * 2 })
    expect(wide.points[0].bulge).toBe(1)
    expect(getElementBounds(wide).width).toBeCloseTo(20, 6)
  })
})
