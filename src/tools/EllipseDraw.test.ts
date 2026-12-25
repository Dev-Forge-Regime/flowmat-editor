import { describe, expect, it } from 'vitest'
import { toElementId } from '../model/ElementId'
import type { EditorElement, PolylineElement } from '../model/EditorElement'
import { toCanvasPoint } from '../geometry/Placement'
import { getPolylineSegments } from '../geometry/Arc'
import { drawAt, drawBase, drawPreview, drawTyped, getDrawStep, startDraw, type DrawState } from './DrawTool'

const options = { id: toElementId('e') }

/** Types each entry in turn and gives what was made. */
function typed(...inputs: string[]): { element: EditorElement | null; state: DrawState } {
  let state = startDraw('ellipse')
  let element: EditorElement | null = null
  for (const input of inputs) {
    const result = drawTyped(state, input, options)
    if (!result) throw new Error(`Not understood: ${input}`)
    state = result.state
    element = result.element ?? element
  }
  return { element, state }
}

/** Where the arc's polyline starts and ends, on the canvas. */
function ends(element: EditorElement) {
  const line = element as PolylineElement
  const place = toCanvasPoint(line)
  return [place(line.points[0]), place(line.points[line.points.length - 1])].map((point) => [round(point.x), round(point.y)])
}
const round = (value: number) => Math.round(value * 1000) / 1000 + 0

describe('ELLIPSE', () => {
  it('is drawn by the ends of an axis and the other half-axis, typed y going up', () => {
    const { element, state } = typed('0,0', '100,0', '20')
    expect(element).toMatchObject({ type: 'ellipse', x: 0, y: -20, width: 100, height: 40, rotation: 0 })
    expect(state.points).toEqual([])
  })

  it('is drawn about its centre, turned as its axis is, with a point for the other half-axis', () => {
    const { element } = typed('c', '100,100', '@0,50', '130,100')
    expect(element).toMatchObject({ type: 'ellipse', x: 50, y: -130, width: 100, height: 60, rotation: 90 })
  })

  it('takes c and a back when said again, and keeps the way for the next one', () => {
    expect(getDrawStep(typed('c').state)).toBe('ellipse-center')
    expect(getDrawStep(typed('c', 'c').state)).toBe('ellipse-first')
    expect(getDrawStep(typed('c', '0,0', '10,0', '5').state)).toBe('ellipse-center')
  })

  it('draws an arc counterclockwise between two angles from the first end of the axis', () => {
    // The first end is the left one, so 0° is to the left and 90° counterclockwise from it is down.
    const { element } = typed('a', '-50,0', '50,0', '20', '0', '90')
    expect(element).toMatchObject({ type: 'polyline', closed: false })
    expect(ends(element!)).toEqual([[-50, 0], [0, 20]])
    // Each vertex and the middle of each arc is on the ellipse.
    const line = element as PolylineElement
    const place = toCanvasPoint(line)
    for (const { start, end, arc } of getPolylineSegments(line.points, false)) {
      expect(arc).not.toBeNull()
      const middle = arc!.startAngle + arc!.sweep / 2
      const on = [start, end, { x: arc!.center.x + arc!.radius * Math.cos(middle), y: arc!.center.y + arc!.radius * Math.sin(middle) }]
      for (const local of on) {
        const { x, y } = place(local)
        expect((x / 50) ** 2 + (y / 20) ** 2).toBeCloseTo(1, 2)
      }
    }
  })

  it('takes points for the arc’s ends by their direction from the centre, and a whole turn is the ellipse', () => {
    const { element } = typed('a', 'c', '0,0', '50,0', '20', '0,500', '-500,0')
    expect(ends(element!)).toEqual([[0, -20], [-50, 0]])
    expect(typed('a', 'c', '0,0', '50,0', '20', '30', '30').element).toMatchObject({ type: 'ellipse', width: 100 })
  })

  it('measures relative input and ORTHO from the centre once the axis is known, and refuses nothing lengths', () => {
    const { state } = typed('0,0', '100,0')
    expect(drawBase(state)).toEqual({ x: 50, y: 0 })
    expect(drawTyped(state, '0', options)).toBeNull()
    expect(drawAt(state, { x: 50, y: 0 }, options).element).toBeNull()
    expect(drawTyped(state, '@0,15', options)!.element).toMatchObject({ height: 30 })
  })

  it('shows what the next point would make', () => {
    expect(drawPreview(typed('c', '0,0').state, { x: 30, y: 0 }, options)).toMatchObject({ type: 'polyline', width: 60 })
    expect(drawPreview(typed('0,0', '100,0').state, { x: 50, y: 25 }, options)).toMatchObject({ type: 'ellipse', height: 50 })
    expect(drawPreview(typed('a', '0,0', '100,0', '20').state, { x: 50, y: 25 }, options)).toMatchObject({ type: 'ellipse' })
    expect(drawPreview(typed('a', '0,0', '100,0', '20', '0').state, { x: 50, y: 25 }, options)).toMatchObject({ type: 'polyline' })
  })
})
