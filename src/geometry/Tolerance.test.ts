import { describe, expect, it } from 'vitest'
import { fromDxf } from '../dxf/DxfImport'
import { toDxf } from '../dxf/DxfExport'
import { createDimensionElement } from '../elements/DimensionElement'
import { saveDimensionStyle, applyDimensionStyle } from '../model/DimensionStyles'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { DimensionElement, DimensionStyle, Tolerance } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { toSvgFragment } from '../renderer/svg/SvgExport'
import { getDimensionGeometry } from './Dimension'

const length = (tolerance: Tolerance, style: Partial<DimensionStyle> = {}, id = 'd') =>
  createDimensionElement({ id: toElementId(id), from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20, style: { ...style, tolerance } })
const said = (element: DimensionElement) => getDimensionGeometry(element).text

describe('a dimension with a tolerance', () => {
  it('writes one line where both differences are the same', () => {
    expect(said(length({ upper: 0.1, lower: 0.1 }))).toBe('100±0.1')
    expect(getDimensionGeometry(length({ upper: 0.1, lower: 0.1 })).runs).toHaveLength(1)
  })

  it('stacks two smaller lines after the value where they differ', () => {
    const geometry = getDimensionGeometry(length({ upper: 0.2, lower: 0 }, { fontSize: 10 }))
    expect(geometry.text).toBe('100 +0.2 0')
    const [value, upper, lower] = geometry.runs
    expect([value.size, upper.size, lower.size]).toEqual([10, 7, 7])
    expect(upper.at.x).toBeGreaterThan(value.at.x)
    expect([upper.at.x, lower.at.y]).toEqual([lower.at.x, value.at.y])
    expect(upper.at.y).toBeLessThan(lower.at.y)
  })

  it('writes the two limits instead, inside prefix and suffix, of the multiplied value', () => {
    expect(said(length({ upper: 0.5, lower: 0.25, limits: true }, { factor: 10, suffix: ' mm' }))).toBe('1000.5 mm 999.75 mm')
  })

  it('takes its own decimals, and leaves typed words and angles as they are', () => {
    expect(said(length({ upper: 0.125, lower: 0.125, precision: 1 }))).toBe('100±0.1')
    expect(said({ ...length({ upper: 1, lower: 1 }), text: 'as built' })).toBe('as built')
    const angle = createDimensionElement({ id: toElementId('a'), kind: 'angular', vertex: { x: 0, y: 0 }, from: { x: 10, y: 0 }, to: { x: 0, y: 10 }, offset: 20, style: { tolerance: { upper: 1, lower: 1 } } })
    expect(said(angle)).toBe('90°')
  })

  it('draws every piece in SVG', () => {
    const { content } = toSvgFragment([length({ upper: 0.2, lower: 0.1 })])
    for (const piece of ['>100<', '>+0.2<', '>-0.1<']) expect(content).toContain(piece)
  })

  it('goes to DXF in its style and on itself, and comes back', () => {
    const drawing: EditorDocument = { ...createEmptyEditorDocument(), units: 'mm', elements: [] }
    const plain = createDimensionElement({ id: toElementId('s'), from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20 })
    const styled = saveDimensionStyle({ ...drawing, elements: [plain] }, { id: 'st', name: 'Fit', textHeight: 2.5, tolerance: { upper: 0.2, lower: 0.1 } }).document
    const [fit] = applyDimensionStyle(styled, [plain.id], 'st').elements as DimensionElement[]
    const own = { ...fit, id: toElementId('o'), style: { ...fit.style, tolerance: { upper: 0.5, lower: 0.5, limits: true, precision: 1 } } }
    const file = toDxf({ ...styled, elements: [fit, own] })
    expect(file.notes).toEqual([])
    const read = fromDxf(file.dxf)
    expect(read.approximated).toEqual({})
    expect(read.document.dimensionStyles).toMatchObject([{ name: 'Fit', tolerance: { upper: 0.2, lower: 0.1 } }])
    const [a, b] = read.document.elements as DimensionElement[]
    expect([a.text, b.text]).toEqual([undefined, undefined])
    expect([said(a), said(b)]).toEqual([said(fit), said(own)])
  })

  it('says where a file’s difference is below 0, which is not kept', () => {
    const { dxf } = toDxf({ ...createEmptyEditorDocument(), elements: [length({ upper: 0.2, lower: 0.1 })] })
    // DIMTM in the dimension's own settings, made negative.
    const changed = dxf.replace(/(\r\n *1070\r\n48\r\n *1040\r\n)0\.1/, '$1-0.1')
    expect(changed).not.toBe(dxf)
    const read = fromDxf(changed)
    expect(read.approximated['DIMENSION (tolerance below 0)']).toBe(1)
    expect((read.document.elements[0] as DimensionElement).style.tolerance).toBeUndefined()
  })

  it('is written by R12 as its pieces', () => {
    const { dxf } = toDxf({ ...createEmptyEditorDocument(), elements: [length({ upper: 0.2, lower: 0.1 })] }, { version: 'R12' })
    for (const piece of ['100', '+0.2', '-0.1']) expect(dxf).toContain(`\n${piece}\r`)
  })
})

