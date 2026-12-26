import { describe, expect, it } from 'vitest'
import { fromDxf } from '../dxf/DxfImport'
import { toDxf } from '../dxf/DxfExport'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { getGrips } from '../edit/Grips'
import { rotateElementsAbout } from '../edit/Transforms'
import { getDimensionGeometry } from '../geometry/Dimension'
import { toCanvasPoint } from '../geometry/Placement'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import type { DimensionElement, EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { dimensionAt, dimensionWord, getDimensionStep, startDimension, type DimensionToolState } from './DimensionTool'

const options = { id: toElementId('d'), tolerance: 1 }
const circle = createEllipseElement({ id: toElementId('c'), x: 75, y: 75, width: 50, height: 50 })
const said = (element: EditorElement) => getDimensionGeometry(element as DimensionElement).text
const canvas = (element: DimensionElement, key: 'from' | 'to' | 'vertex') => toCanvasPoint(element)(element[key]!)

/** Clicks in turn, typed words among them; gives what was made. */
function run(state: DimensionToolState, elements: EditorElement[], ...inputs: ([number, number] | string)[]) {
  let made: DimensionElement | null = null
  for (const input of inputs) {
    if (typeof input === 'string') state = dimensionWord(state, input)!
    else {
      const result = dimensionAt(state, elements, { x: input[0], y: input[1] }, { ...options, order: elements.length + 1 })
      state = result.state
      if (result.dimension) {
        made = result.dimension
        elements.push(made)
      }
    }
  }
  return { made: made!, state }
}

describe('DIMDIAMETER', () => {
  it('is made by clicking a circle, and says twice its radius', () => {
    const { made } = run(startDimension('diameter'), [circle], [125, 100])
    expect(made).toMatchObject({ kind: 'diameter', anchors: { from: { elementId: 'c', grip: 'move-0' } } })
    expect(said(made)).toBe('⌀50')
    expect(getGrips(made).map((grip) => grip.kind)).toEqual(['move', 'vertex'])
  })
})

describe('DIMORDINATE', () => {
  it('writes how far across where the line is pulled up or down, how far up where pulled sideways', () => {
    const across = run(startDimension('ordinate'), [], [30, -40], [32, -90]).made
    const up = run(startDimension('ordinate'), [], [30, -40], [80, -42]).made
    expect([across.axis, said(across), up.axis, said(up)]).toEqual(['horizontal', '30', 'vertical', '40'])
  })

  it('takes x and y for which to write, and d for the datum, which the next ones keep', () => {
    const elements: EditorElement[] = []
    expect(said(run(startDimension('ordinate'), elements, 'x', [30, -40], [80, -42]).made)).toBe('30')
    const from = run(startDimension('ordinate'), elements, 'd', [10, -10], [30, -40], [32, -90]).made
    expect(said(from)).toBe('20')
    expect(canvas(from, 'vertex')).toEqual({ x: 10, y: -10 })
    // Another run of the tool goes on from the last one's datum.
    expect(said(run(startDimension('ordinate'), elements, [50, -40], [52, -90]).made)).toBe('40')
    expect(getDimensionStep(run(startDimension('ordinate'), [], 'd', 'd').state)).toBe('first-point')
  })
})

describe('diameter and ordinate dimensions in DXF', () => {
  const diameter = createDimensionElement({ id: toElementId('a'), kind: 'diameter', from: { x: 100, y: 100 }, to: { x: 125, y: 100 } })
  const ordinate = createDimensionElement({
    id: toElementId('b'), kind: 'ordinate', axis: 'horizontal', vertex: { x: 10, y: -10 }, from: { x: 30, y: -40 }, to: { x: 32, y: -90 },
  })
  const up = createDimensionElement({ ...{ id: toElementId('u'), kind: 'ordinate' as const }, axis: 'vertical', vertex: { x: 0, y: 0 }, from: { x: 30, y: -40 }, to: { x: 80, y: -42 } })
  const read = (elements: EditorElement[]) => fromDxf(toDxf({ ...createEmptyEditorDocument(), elements }).dxf)

  it('go out and come back as they were', () => {
    const { document, approximated, skipped } = read([diameter, ordinate, up])
    expect([approximated, skipped]).toEqual([{}, {}])
    const [a, b, c] = document.elements as DimensionElement[]
    expect([a.kind, b.kind, b.axis, c.axis]).toEqual(['diameter', 'ordinate', 'horizontal', 'vertical'])
    expect([said(a), said(b), said(c)]).toEqual(['⌀50', '20', '40'])
    expect([a.text, b.text, c.text]).toEqual([undefined, undefined, undefined])
    expect([canvas(b, 'vertex'), canvas(b, 'from'), canvas(b, 'to')]).toEqual([{ x: 10, y: -10 }, { x: 30, y: -40 }, { x: 32, y: -90 }])
  })

  it('writes out the number of a turned ordinate, which DXF would measure otherwise', () => {
    const turned = rotateElementsAbout([ordinate], { x: 0, y: 0 }, 30)[0]
    const [back] = read([turned]).document.elements as DimensionElement[]
    expect(said(back)).toBe('20')
  })
})
