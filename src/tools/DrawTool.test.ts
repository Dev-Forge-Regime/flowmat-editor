import { describe, expect, it } from 'vitest'
import { getElementPath } from '../edit/Path'
import { arcFromBulge, pointOnArc } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { drawAt, drawFinish, drawPreview, drawTyped, getDrawStep, startDraw, type DrawShape, type DrawState } from './DrawTool'

const id = toElementId('e')
const at = (x: number, y: number) => ({ x, y })

/** Runs clicks (points) and typed input (strings); returns the last element made. */
function run(shape: DrawShape, inputs: (Vec2 | string)[], options: { sides?: number; fontSize?: number } = {}) {
  let state: DrawState = startDraw(shape)
  let element: EditorElement | null = null
  for (const input of inputs) {
    const result = typeof input === 'string' ? drawTyped(state, input, { id, ...options }) : drawAt(state, input, { id, ...options })
    expect(result).not.toBeNull()
    state = result!.state
    element = result!.element ?? element
  }
  return { state, element }
}

const points = (element: EditorElement) =>
  getElementPath(element)!.points.map((p) => [Math.round(p.x * 1e6) / 1e6 + 0, Math.round(p.y * 1e6) / 1e6 + 0])

describe('draw tool', () => {
  it('draws a polyline until it is finished or closed', () => {
    const open = run('polyline', [at(0, 0), at(10, 0), '@0,-10'])
    expect(open.element).toBeNull()
    const finished = drawFinish(open.state, { id }).element!
    expect(points(finished)).toEqual([[0, 0], [10, 0], [10, 10]])
    const closed = run('polyline', [at(0, 0), at(10, 0), at(10, 10), 'c']).element!
    expect(closed).toMatchObject({ type: 'polyline', closed: true, style: { fill: 'none' } })
    expect(drawFinish(run('polyline', [at(0, 0)]).state, { id }).element).toBeNull()
    expect(drawTyped(run('polyline', [at(0, 0), at(1, 0)]).state, 'c', { id })).toBeNull()
  })

  it('leaves along the last segment in arc mode', () => {
    // East, then an arc to a point below: a half circle turning clockwise on screen, through the far right.
    const { state } = run('polyline', [at(0, 0), at(10, 0), 'a', at(10, 10), 'l', at(0, 10)])
    const [, joint, next] = state.points
    expect(joint.bulge).toBeCloseTo(-1, 9)
    const middle = pointOnArc(arcFromBulge(joint, next, joint.bulge)!, 0.5)
    expect([middle.x, middle.y].map(Math.round)).toEqual([15, 5])
    // The next arc carries the direction the last one ended in.
    const chained = run('polyline', [at(0, 0), at(10, 0), 'a', at(10, 10), at(10, 20)]).state.points
    expect(chained[2].bulge).toBeCloseTo(1, 9)
  })

  it('draws an arc through three points', () => {
    const element = run('arc', [at(0, 0), at(5, -5), at(10, 0)]).element!
    expect(points(element)).toEqual([[0, 0], [10, 0]])
    // Above the chord on screen: a negative bulge.
    expect(getElementPath(element)!.points[0].bulge).toBeCloseTo(-1, 9)
  })

  it('draws circles and regular polygons from the centre, by click or radius', () => {
    expect(run('circle', [at(10, 10), at(13, 14)]).element).toMatchObject({ type: 'ellipse', x: 5, y: 5, width: 10, height: 10 })
    expect(run('circle', [at(0, 0), '20']).element).toMatchObject({ width: 40 })
    expect(points(run('polygon', [at(0, 0), at(10, 0)], { sides: 4 }).element!)).toEqual([[10, 0], [0, 10], [-10, 0], [0, -10]])
    expect(drawTyped(run('circle', [at(0, 0)]).state, '-5', { id })).toBeNull()
  })

  it('draws a rectangle between two corners, typed size included', () => {
    expect(run('rectangle', [at(10, 10), at(0, 0)]).element).toMatchObject({ x: 0, y: 0, width: 10, height: 10 })
    expect(run('rectangle', [at(0, 0), '@30,20']).element).toMatchObject({ x: 0, y: -20, width: 30, height: 20 })
    expect(run('rectangle', [at(0, 0), at(0, 9)]).element).toBeNull()
  })

  it('places text on its baseline and takes the words as they are', () => {
    const { element, state } = run('text', [at(5, 50), '@ 3,4'], { fontSize: 20 })
    expect(element).toMatchObject({ type: 'text', x: 5, y: 30, text: '@ 3,4', style: { fontSize: 20 } })
    expect(getDrawStep(state)).toBe('text-position')
    expect(drawTyped(run('text', [at(0, 0)]).state, '  ', { id })).toBeNull()
  })

  it('previews the next point and ignores one on top of the last', () => {
    expect(drawPreview(startDraw('circle'), at(1, 1), { id })).toBeNull()
    expect(drawPreview(run('circle', [at(0, 0)]).state, at(3, 0), { id })).toMatchObject({ width: 6 })
    expect(drawPreview(run('polyline', [at(0, 0)]).state, at(3, 0), { id })).toMatchObject({ type: 'polyline' })
    expect(run('polyline', [at(0, 0), at(0, 0)]).state.points).toHaveLength(1)
  })
})