describe('a tolerance’s decimals', () => {
  it('are as many as show both differences, however few the value has', () => {
    expect(said({ ...length({ upper: 0.2, lower: 0.1 }), precision: 0 })).toBe('100 +0.2 -0.1')
    expect(said({ ...length({ upper: 0.2, lower: 0.2 }), precision: 0 })).toBe('100±0.2')
    expect(said({ ...length({ upper: 0.2, lower: 0.1, limits: true }), precision: 0 })).toBe('100.2 99.9')
  })

  it('never make two differences look the same', () => {
    expect(said({ ...length({ upper: 0.12, lower: 0.08 }), precision: 1 })).toBe('100 +0.12 -0.08')
    expect(said(length({ upper: 0.12, lower: 0.08, precision: 1 }))).toBe('100 +0.1 -0.1')
  })

  it('are written to DXF as they are shown', () => {
    const { dxf } = toDxf({ ...createEmptyEditorDocument(), elements: [{ ...length({ upper: 0.2, lower: 0.1 }), precision: 0 }] })
    const [element] = fromDxf(dxf).document.elements as DimensionElement[]
    expect(said(element)).toBe('100 +0.2 -0.1')
  })
})

describe('a tolerance with a suffix', () => {
  it('has it on the differences too, and not the prefix', () => {
    expect(said(length({ upper: 0.1, lower: 0.1 }, { prefix: 'L ', suffix: ' mm' }))).toBe('L 100 mm±0.1 mm')
    expect(said(length({ upper: 0.2, lower: 0 }, { suffix: ' mm' }))).toBe('100 mm +0.2 mm 0 mm')
  })
})

describe('a tolerance among a file’s own words', () => {
  const read = (tolerance: { upper: number; lower: number }) => {
    const { dxf } = toDxf({ ...createEmptyEditorDocument(), elements: [length(tolerance)] })
    // The words are the DIMENSION's own group 1, put before its style's name.
    const worded = dxf.replace(/(AcDbDimension\r\n(?:.*\r\n.*\r\n)*?)( *3\r\n)/, '$1  1\r\n<> TYP\r\n$2')
    expect(worded).not.toBe(dxf)
    return fromDxf(worded)
  }

  it('is written out where the value stands', () => {
    const same = read({ upper: 0.1, lower: 0.1 })
    expect((same.document.elements[0] as DimensionElement).text).toBe('100±0.1 TYP')
    expect(same.approximated['DIMENSION (tolerance on one line)']).toBeUndefined()
    const differing = read({ upper: 0.2, lower: 0.1 })
    expect((differing.document.elements[0] as DimensionElement).text).toBe('100 +0.2 -0.1 TYP')
    expect(differing.approximated['DIMENSION (tolerance on one line)']).toBe(1)
  })
})
