import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement, createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { toElementId } from '../model/ElementId'
import type { Vec2 } from '../geometry/Vec2'
import { findBoundary } from './Boundary'

let made = 0
const id = () => toElementId(`e${(made += 1)}`)
const line = (x1: number, y1: number, x2: number, y2: number) => createLineElement({ id: id(), start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })
const corners = (points: readonly Vec2[] | null) =>
  points?.map(({ x, y }) => `${Math.round(x * 100) / 100 + 0},${Math.round(y * 100) / 100 + 0}`).sort()
/** Four lines that overshoot each other at the corners. */
const frame = [line(-10, 0, 110, 0), line(100, -10, 100, 90), line(110, 80, -10, 80), line(0, 90, 0, -10)]

describe('the outline round a picked point', () => {
  it('is found among crossing lines, without what sticks out', () => {
    const found = findBoundary(frame, { x: 50, y: 40 })
    expect(corners(found.outline)).toEqual(['0,0', '0,80', '100,0', '100,80'])
    expect(found.islands).toBe(false)
    // A stub into the room is not part of its wall.
    expect(corners(findBoundary([...frame, line(50, 0, 50, 30)], { x: 20, y: 40 }).outline)).toHaveLength(4)
  })

  it('is the smallest one round the point', () => {
    const split = [...frame, line(40, -5, 40, 85)]
    expect(corners(findBoundary(split, { x: 20, y: 40 }).outline)).toEqual(['0,0', '0,80', '40,0', '40,80'])
    expect(corners(findBoundary(split, { x: 70, y: 40 }).outline)).toEqual(['100,0', '100,80', '40,0', '40,80'])
  })

  it('follows arcs and circles', () => {
    const arch = [line(0, 0, 100, 0), createArcElement({ id: id(), start: { x: 0, y: 0 }, through: { x: 50, y: -50 }, end: { x: 100, y: 0 } })]
    const found = findBoundary(arch, { x: 50, y: -20 }).outline!
    expect(found.some((vertex) => Math.abs(vertex.bulge ?? 0) > 0.9)).toBe(true)

    const circles = [
      createEllipseElement({ id: id(), x: 0, y: 0, width: 100, height: 100 }),
      createEllipseElement({ id: id(), x: 60, y: 0, width: 100, height: 100 }),
    ]
    // The lens both cover: two arcs.
    const lens = findBoundary(circles, { x: 80, y: 50 }).outline!
    expect(corners(lens)).toEqual(['80,10', '80,90'])
    expect(lens.every((vertex) => vertex.bulge)).toBe(true)
  })

  it('takes shapes, turned ones too, and overlapping sides once', () => {
    const rect = { ...createRectangleElement({ id: id(), x: 0, y: 0, width: 100, height: 100 }), rotation: 45 }
    expect(findBoundary([rect], { x: 50, y: 50 }).outline).toHaveLength(4)
    expect(corners(findBoundary([...frame, line(0, 0, 100, 0), line(20, 0, 60, 0)], { x: 50, y: 40 }).outline)).toHaveLength(4)
    const oval = createEllipseElement({ id: id(), x: 0, y: 0, width: 100, height: 40 })
    expect(findBoundary([oval], { x: 50, y: 20 }).outline!.length).toBeGreaterThan(30)
  })

  it('says where it is open', () => {
    const open = [line(0, 0, 100, 0), line(100, 0, 100, 80), line(100, 80, 0, 80), line(0, 80, 0, 20)]
    const found = findBoundary(open, { x: 50, y: 40 })
    expect(found.outline).toBeNull()
    expect(corners(found.openEnds)).toEqual(['0,0', '0,20'])
    expect(findBoundary(frame, { x: 500, y: 40 }).outline).toBeNull()
    expect(findBoundary([], { x: 0, y: 0 })).toEqual({ outline: null, openEnds: [], islands: false })
  })

  it('says when something stands inside', () => {
    const found = findBoundary([...frame, createRectangleElement({ id: id(), x: 40, y: 30, width: 10, height: 10 })], { x: 10, y: 10 })
    expect(found).toMatchObject({ islands: true })
    expect(found.outline).toHaveLength(4)
    expect(corners(findBoundary([...frame, createRectangleElement({ id: id(), x: 40, y: 30, width: 10, height: 10 })], { x: 45, y: 35 }).outline)).toEqual([
      '40,30', '40,40', '50,30', '50,40',
    ])
  })

  it('looks only near the point in a large drawing', () => {
    const room = (x: number, y: number) =>
      createPolylineElement({ id: id(), closed: true, points: [{ x, y }, { x: x + 8, y }, { x: x + 8, y: y + 8 }, { x, y: y + 8 }] })
    const many = Array.from({ length: 5000 }, (_, index) => room((index % 100) * 10, Math.floor(index / 100) * 10))
    const started = performance.now()
    expect(corners(findBoundary(many, { x: 504, y: 254 }).outline)).toEqual(['500,250', '500,258', '508,250', '508,258'])
    expect(performance.now() - started).toBeLessThan(500)
    const between = performance.now()
    findBoundary(many, { x: 509, y: 259 })
    expect(performance.now() - between).toBeLessThan(4000)
  })
})
