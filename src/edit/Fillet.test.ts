import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { arcFromBulge, pointOnArc } from '../geometry/Arc'
import type { EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { chamferLines, filletCorners, filletLines } from './Fillet'
import { getElementPath } from './Path'

const id = toElementId
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0
const points = (element: EditorElement) => getElementPath(element)!.points.map((p) => [round(p.x), round(p.y)])
const line = (name: string, x1: number, y1: number, x2: number, y2: number) =>
  createLineElement({ id: id(name), start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })

/** Along the top and down the right side, meeting at (100, 0) once extended. */
const top = { line: line('top', 0, 0, 80, 0), pick: { x: 20, y: 0 } }
const right = { line: line('right', 100, 30, 100, 100), pick: { x: 100, y: 60 } }

/** The middle of the corner piece's arc. */
function middle(corner: EditorElement) {
  const [a, b] = getElementPath(corner)!.points
  const at = pointOnArc(arcFromBulge(a, b, a.bulge)!, 0.5)
  return [round(at.x), round(at.y)]
}

describe('filletLines', () => {
  it('brings two lines to an arc that touches both', () => {
    const joined = filletLines(top, right, 20, id('f'))!
    expect(points(joined.first)).toEqual([[0, 0], [80, 0]])
    expect(points(joined.second)).toEqual([[100, 20], [100, 100]])
    expect(points(joined.corner!)).toEqual([[80, 0], [100, 20]])
    const off = 20 * Math.SQRT1_2
    expect(middle(joined.corner!)).toEqual([round(80 + off), round(20 - off)])
    expect(joined.corner).toMatchObject({ type: 'polyline', style: { fill: 'none' } })
  })

  it('bends the same way with the lines given in the other order', () => {
    const joined = filletLines(right, top, 20, id('f'))!
    const off = 20 * Math.SQRT1_2
    expect(middle(joined.corner!)).toEqual([round(80 + off), round(20 - off)])
  })

  it('makes a sharp corner at radius 0 and keeps the picked side of a crossing', () => {
    const joined = filletLines(top, right, 0, id('f'))!
    expect(joined.corner).toBeNull()
    expect(points(joined.first)).toEqual([[0, 0], [100, 0]])
    const across = { line: line('a', 0, 50, 100, 50), pick: { x: 90, y: 50 } }
    const down = { line: line('d', 50, 0, 50, 100), pick: { x: 50, y: 90 } }
    const cross = filletLines(across, down, 0, id('f'))!
    expect([points(cross.first), points(cross.second)]).toEqual([[[50, 50], [100, 50]], [[50, 50], [50, 100]]])
  })

  it('gives nothing for parallel lines, short lines and bad radii', () => {
    expect(filletLines(top, { line: line('p', 0, 9, 80, 9), pick: { x: 1, y: 9 } }, 5, id('f'))).toBeNull()
    expect(filletLines(top, right, 500, id('f'))).toBeNull()
    expect(filletLines(top, right, -1, id('f'))).toBeNull()
    expect(filletLines(top, top, 1, id('f'))).toBeNull()
  })
})

describe('chamferLines', () => {
  it('cuts straight across at the two distances', () => {
    const joined = chamferLines(top, right, 30, 10, id('c'))!
    expect(points(joined.corner!)).toEqual([[70, 0], [100, 10]])
    expect(getElementPath(joined.corner!)!.points[0].bulge).toBeUndefined()
  })
})

describe('filletCorners', () => {
  const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]

  it('rounds every corner of a polygon, inwards of it', () => {
    const result = filletCorners(createPolygonElement({ id: id('p'), points: square }), 10)!
    expect(points(result)).toEqual([[0, 10], [10, 0], [90, 0], [100, 10], [100, 90], [90, 100], [10, 100], [0, 90]])
    expect([result.x, result.y, result.width, result.height].map(round)).toEqual([0, 0, 100, 100])
  })

  it('leaves the ends of an open polyline and corners without room', () => {
    const bent = createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] })
    expect(points(filletCorners(bent, 10)!)).toEqual([[0, 0], [90, 0], [100, 10], [100, 100]])
    expect(filletCorners(bent, 200)).toBeNull()
  })

  it('never uses more of a side than it has', () => {
    for (const radius of [50, 60]) {
      const result = filletCorners(createPolygonElement({ id: id('p'), points: square }), radius)!
      for (const [x, y] of points(result)) {
        expect(x >= 0 && x <= 100 && y >= 0 && y <= 100).toBe(true)
      }
      expect(result.width).toBeLessThanOrEqual(100 + 1e-6)
    }
  })

  it('sets the corner radius of a rectangle', () => {
    const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 40, height: 20 })
    expect(filletCorners(rect, 5)).toMatchObject({ type: 'rectangle', cornerRadius: 5 })
    expect(filletCorners(rect, 15)).toBeNull()
  })
})
