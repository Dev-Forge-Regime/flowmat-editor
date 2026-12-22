import { describe, expect, it } from 'vitest'
import { createRectangleElement } from '../elements/RectangleElement'
import { toElementId } from '../model/ElementId'
import { resolveDrawingPoint } from './DrawingPoint'
import { IDLE_LINE_TOOL, placeLinePoint } from './LineTool'

const rect = createRectangleElement({ id: toElementId('r'), x: 100, y: 100, width: 50, height: 50 })
const from = { x: 0, y: 0 }

describe('resolveDrawingPoint', () => {
  it('lets an object snap win over ortho and the grid', () => {
    const found = resolveDrawingPoint([rect], { x: 101, y: 99 }, { from, snapRadius: 5, ortho: true, gridSize: 8 })
    expect(found.point).toEqual({ x: 100, y: 100 })
    expect(found.snap?.kind).toBe('endpoint')
  })

  it('constrains with ortho, then polar, then the grid', () => {
    const pointer = { x: 61, y: 3 }
    expect(resolveDrawingPoint([], pointer, { from, snapRadius: 5, ortho: true, gridSize: 8 }).point).toEqual({ x: 64, y: 0 })
    const polar = resolveDrawingPoint([], pointer, { from, snapRadius: 5, polar: { increment: 45, tolerance: 5 } })
    expect(polar).toMatchObject({ point: { x: 61, y: 0 }, tracking: { angle: 0 } })
    expect(resolveDrawingPoint([], pointer, { snapRadius: 5, ortho: true, gridSize: 8 }).point).toEqual({ x: 64, y: 0 })
    expect(resolveDrawingPoint([rect], { x: 101, y: 99 }, { snapRadius: 0 }).point).toEqual({ x: 101, y: 99 })
  })
})

describe('placeLinePoint', () => {
  it('starts, chains segments and ignores a repeated point', () => {
    const first = placeLinePoint(IDLE_LINE_TOOL, from)
    expect(first.segment).toBeNull()
    const second = placeLinePoint(first.state, { x: 10, y: 0 })
    expect(second.segment).toEqual({ start: from, end: { x: 10, y: 0 } })
    const repeated = placeLinePoint(second.state, { x: 10, y: 0 })
    expect(repeated).toEqual({ state: second.state, segment: null })
    expect(placeLinePoint(second.state, { x: 10, y: 5 }).segment?.start).toEqual({ x: 10, y: 0 })
  })
})
