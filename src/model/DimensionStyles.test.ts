import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLeaderElement } from '../elements/LeaderElement'
import { getDimensionGeometry, triangles } from '../geometry/Dimension'
import { getLeaderGeometry } from '../geometry/Leader'
import { matchProperties } from '../edit/Match'
import { findCommand } from '../tools/Commands'
import { chainDimension } from '../tools/DimensionChain'
import { purge } from './Cleanup'
import { copyElements, pasteClipboard, readClipboard, writeClipboard } from './Clipboard'
import { applyDimensionStyle, removeDimensionStyle, saveDimensionStyle, type DimensionStyleDefinition } from './DimensionStyles'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { DimensionElement, EditorElement } from './EditorElement'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'

const id = toElementId
const measured = (name: string, extra: Partial<Parameters<typeof createDimensionElement>[0]> = {}) =>
  createDimensionElement({ id: id(name), from: { x: 0, y: 0 }, to: { x: 1000, y: 0 }, offset: 100, ...extra })
const style: DimensionStyleDefinition = { id: 's', name: 'Big', textHeight: 3.6, arrowSize: 3, arrow: 'tick', precision: 1, color: '#ff0000', textGap: 1 }
// 1:10 in millimetres: a millimetre on paper is ten units, and capitals are 0.72 of the font.
const drawing = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), units: 'mm', drawingScale: 10, elements })
const dimension = (document: EditorDocument, index = 0) => document.elements[index] as DimensionElement

describe('dimension styles', () => {
  const start = saveDimensionStyle(drawing(measured('a'), measured('b'), createLeaderElement({ id: id('l'), points: [{ x: 0, y: 0 }, { x: 50, y: 50 }] })), style).document
  const applied = applyDimensionStyle(start, [id('a'), id('b'), id('l')], 's')

  it('writes what they say on the elements, in drawing units', () => {
    expect(dimension(applied)).toMatchObject({ styleId: 's', precision: 1, style: { fontSize: 50, arrowSize: 30, arrow: 'tick', textGap: 10, stroke: '#ff0000' } })
    const drawn = getDimensionGeometry(dimension(applied))
    expect(drawn.arrows.map((corners) => corners.length)).toEqual([4, 4])
    expect(triangles(drawn.arrows[0])).toHaveLength(2)
    expect(getLeaderGeometry(applied.elements[2] as never).arrow).toHaveLength(4)
    const dots = getDimensionGeometry({ ...dimension(applied), style: { ...dimension(applied).style, arrow: 'dot' } })
    expect(dots.arrows[0]).toHaveLength(12)
    expect(getDimensionGeometry({ ...dimension(applied), style: { ...dimension(applied).style, arrow: 'none' } }).arrows).toEqual([])
    expect(findCommand('d')).toBe('dimstyle')
  })

  it('changes only what is still as the style had it, counts them, and leaves locked ones', () => {
    const own = { ...applied, elements: [dimension(applied), { ...dimension(applied, 1), style: { ...dimension(applied, 1).style, fontSize: 80 } }, applied.elements[2]] }
    const { document, changed } = saveDimensionStyle(own, { ...style, textHeight: 7.2, arrow: undefined, precision: 3 })
    expect(changed).toBe(3)
    expect([0, 1].map((index) => dimension(document, index).style.fontSize)).toEqual([100, 80])
    expect([dimension(document).style.arrow, dimension(document).precision]).toEqual([undefined, 3])
    const locked = { ...applied, layers: [createLayer({ id: 'w', name: 'W', locked: true })], elements: applied.elements.map((element) => ({ ...element, layerId: 'w' })) }
    expect(saveDimensionStyle(locked, { ...style, textHeight: 7.2 }).changed).toBe(0)
    expect(applyDimensionStyle(locked, [id('a')], 's')).toBe(locked)
    expect(() => saveDimensionStyle(applied, { ...style, id: 't' })).toThrow('already')
  })

  it('needs no newer version than its contents do, opens again, and goes on into a chain', () => {
    const saved = serializeEditorDocument(applied)
    expect(JSON.parse(saved).schemaVersion).toBe(3)
    const opened = deserializeEditorDocument(saved)
    expect(opened.dimensionStyles).toEqual([style])
    expect(dimension(opened)).toEqual(dimension(applied))
    expect(() => deserializeEditorDocument(saved.replace('"arrowSize":3,', '"arrowSize":-3,'))).toThrow()
    const spaced = { ...dimension(applied), style: { ...dimension(applied).style, baselineSpacing: 80 } }
    const next = chainDimension(spaced, { x: 2000, y: 0 }, 'baseline', { id: id('n') })!
    expect([next.styleId, next.offset]).toEqual(['s', 180])
  })

  it('can be taken out, and PURGE takes the unused ones', () => {
    const without = removeDimensionStyle(applied, 's')
    expect([without.dimensionStyles, without.elements]).toEqual([[], applied.elements])
    const two = saveDimensionStyle(applied, { id: 'u', name: 'Unused', textHeight: 2 }).document
    expect(purge(two).dimensionStyles!.map((entry) => entry.id)).toEqual(['s'])
    expect(purge(two, null, 'u')).toBe(two)
  })
})

