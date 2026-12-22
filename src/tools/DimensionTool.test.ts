import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { getDimensionGeometry } from '../geometry/Dimension'
import type { Vec2 } from '../geometry/Vec2'
import type { DimensionElement, EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { dimensionAt, dimensionPreview, getDimensionStep, startDimension } from './DimensionTool'

const id = toElementId('d')
const at = (x: number, y: number) => ({ x, y })

function run(kind: DimensionElement['kind'], elements: EditorElement[], clicks: Vec2[]) {
  let state = startDimension(kind)
  let dimension: DimensionElement | null = null
  for (const point of clicks) ({ state, dimension } = dimensionAt(state, elements, point, { id, tolerance: 4 }))
  return { state, dimension }
}

/** The canvas y of the dimension line's ends. */
const lineY = (element: DimensionElement) => getDimensionGeometry(element).line!.map((point) => element.y + point.y)

describe('dimension tool', () => {
  it('places an aligned dimension on the side the position is', () => {
    const above = run('aligned', [], [at(0, 0), at(100, 0), at(50, -30)])
    expect(lineY(above.dimension!)).toEqual([-30, -30])
    expect(lineY(run('aligned', [], [at(0, 0), at(100, 0), at(50, 30)]).dimension!)).toEqual([30, 30])
    expect(getDimensionStep(above.state)).toBe('first-point')
  })

  it('chooses the axis of a linear dimension from where it is pulled', () => {
    const points = [at(0, 0), at(100, 60)]
    const across = run('linear', [], [...points, at(50, -20)]).dimension!
    expect([across.axis, getDimensionGeometry(across).value]).toEqual(['horizontal', 100])
    const down = run('linear', [], [...points, at(140, 30)]).dimension!
    expect([down.axis, getDimensionGeometry(down).value]).toEqual(['vertical', 60])
    expect(down.offset).toBe(140)
  })

  it('measures the radius of the circle clicked', () => {
    const circle = createEllipseElement({ id: toElementId('c'), x: 0, y: 0, width: 100, height: 100 })
    const { dimension } = run('radius', [circle], [at(101, 50)])
    expect(getDimensionGeometry(dimension!)).toMatchObject({ value: 50, text: 'R50' })
    expect(run('radius', [circle], [at(50, 50)]).dimension).toBeNull()
  })

  it('measures the angle between two clicked lines on the sides clicked', () => {
    const lines = [
      createLineElement({ id: toElementId('a'), start: at(-100, 0), end: at(100, 0) }),
      createLineElement({ id: toElementId('b'), start: at(-100, -100), end: at(100, 100) }),
    ]
    const small = run('angular', lines, [at(60, 1), at(50, 50), at(40, 10)]).dimension!
    expect(getDimensionGeometry(small).value).toBeCloseTo(45, 9)
    const large = run('angular', lines, [at(-60, 1), at(50, 50), at(0, 40)]).dimension!
    expect(getDimensionGeometry(large).value).toBeCloseTo(135, 9)
  })

  it('ignores clicks that find nothing, repeated points and parallel lines', () => {
    expect(getDimensionStep(run('aligned', [], [at(1, 1), at(1, 1)]).state)).toBe('second-point')
    const parallel = [0, 20].map((y) => createLineElement({ id: toElementId(`l${y}`), start: at(0, y), end: at(100, y) }))
    expect(getDimensionStep(run('angular', parallel, [at(50, 0), at(50, 20)]).state)).toBe('second-line')
    expect(getDimensionStep(run('angular', parallel, [at(50, 10)]).state)).toBe('first-line')
    expect(dimensionPreview(startDimension('aligned'), at(0, 0), { id })).toBeNull()
  })
})
