import { describe, expect, it } from 'vitest'
import { createEmptyEditorDocument } from './EditorDocument'
import { createInsertElement, getInsertionPoint } from './Block'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import { toElementId } from './ElementId'
import { BUILT_IN_SYMBOLS, createSymbolBlock } from './Symbols'

describe('built-in symbols', () => {
  it.each(BUILT_IN_SYMBOLS)('%s is a valid block that starts at the origin', (name) => {
    for (const units of [undefined, 'mm', 'm'] as const) {
      const block = createSymbolBlock(name, units)
      const insert = createInsertElement(block, { id: toElementId('i'), at: { x: 0, y: 0 } })
      expect(insert.width).toBeGreaterThan(0)
      expect(insert.height).toBeGreaterThan(0)
      const doc = { ...createEmptyEditorDocument(), blocks: [block], elements: [insert] }
      expect(() => deserializeEditorDocument(serializeEditorDocument(doc))).not.toThrow()
      const point = getInsertionPoint(insert, block)
      expect(Math.hypot(point.x, point.y)).toBeCloseTo(0, 9)
    }
  })

  it('is the same size in real terms whatever the units', () => {
    const size = (units?: 'mm' | 'm') =>
      createInsertElement(createSymbolBlock('conveyor', units), { id: toElementId('i'), at: { x: 0, y: 0 } }).width
    expect(size('mm')).toBeCloseTo(3000, 9)
    expect(size('m')).toBeCloseTo(3, 9)
    expect(size()).toBeCloseTo(300, 9)
  })
})
