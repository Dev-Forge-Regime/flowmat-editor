import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLeaderElement } from '../elements/LeaderElement'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTableElement, TABLE_LIMITS } from '../elements/TableElement'
import { createTextElement } from '../elements/TextElement'
import { quickSelect } from '../selection/QuickSelect'
import { findCommand } from '../tools/Commands'
import { createInsertElement, explodeInsert } from './Block'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { DimensionElement, EditorElement, InsertElement, LeaderElement, TableElement, TextElement } from './EditorElement'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { findText, replaceText } from './FindText'
import { createSymbolBlock } from './Symbols'

const id = toElementId
const pump = createSymbolBlock('pump', 'mm')
const elements: EditorElement[] = [
  createTextElement({ id: id('t'), x: 0, y: 0, width: 40, height: 20, text: 'Pump P-1\npump room', order: 1 }),
  createDimensionElement({ id: id('d'), from: { x: 0, y: 50 }, to: { x: 40, y: 50 }, offset: 10, text: 'PUMP <>', order: 2 }),
  createDimensionElement({ id: id('m'), from: { x: 0, y: 80 }, to: { x: 40, y: 80 }, offset: 10, order: 3 }),
  createLeaderElement({ id: id('l'), points: [{ x: 0, y: 0 }, { x: 20, y: 20 }], text: 'to pumps', order: 4 }),
  createTableElement({ id: id('g'), at: { x: 0, y: 100 }, columns: [50, 50], rows: [20], cells: [{ row: 0, col: 0, text: 'pump' }, { row: 0, col: 1, text: '2' }], order: 5 }),
  createInsertElement(pump, { id: id('i'), at: { x: 100, y: 0 }, order: 6, attributes: { TAG: 'PUMP-1', NOTE: 'x' } }),
  createTextElement({ id: id('k'), x: 0, y: 200, width: 40, height: 20, text: 'locked pump', layerId: 'w', order: 7 }),
  createTextElement({ id: id('h'), x: 0, y: 230, width: 40, height: 20, text: 'hidden pump', hidden: true, order: 8 }),
]
const document: EditorDocument = {
  ...createEmptyEditorDocument(),
  elements,
  blocks: [pump],
  layers: [createLayer({ id: 'w', name: 'Walls', locked: true })],
}
const of = <T extends EditorElement>(doc: EditorDocument, name: string) => doc.elements.find((element) => element.id === name) as T

describe('FIND', () => {
  it('counts every place in texts, dimension texts, notes, cells and attribute values', () => {
    expect(findText(document, 'pump')).toEqual({ count: 6, ids: ['t', 'd', 'l', 'g', 'i'], locked: 1 })
    expect(findText(document, 'pump', { matchCase: true }).count).toBe(3)
    // Not inside `pumps`; the hyphen of `PUMP-1` ends a word.
    expect(findText(document, 'pump', { wholeWord: true }).ids).toEqual(['t', 'd', 'g', 'i'])
    // The text's and, inside `PUMP-1`, the attribute's.
    expect(findText(document, 'P-1').ids).toEqual(['t', 'i'])
    expect(findText(document, '(').count).toBe(0)
    expect(findText(document, '')).toEqual({ count: 0, ids: [], locked: 0 })
  })

  it('replaces all of them as one change, leaving locked and hidden ones', () => {
    const { document: next, replaced, locked, refused } = replaceText(document, 'pump', 'fan$&')
    expect([replaced, locked, refused]).toEqual([6, 1, 0])
    expect(of<TextElement>(next, 't').text).toBe('fan$& P-1\nfan$& room')
    expect(of<DimensionElement>(next, 'd').text).toBe('fan$& <>')
    expect(of<LeaderElement>(next, 'l').text).toBe('to fan$&s')
    expect(of<TableElement>(next, 'g').cells.find((cell) => cell.col === 0)!.text).toBe('fan$&')
    expect(of<InsertElement>(next, 'i').attributes).toEqual({ TAG: 'fan$&-1', NOTE: 'x' })
    expect(of(next, 'k')).toBe(of(document, 'k'))
    expect(of(next, 'h')).toBe(of(document, 'h'))
    expect(of(next, 'm')).toBe(of(document, 'm'))
    expect(replaceText(document, 'nothing', 'x').document).toBe(document)
    expect(replaceText(document, 'x', 'x').document).toBe(document)
    // Nothing of this needs a newer form than the drawing had.
    expect(JSON.parse(serializeEditorDocument(next)).schemaVersion).toBe(JSON.parse(serializeEditorDocument(document)).schemaVersion)
  })

  it('leaves the words inside block definitions, and a locked table, as they are', () => {
    const inside = createTextElement({ id: id('in'), x: 0, y: 0, width: 40, height: 20, text: 'pump' })
    const block = { id: 'b', name: 'B', base: { x: 0, y: 0 }, elements: [inside] }
    const table = of<TableElement>(document, 'g')
    const doc = {
      ...document,
      blocks: [pump, block],
      elements: [createInsertElement(block, { id: id('j'), at: { x: 0, y: 0 } }), { ...table, locked: true }],
    }
    expect(findText(doc, 'pump')).toEqual({ count: 0, ids: [], locked: 1 })
    expect(replaceText(doc, 'pump', 'fan')).toMatchObject({ document: doc, replaced: 0, locked: 1, refused: 0 })
  })

  it('does not empty a text or overfill a cell, and lets a dimension measure again', () => {
    const emptied = replaceText(document, 'PUMP <>', '', { matchCase: true })
    expect(of(emptied.document, 'd')).not.toHaveProperty('text')
    const short = { ...document, elements: [createTextElement({ id: id('s'), x: 0, y: 0, width: 9, height: 9, text: 'ab' })] }
    expect(replaceText(short, 'ab', '')).toMatchObject({ document: short, replaced: 0, refused: 1 })
    const long = replaceText(document, '2', 'x'.repeat(TABLE_LIMITS.text + 1))
    expect(long.refused).toBe(1)
    expect(of<TableElement>(long.document, 'g').cells.find((cell) => cell.col === 1)!.text).toBe('2')
  })
})

