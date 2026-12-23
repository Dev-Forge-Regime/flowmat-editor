import { describe, expect, it } from 'vitest'
import { toElementId } from '../model/ElementId'
import { dimensionAt, startDimension } from './DimensionTool'
import { resolveDrawingPoint } from './DrawingPoint'
import { toReferenceElements } from './ReferenceBox'

const boxes = toReferenceElements([
  { id: 'a', x: 0, y: 0, width: 100, height: 60 },
  { id: 'b', x: 200, y: 0, width: 100, height: 60, rotation: 90 },
])

describe('reference boxes', () => {
  it('are snapped to like drawn rectangles', () => {
    const at = (x: number, y: number) => resolveDrawingPoint(boxes, { x, y }, { snapRadius: 8 }).snap
    expect(at(99, 2)).toMatchObject({ kind: 'endpoint', point: { x: 100, y: 0 } })
    expect(at(51, 1)).toMatchObject({ kind: 'midpoint', point: { x: 50, y: 0 } })
    expect(at(49, 31)).toMatchObject({ kind: 'center', point: { x: 50, y: 30 } })
    // Turned about its centre (250, 30), the second box stands from x 220 to 280.
    const turned = at(279, -19)!
    expect([Math.round(turned.point.x), Math.round(turned.point.y)]).toEqual([280, -20])
  })

  it('give their sides to an angle dimension', () => {
    const options = { id: toElementId('dim-1'), tolerance: 4 }
    let state = dimensionAt(startDimension('angular'), boxes, { x: 30, y: 0 }, options).state
    state = dimensionAt(state, boxes, { x: 0, y: 30 }, options).state
    expect(dimensionAt(state, boxes, { x: 20, y: 20 }, options).dimension).toMatchObject({ kind: 'angular', vertex: { x: 0, y: 0 } })
  })
})
