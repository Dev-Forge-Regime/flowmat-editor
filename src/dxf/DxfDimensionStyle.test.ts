import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLeaderElement } from '../elements/LeaderElement'
import { applyDimensionStyle, saveDimensionStyle, type DimensionStyleDefinition } from '../model/DimensionStyles'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { DimensionElement, LeaderElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { toDxf } from './DxfExport'
import { fromDxf } from './DxfImport'

const id = toElementId
const ticks: DimensionStyleDefinition = {
  id: 'a', name: 'Site', textHeight: 3.5, arrow: 'tick', arrowSize: 3, extensionOffset: 1, extensionBeyond: 2, textGap: 1.2,
  baselineSpacing: 8, precision: 1, color: '#ff0000', textColor: '#0000ff',
}
const dots: DimensionStyleDefinition = { id: 'b', name: 'Dots', textHeight: 2.5, arrow: 'dot' }

function drawn(): EditorDocument {
  let document: EditorDocument = {
    ...createEmptyEditorDocument(),
    units: 'mm',
    drawingScale: 50,
    elements: [
      createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 1000, y: 0 }, offset: 200 }),
      createLeaderElement({ id: id('l'), points: [{ x: 0, y: 500 }, { x: 300, y: 800 }], text: 'note' }),
      createDimensionElement({ id: id('p'), from: { x: 0, y: 900 }, to: { x: 1000, y: 900 }, offset: 200 }),
    ],
  }
  for (const style of [ticks, dots]) document = saveDimensionStyle(document, style).document
  return applyDimensionStyle(applyDimensionStyle(document, [id('d')], 'a'), [id('l')], 'b')
}

describe('dimension styles in DXF', () => {
  const before = drawn()
  const written = toDxf(before)
  const read = fromDxf(written.dxf).document

  it('writes each as a DIMSTYLE the dimensions and leaders name', () => {
    const lines = written.dxf.split(/\r?\n/).map((line) => line.trim())
    const after = (code: string, value: string) => lines.some((line, index) => line === code && lines[index + 1] === value)
    expect([after('2', 'Site'), after('2', 'Dots'), after('3', 'Site'), after('3', 'Dots')]).toEqual([true, true, true, true])
    expect(written.notes).toEqual([])
    expect(after('2', '_DOT')).toBe(true)
  })

  it('reads them back, with the scale, and what they wrote on the elements', () => {
    expect(read.drawingScale).toBe(50)
    const [site, dotted] = ['Site', 'Dots'].map((name) => read.dimensionStyles!.find((style) => style.name === name)!)
    for (const [made, was] of [[site, ticks], [dotted, dots]] as const) {
      expect(Object.keys(made).sort()).toEqual(Object.keys(was).sort())
      for (const [key, value] of Object.entries(was)) {
        if (key === 'id') continue
        if (typeof value === 'number') expect(made[key as 'textHeight']).toBeCloseTo(value, 4)
        else expect(made[key as 'name']).toBe(value)
      }
    }
    const [dimension, leader, plain] = read.elements as [DimensionElement, LeaderElement, DimensionElement]
    const old = before.elements as [DimensionElement, LeaderElement, DimensionElement]
    expect([dimension.styleId, leader.styleId, plain.styleId]).toEqual([site.id, dotted.id, undefined])
    for (const key of ['fontSize', 'arrowSize', 'extensionOffset', 'extensionBeyond', 'textGap', 'baselineSpacing'] as const) {
      expect(dimension.style[key]).toBeCloseTo(old[0].style[key]!, 3)
    }
    expect([dimension.style.arrow, dimension.style.stroke, dimension.style.color, leader.style.arrow]).toEqual(['tick', '#ff0000', '#0000ff', 'dot'])
    expect(plain.style.arrowSize).toBeUndefined()
    // Still in step: changing the style again changes what is drawn in it.
    expect(saveDimensionStyle(read, { ...site, textHeight: 7 }).changed).toBe(1)
  })

  // Written by ezdxf 1.4.5, so the group codes are not only our own reading of them.
  it('reads a style another library wrote', () => {
    const file = readFileSync(new URL('./fixtures/dimstyle.dxf', import.meta.url), 'utf8')
    const { document: other } = fromDxf(file)
    expect(other.drawingScale).toBe(20)
    expect(other.dimensionStyles).toEqual([
      { id: 'dimstyle-1', name: 'ARCH', textHeight: 3, arrow: 'tick', arrowSize: 1.5, extensionOffset: 1, extensionBeyond: 2,
        textGap: 1, baselineSpacing: 7, precision: 0, color: '#ff0000', textColor: '#0000ff' },
    ])
    const dimension = other.elements.find((element) => element.type === 'dimension') as DimensionElement
    expect([dimension.styleId, dimension.style.arrow, dimension.style.arrowSize, dimension.style.stroke]).toEqual(['dimstyle-1', 'tick', 30, '#ff0000'])
  })
})

// Written by ezdxf 1.4.5 and cut down to what is read: the DIMSTYLE and BLOCK_RECORD tables and the entities.
describe('arrowheads and overrides of a file another library wrote', () => {
  const file = readFileSync(new URL('./fixtures/arrowheads.dxf', import.meta.url), 'utf8')
  const first = fromDxf(file)
  const heads = (document: EditorDocument) =>
    document.elements.map((element) => (element as DimensionElement).style.arrow ?? 'arrow')

  it('takes the named blocks as arrowheads, and says so where it cannot', () => {
    // ARCHTICK, OBLIQUE, DOT, DOTSMALL, NONE, plain, DIMTSZ, plain with its own ARCHTICK, OPEN, two different, two
    // leaders, two dimensions of one style.
    expect(heads(first.document)).toEqual([
      'tick', 'tick', 'dot', 'dot', 'none', 'arrow', 'tick', 'tick', 'arrow', 'arrow', 'arrow', 'dot', 'arrow', 'arrow',
    ])
    expect(first.approximated).toMatchObject({ 'DIMENSION (arrowhead)': 2 })
    expect(Object.keys(first.approximated).filter((key) => key.includes('arrowhead'))).toEqual(['DIMENSION (arrowhead)'])
  })

  it('writes them so that they read the same again', () => {
    const second = fromDxf(toDxf(first.document).dxf)
    expect(heads(second.document)).toEqual(heads(first.document))
    expect(Object.keys(second.approximated).filter((key) => key.includes('arrowhead'))).toEqual([])
  })

  it('tells what a style says from what a dimension sets over it', () => {
    const own = first.document.dimensionStyles!.find((style) => style.name === 'OWN')!
    expect([own.textHeight, own.extensionOffset]).toEqual([3, 1])
    const [plain, over] = first.document.elements.slice(-2) as DimensionElement[]
    expect([plain.styleId, over.styleId]).toEqual([own.id, own.id])
    expect([plain.style.fontSize * 0.72, plain.style.extensionOffset]).toEqual([3, 1])
    expect([over.style.fontSize * 0.72, over.style.extensionOffset]).toEqual([5, 4])
    // Changing the style leaves what was set over it.
    const changed = saveDimensionStyle(first.document, { ...own, textHeight: 6, extensionOffset: 2 }).document
    const [one, two] = changed.elements.slice(-2) as DimensionElement[]
    expect([one.style.extensionOffset, two.style.extensionOffset]).toEqual([2, 4])
    expect(two.style.fontSize).toBe(over.style.fontSize)
  })
})
