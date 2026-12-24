import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { toElementId } from '../model/ElementId'
import { resolveDrawingPoint } from '../tools/DrawingPoint'
import { findObjectSnap, findObjectSnaps, MOST_SNAPS } from './ObjectSnap'
import { findObjectTracking } from './ObjectTracking'

const line = createLineElement({ id: toElementId('a'), start: { x: 0, y: 0 }, end: { x: 8, y: 0 } })

describe('stepping through snap points', () => {
  it('lists them nearest first, one of a kind per place, and goes round', () => {
    const twice = [line, { ...line, id: toElementId('b') }]
    const found = findObjectSnaps(twice, { x: 1, y: 0 }, { radius: 10, kinds: ['endpoint', 'midpoint'] })
    expect(found.map(({ kind, point }) => [kind, point.x])).toEqual([['endpoint', 0], ['midpoint', 4], ['endpoint', 8]])
    expect([0, 1, 2, 3].map((skip) => findObjectSnap(twice, { x: 1, y: 0 }, { radius: 10, kinds: ['endpoint', 'midpoint'], skip })!.point.x))
      .toEqual([0, 4, 8, 0])
  })
})

describe('snapping in a crowded drawing', () => {
  it('lists only the nearest few, however many are in reach, and still finds the crossing at the cursor', () => {
    const rows = Array.from({ length: 2000 }, (_, index) =>
      createLineElement({ id: toElementId(`r${index}`), start: { x: 0, y: index * 10 }, end: { x: 1000, y: index * 10 } }))
    const upright = createLineElement({ id: toElementId('u'), start: { x: 503, y: 0 }, end: { x: 503, y: 20000 } })
    const found = findObjectSnaps([...rows, upright], { x: 503, y: 5001 }, { radius: 400 })
    expect(found).toHaveLength(MOST_SNAPS)
    expect(found[0]).toMatchObject({ kind: 'intersection', point: { x: 503, y: 5000 } })
  })
})

describe('object snap tracking', () => {
  const points = [{ x: 0, y: 0 }, { x: 100, y: 80 }]

  it('holds the cursor level or upright with a point, and at the crossing of two', () => {
    expect(findObjectTracking({ x: 50, y: 3 }, 5, { points })).toEqual({
      point: { x: 50, y: 0 },
      paths: [{ from: points[0], to: { x: 50, y: 0 } }],
    })
    expect(findObjectTracking({ x: 98, y: 2 }, 5, { points })!.point).toEqual({ x: 100, y: 0 })
    expect(findObjectTracking({ x: 50, y: 40 }, 5, { points })).toBeNull()
  })

  it('follows other angles by the step, and crosses an ortho line', () => {
    const slant = findObjectTracking({ x: 51, y: 49 }, 5, { points: [points[0]], step: 45 })!
    expect(slant.point.x).toBeCloseTo(50)
    expect(slant.point.y).toBeCloseTo(50)
    // Level from (0, 200), the cursor near upright with the second point.
    const held = findObjectTracking({ x: 97, y: 230 }, 5, { points }, { from: { x: 0, y: 200 }, to: { x: 97, y: 200 } })!
    expect(held.point).toEqual({ x: 100, y: 200 })
    expect(findObjectTracking({ x: 40, y: 200 }, 5, { points }, { from: { x: 0, y: 200 }, to: { x: 40, y: 200 } })).toBeNull()
  })

  it('gives way to object snap and is off with it', () => {
    const options = { snapRadius: 5, track: { points: [{ x: 0, y: 50 }] } }
    expect(resolveDrawingPoint([line], { x: 7, y: 1 }, options).point).toEqual({ x: 8, y: 0 })
    expect(resolveDrawingPoint([line], { x: 70, y: 52 }, options).point).toEqual({ x: 70, y: 50 })
    expect(resolveDrawingPoint([line], { x: 70, y: 52 }, { ...options, off: true }).point).toEqual({ x: 70, y: 52 })
  })
})
