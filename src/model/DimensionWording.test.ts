import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLeaderElement } from '../elements/LeaderElement'
import { fromDxf } from '../dxf/DxfImport'
import { toDxf } from '../dxf/DxfExport'
import { getDimensionGeometry } from '../geometry/Dimension'
import { matchProperties } from '../edit/Match'
import { applyDimensionStyle, removeDimensionStyle, saveDimensionStyle } from './DimensionStyles'
import { createEmptyEditorDocument, requiredSchemaVersion, type EditorDocument } from './EditorDocument'
import type { DimensionElement, LeaderElement } from './EditorElement'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import { toElementId } from './ElementId'

const id = toElementId('d')
const length = createDimensionElement({ id, kind: 'aligned', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20 })
const radius = createDimensionElement({ id: toElementId('r'), kind: 'radius', from: { x: 0, y: 0 }, to: { x: 25, y: 0 } })
const angle = createDimensionElement({ id: toElementId('a'), kind: 'angular', vertex: { x: 0, y: 0 }, from: { x: 10, y: 0 }, to: { x: 0, y: 10 }, offset: 20 })
const leader = createLeaderElement({ id: toElementId('l'), points: [{ x: 0, y: 0 }, { x: 20, y: 20 }], text: 'NOTE' })
const style = { id: 's', name: 'Site', textHeight: 2.5, factor: 10, prefix: 'L=', suffix: ' mm' }

function styled(): EditorDocument {
  const drawing = { ...createEmptyEditorDocument(), units: 'mm' as const, elements: [length, radius, angle, leader] }
  const { document } = saveDimensionStyle(drawing, style)
  return applyDimensionStyle(document, drawing.elements.map((element) => element.id), 's')
}
const said = (document: EditorDocument) =>
  document.elements.map((element) => (element.type === 'dimension' ? getDimensionGeometry(element).text : (element as LeaderElement).text))

describe('a dimension style that multiplies and adds to the measured value', () => {
  it('writes lengths so, and leaves angles and leaders’ notes', () => {
    expect(said(styled())).toEqual(['L=1000 mm', 'L=250 mm', '90°', 'NOTE'])
    expect((styled().elements[3] as LeaderElement).style).not.toHaveProperty('factor')
  })

  it('keeps the usual R before a radius without a prefix, and typed words as they are', () => {
    const { document } = saveDimensionStyle(styled(), { ...style, prefix: undefined })
    expect(said(document).slice(0, 2)).toEqual(['1000 mm', 'R250 mm'])
    const typed = { ...document.elements[0], text: 'as built' } as DimensionElement
    expect(getDimensionGeometry(typed).text).toBe('as built')
  })

  it('needs document version 6 while a dimension says it, its style there or not', () => {
    expect(requiredSchemaVersion(styled())).toBe(6)
    const without = removeDimensionStyle(styled(), 's')
    expect(said(without)[0]).toBe('L=1000 mm')
    expect(requiredSchemaVersion(without)).toBe(6)
    const read = deserializeEditorDocument(serializeEditorDocument(without))
    expect(said(read)[0]).toBe('L=1000 mm')
  })

  it('refuses a factor of nothing', () => {
    const file = serializeEditorDocument(styled()).replace('"factor":10', '"factor":0')
    expect(() => deserializeEditorDocument(file)).toThrow('factor')
  })

  it('goes along with MATCHPROP and is taken off with it', () => {
    const [from] = styled().elements
    const made = matchProperties(from, { ...length, id: toElementId('other') }) as DimensionElement
    expect(getDimensionGeometry(made).text).toBe('L=1000 mm')
    const back = matchProperties(length, made) as DimensionElement
    expect(getDimensionGeometry(back).text).toBe('100')
  })

  it('goes to DXF as DIMLFAC and DIMPOST and comes back, a dimension’s own values over its style’s', () => {
    const drawing = styled()
    const own = { ...drawing.elements[1], style: { ...(drawing.elements[1] as DimensionElement).style, factor: undefined, prefix: undefined, suffix: undefined } }
    const { dxf } = toDxf({ ...drawing, elements: [drawing.elements[0], own as DimensionElement] })
    const read = fromDxf(dxf)
    expect(read.approximated).toEqual({})
    expect(read.document.dimensionStyles).toMatchObject([{ name: 'Site', factor: 10, prefix: 'L=', suffix: ' mm' }])
    expect(said(read.document)).toEqual(['L=1000 mm', 'R25'])
    expect((read.document.elements[0] as DimensionElement).text).toBeUndefined()
  })

  it.each([
    ['{A} ', ' {min}'],
    ['\\A1;', '\\P'],
    ['<>', 'x<>'],
    ['a<', '>b'],
    ['\\X ', ' 2^J^ '],
    ['  지름 ', ' mm  '],
  ])('keeps %j and %j as letters through DXF, in the style and on a dimension of its own', (prefix, suffix) => {
    const { document } = saveDimensionStyle(styled(), { ...style, prefix, suffix })
    const [first] = document.elements as DimensionElement[]
    const own = { ...first, id: toElementId('own'), style: { ...first.style, suffix: `${suffix}!` } }
    const read = fromDxf(toDxf({ ...document, elements: [first, own] }).dxf)
    expect(read.approximated).toEqual({})
    expect(read.document.dimensionStyles).toMatchObject([{ prefix, suffix }])
    expect(said(read.document)).toEqual(said({ ...document, elements: [first, own] }))
  })
})