describe('a dimension taken elsewhere', () => {
  const source = applyDimensionStyle(saveDimensionStyle(drawing(measured('a')), style).document, [id('a')], 's')
  const paste = (into: EditorDocument) => {
    const content = readClipboard(writeClipboard(copyElements(source, [id('a')])!))!
    const made = pasteClipboard(into, content, { x: 0, y: 500 })
    return { document: made.document, pasted: made.document.elements[made.document.elements.length - 1] as DimensionElement }
  }

  it('brings its style, under a new id and name where the drawing has another by them', () => {
    const bare = paste(drawing())
    expect([bare.pasted.styleId, bare.document.dimensionStyles]).toEqual(['s', [style]])
    // The same name and look: the drawing's own is used.
    const alike = paste({ ...drawing(), dimensionStyles: [{ ...style, id: 'mine' }] })
    expect([alike.pasted.styleId, alike.document.dimensionStyles!.length]).toEqual(['mine', 1])
    const other = { id: 's', name: 'Other', textHeight: 3.6, arrow: 'dot' as const }
    const clash = paste({ ...drawing(), dimensionStyles: [other] })
    expect(clash.pasted.styleId).not.toBe('s')
    expect(saveDimensionStyle(clash.document, { ...other, textHeight: 7.2 }).changed).toBe(0)
    const named = paste({ ...drawing(), dimensionStyles: [{ ...other, id: 't', name: 'Big' }] })
    expect(named.document.dimensionStyles!.map((entry) => entry.name)).toEqual(['Big', 'Big (2)'])
    expect(serializeEditorDocument(named.document)).toContain('"styleId":"s"')
  })

  it('keeps its size on paper at another scale or unit, and stays in step with its style', () => {
    for (const into of [{ ...drawing(), drawingScale: 100 }, { ...drawing(), units: 'm' as const }, createEmptyEditorDocument()]) {
      const { document, pasted } = paste(into)
      const made = applyDimensionStyle(document, [pasted.id], pasted.styleId!)
      const due = dimension(made, document.elements.length - 1).style
      for (const key of ['fontSize', 'arrowSize', 'textGap'] as const) expect(pasted.style[key]).toBeCloseTo(due[key]!, 8)
      expect(saveDimensionStyle(document, { ...style, textHeight: 7.2 }).changed).toBe(1)
    }
  })

  it('gives all of its style to another by MATCHPROP, and takes it from one', () => {
    const styled = dimension(source)
    const plain = measured('p')
    const taken = matchProperties(styled, plain) as DimensionElement
    expect([taken.styleId, taken.style, taken.precision]).toEqual(['s', styled.style, 1])
    const cleared = matchProperties(plain, styled) as DimensionElement
    expect([cleared.styleId, cleared.style, cleared.precision]).toEqual([undefined, plain.style, undefined])
  })
})