describe('QSELECT', () => {
  const candidates = [
    createLineElement({ id: id('a'), start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, style: { stroke: '#FF0000' } }),
    createLineElement({ id: id('b'), start: { x: 0, y: 5 }, end: { x: 50, y: 5 }, layerId: 'w' }),
    createRectangleElement({ id: id('r'), x: 0, y: 0, width: 10, height: 10 }),
    ...elements.slice(0, 6),
  ]

  it('chooses by type, layer and one property', () => {
    expect(quickSelect(candidates, { type: 'line' })).toEqual(['a', 'b'])
    expect(quickSelect(candidates, { type: 'line', layerId: null })).toEqual(['a'])
    expect(quickSelect(candidates, { layerId: 'w' })).toEqual(['b'])
    expect(quickSelect(candidates, { property: 'color', value: '#ff0000' })).toEqual(['a'])
    expect(quickSelect(candidates, { property: 'length', operator: 'greater', value: '45' })).toEqual(['b'])
    expect(quickSelect(candidates, { type: 'line', property: 'length', value: '10' })).toEqual(['a'])
    expect(quickSelect(candidates, { property: 'area', operator: 'less', value: '101' })).toEqual(['r'])
    expect(quickSelect(candidates, { property: 'text', operator: 'contains', value: 'PUMP' })).toEqual(['t', 'd', 'l', 'g', 'i'])
    expect(quickSelect(candidates, { property: 'block', value: pump.name }, [pump])).toEqual(['i'])
    expect(quickSelect(candidates, { property: 'length', value: 'abc' })).toEqual([])
    expect([findCommand('find'), findCommand('qse')]).toEqual(['find', 'qselect'])
  })
})

describe('a drawing still opens', () => {
  const reopen = (document: EditorDocument) => deserializeEditorDocument(serializeEditorDocument(document))

  it('after every text is replaced by nothing, spaces or a line break', () => {
    const note = createLeaderElement({ id: id('n'), points: [{ x: 0, y: 0 }, { x: 9, y: 9 }], text: 'ab' })
    const whole: EditorElement[] = [
      createTextElement({ id: id('t'), x: 0, y: 0, width: 9, height: 9, text: 'ab' }),
      createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 40, y: 0 }, offset: 10, text: 'ab' }),
      note,
      createTableElement({ id: id('g'), at: { x: 0, y: 0 }, columns: [50], rows: [20], cells: [{ row: 0, col: 0, text: 'ab' }] }),
      createInsertElement(pump, { id: id('i'), at: { x: 0, y: 0 }, attributes: { TAG: 'ab' } }),
    ]
    const before: EditorDocument = { ...createEmptyEditorDocument(), elements: whole, blocks: [pump] }
    for (const words of ['', ' ', '\n', ' \n\t']) {
      const result = replaceText(before, 'ab', words)
      const after = reopen(result.document)
      // A text stays as it was; a dimension shows its measure and a leader has no note.
      expect([after.elements[0], after.elements[1], after.elements[2]].map((element) => (element as TextElement).text)).toEqual(['ab', undefined, undefined])
      expect(result.refused).toBe(1)
    }
  })

  it('when a block with an attribute of only spaces is exploded, and a dimension is made with such a text', () => {
    const block = { ...pump, attributeDefinitions: [{ tag: 'TAG', at: { x: 0, y: 0 }, fontSize: 10, visible: true }] }
    const insert = createInsertElement(block, { id: id('i'), at: { x: 0, y: 0 }, attributes: { TAG: '  ' } })
    const document: EditorDocument = { ...createEmptyEditorDocument(), elements: [insert], blocks: [block] }
    const exploded = explodeInsert(document, insert.id)!
    expect(reopen(exploded.document).elements.filter((element) => element.type === 'text')).toEqual([])
    expect(createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 4, y: 0 }, offset: 1, text: ' ' }).text).toBeUndefined()
  })
})
