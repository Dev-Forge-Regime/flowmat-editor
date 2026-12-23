import { describe, expect, it } from 'vitest'
import { rotateElementsAbout } from '../edit/Transforms'
import { createDimensionElement } from '../elements/DimensionElement'
import { getDimensionGeometry } from '../geometry/Dimension'
import { toCanvasPoint } from '../geometry/Placement'
import type { DimensionElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { canChain, chainDimension, findChainBase } from './DimensionChain'

const id = toElementId
const base = createDimensionElement({
  id: id('a'), kind: 'linear', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 30, layerId: 'w', precision: 1,
  style: { fontSize: 10 }, order: 1,
})
const round = (value: number) => Math.round(value * 1000) / 1000 + 0
/** The measured points and the ends of the dimension line, on the canvas. */
function placed(element: DimensionElement) {
  const at = toCanvasPoint(element)
  const [start, end] = getDimensionGeometry(element).line!
  return [element.from, element.to, start, end].map((point) => [round(at(point).x), round(at(point).y)])
}

describe('dimensions that go on from another', () => {
  it('continue in one line from where the base ends', () => {
    const next = chainDimension(base, { x: 160, y: 20 }, 'continue', { id: id('b') })!
    expect(placed(next)).toEqual([[100, 0], [160, 20], [100, -30], [160, -30]])
    expect(next).toMatchObject({ kind: 'linear', axis: 'horizontal', layerId: 'w', precision: 1, style: { fontSize: 10 } })
    expect(getDimensionGeometry(next).value).toBe(60)
  })

  it('stack from where the base starts', () => {
    const first = chainDimension(base, { x: 160, y: 20 }, 'baseline', { id: id('b') })!
    const second = chainDimension(base, { x: 200, y: 0 }, 'baseline', { id: id('c'), step: 2 })!
    expect(placed(first)[0]).toEqual([0, 0])
    expect([placed(first)[2][1], placed(second)[2][1]]).toEqual([-40.8, -51.6])
    // A line below the points stacks downwards.
    const below = chainDimension({ ...base, offset: -30 }, { x: 160, y: 0 }, 'baseline', { id: id('d') })!
    expect(below.offset).toBeCloseTo(-40.8)
  })

  it('keep the turn of a turned base, and the slant of an aligned one', () => {
    const turned = rotateElementsAbout([base], { x: 0, y: 0 }, 90)[0] as DimensionElement
    const next = chainDimension(turned, { x: 0, y: 160 }, 'continue', { id: id('b') })!
    expect(next.rotation).toBe(90)
    expect(placed(next)).toEqual([[0, 100], [0, 160], [30, 100], [30, 160]])

    const aligned = createDimensionElement({ id: id('s'), from: { x: 0, y: 0 }, to: { x: 30, y: 40 }, offset: 10 })
    const on = chainDimension(aligned, { x: 60, y: 80 }, 'continue', { id: id('b') })!
    expect(on.offset).toBeCloseTo(10)
  })

  it('go round an angle', () => {
    const angle = createDimensionElement({ id: id('g'), kind: 'angular', vertex: { x: 0, y: 0 }, from: { x: 100, y: 0 }, to: { x: 100, y: 100 }, offset: 50 })
    const next = chainDimension(angle, { x: 0, y: 100 }, 'continue', { id: id('b') })!
    expect(getDimensionGeometry(next).value).toBeCloseTo(45)
    const wide = chainDimension(angle, { x: 0, y: 100 }, 'baseline', { id: id('c') })!
    expect(getDimensionGeometry(wide).value).toBeCloseTo(90)
    expect(wide.offset).toBeGreaterThan(50)
  })

  it('start at the other end when the base was picked there', () => {
    const next = chainDimension(base, { x: 160, y: 20 }, 'baseline', { id: id('b'), origin: 'to' })!
    expect(placed(next)).toEqual([[100, 0], [160, 20], [100, -40.8], [160, -40.8]])
    const back = chainDimension(base, { x: -60, y: 0 }, 'continue', { id: id('c'), origin: 'from' })!
    expect(placed(back)).toEqual([[0, 0], [-60, 0], [0, -30], [-60, -30]])
    // An aligned one measured back along the base still stacks on the same side.
    const aligned = createDimensionElement({ id: id('s'), from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20, style: { fontSize: 10 } })
    const reversed = chainDimension(aligned, { x: 40, y: 0 }, 'baseline', { id: id('d'), origin: 'to' })!
    expect(placed(reversed)[2][1]).toBeCloseTo(-30.8)
  })

  it('refuse a point that measures nothing, and radii', () => {
    expect(chainDimension(base, { x: 100, y: 0 }, 'continue', { id: id('b') })).toBeNull()
    const radius = createDimensionElement({ id: id('r'), kind: 'radius', from: { x: 0, y: 0 }, to: { x: 5, y: 0 }, order: 9 })
    expect(canChain(radius)).toBe(false)
    const other = { ...base, id: id('z'), order: 5 }
    expect(findChainBase([base, other, radius])!.id).toBe('z')
    expect(findChainBase([base, other, radius], [id('a')])!.id).toBe('a')
    expect(findChainBase([radius])).toBeNull()
  })
})
