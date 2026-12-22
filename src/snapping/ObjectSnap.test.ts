import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../elements/EllipseElement'
import { createFreehandElement } from '../elements/FreehandElement'
import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createRectangleElement } from '../elements/RectangleElement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { findObjectSnap, intersectSegments, type ObjectSnapOptions } from './ObjectSnap'

const id = toElementId
const line = (name: string, start: Vec2, end: Vec2) => createLineElement({ id: id(name), start, end })
const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 40 })
const circle = createEllipseElement({ id: id('c'), x: 0, y: 0, width: 100, height: 100 })

function snap(elements: EditorElement[], x: number, y: number, options: Partial<ObjectSnapOptions> = {}) {
  return findObjectSnap(elements, { x, y }, { radius: 5, ...options })
}

function expectPoint(found: ReturnType<typeof snap>, x: number, y: number) {
  expect(found).not.toBeNull()
  expect(found!.point.x).toBeCloseTo(x, 6)
  expect(found!.point.y).toBeCloseTo(y, 6)
}

describe('findObjectSnap', () => {
  it.each([
    ['endpoint', 98, 41, 100, 40],
    ['midpoint', 51, 2, 50, 0],
    ['center', 49, 22, 50, 20],
  ])('finds a rectangle %s', (kind, x, y, px, py) => {
    const found = snap([rect], x, y)
    expect(found?.kind).toBe(kind)
    expectPoint(found, px, py)
  })

  it('follows rotation', () => {
    const turned = { ...rect, rotation: 90 }
    expectPoint(snap([turned], 69, -29, { kinds: ['endpoint'] }), 70, -30)
    const oval = createEllipseElement({ id: id('o'), x: 0, y: 0, width: 100, height: 40, rotation: 90 })
    expectPoint(snap([oval], 50, 68, { kinds: ['quadrant'] }), 50, 70)
  })

  it('finds line, polygon and freehand points', () => {
    expect(snap([line('l', { x: 0, y: 0 }, { x: 80, y: 0 })], 41, 1)?.kind).toBe('midpoint')
    const triangle = createPolygonElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 40 }] })
    expectPoint(snap([triangle], 1, 21), 0, 20)
    const stroke = createFreehandElement({ id: id('f'), points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 60, y: 30 }] })
    expect(snap([stroke], 60, 31)?.kind).toBe('endpoint')
    expect(snap([stroke], 30, 0)).toBeNull()
  })

  it('finds where two elements cross or touch', () => {
    const across = line('h', { x: 0, y: 10 }, { x: 100, y: 10 })
    const down = line('v', { x: 30, y: 0 }, { x: 30, y: 60 })
    const found = snap([across, down], 31, 11)
    expect(found).toMatchObject({ kind: 'intersection', elementIds: [across.id, down.id] })
    expectPoint(found, 30, 10)
    const touching = line('t', { x: 70, y: 10 }, { x: 70, y: 60 })
    expectPoint(snap([across, touching], 71, 11, { kinds: ['intersection'] }), 70, 10)
  })

  it('does not take the corners of one shape for intersections', () => {
    expect(snap([rect], 0, 0, { kinds: ['intersection'] })).toBeNull()
  })

  it('finds a stroke crossing itself', () => {
    const loop = createFreehandElement({
      id: id('f'),
      points: [{ x: 0, y: 0 }, { x: 40, y: 40 }, { x: 40, y: 0 }, { x: 0, y: 40 }],
    })
    expectPoint(snap([loop], 21, 20, { kinds: ['intersection'] }), 20, 20)
  })

  it('crosses lines with ellipses, tangents included', () => {
    const through = line('l', { x: -10, y: 50 }, { x: 110, y: 50 })
    expectPoint(snap([circle, through], 99, 49, { kinds: ['intersection'] }), 100, 50)
    const tangent = line('t', { x: -10, y: 0 }, { x: 110, y: 0 })
    expectPoint(snap([circle, tangent], 51, 1, { kinds: ['intersection'] }), 50, 0)
    const past = line('p', { x: -10, y: -1 }, { x: 110, y: -1 })
    expect(snap([circle, past], 50, 0, { kinds: ['intersection'] })).toBeNull()
  })

  it('drops a perpendicular from the previous point', () => {
    const base = line('b', { x: 0, y: 0 }, { x: 100, y: 100 })
    const found = snap([base], 49, 51, { from: { x: 0, y: 100 }, kinds: ['perpendicular'] })
    expectPoint(found, 50, 50)
    expect(snap([base], 49, 51, { kinds: ['perpendicular'] })).toBeNull()
    // The foot would be beyond the end of the segment.
    expect(snap([base], 100, 100, { from: { x: 300, y: 300 }, kinds: ['perpendicular'] })).toBeNull()
    // Onto a circle: along the radius towards the point.
    const onCircle = snap([circle], 84, 84, { from: { x: 200, y: 200 }, kinds: ['perpendicular'] })
    expectPoint(onCircle, 50 + 50 * Math.SQRT1_2, 50 + 50 * Math.SQRT1_2)
    expectPoint(snap([circle], 99, 51, { from: { x: 200, y: 50 }, kinds: ['perpendicular'] }), 100, 50)
  })

  it('takes the nearest candidate and prefers an endpoint on a tie', () => {
    const a = line('a', { x: 0, y: 0 }, { x: 40, y: 0 })
    const b = line('b', { x: 40, y: 0 }, { x: 40, y: 40 })
    expect(snap([a, b], 41, 1)?.kind).toBe('endpoint')
    expect(snap([a, b], 22, 0, { radius: 30 })?.kind).toBe('midpoint')
  })

  it('skips hidden and excluded elements and what is out of reach', () => {
    expect(snap([{ ...rect, hidden: true }], 0, 0)).toBeNull()
    expect(snap([rect], 0, 0, { excludeIds: [rect.id] })).toBeNull()
    expect(snap([rect], -6, 0)).toBeNull()
    expect(snap([rect], Number.NaN, 0)).toBeNull()
  })

  it('copes with coincident points and empty shapes', () => {
    const dot = line('d', { x: 5, y: 5 }, { x: 5, y: 5 })
    const flat = createEllipseElement({ id: id('e'), x: 5, y: 5, width: 0, height: 0 })
    expectPoint(snap([dot, dot, flat], 5, 5, { from: { x: 0, y: 0 } }), 5, 5)
  })

  it('stays exact far from the origin and at tiny sizes', () => {
    const far = 1e9
    const across = line('h', { x: far, y: far + 10 }, { x: far + 100, y: far + 10 })
    const down = line('v', { x: far + 30, y: far }, { x: far + 30, y: far + 60 })
    expectPoint(snap([across, down], far + 31, far + 11), far + 30, far + 10)
    const small = [
      line('h', { x: 0, y: 1e-7 }, { x: 1e-6, y: 1e-7 }),
      line('v', { x: 3e-7, y: 0 }, { x: 3e-7, y: 6e-7 }),
    ]
    const found = snap(small, 3e-7, 1e-7, { radius: 1e-8 })
    expect(found?.kind).toBe('intersection')
    expect(found!.point.x).toBeCloseTo(3e-7, 15)
  })
})

describe('intersectSegments', () => {
  it('returns null for parallel, overlapping, separate and zero-length segments', () => {
    const o = { x: 0, y: 0 }
    const x = { x: 10, y: 0 }
    expect(intersectSegments(o, x, { x: 0, y: 1 }, { x: 10, y: 1 })).toBeNull()
    expect(intersectSegments(o, x, { x: 5, y: 0 }, { x: 15, y: 0 })).toBeNull()
    expect(intersectSegments(o, x, { x: 20, y: -1 }, { x: 20, y: 1 })).toBeNull()
    expect(intersectSegments(o, o, { x: 0, y: -1 }, { x: 0, y: 1 })).toBeNull()
  })
})
