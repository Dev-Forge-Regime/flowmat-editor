import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createInsertElement, getInsertionPoint, type BlockDefinition } from './Block'
import { blocksHolding, openBlock, saveBlock } from './BlockEdit'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import type { InsertElement } from './EditorElement'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import { toElementId } from './ElementId'

const line = (id: string, x1: number, y1: number, x2: number, y2: number) =>
  createLineElement({ id: toElementId(id), start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })
const mark: BlockDefinition = { id: 'mark', name: 'Mark', base: { x: 5, y: 5 }, elements: [line('l', 0, 0, 10, 10)] }
const tagAt = { tag: 'NO', at: { x: 5, y: 20 }, fontSize: 4, visible: true }
const part: BlockDefinition = { ...mark, attributeDefinitions: [tagAt] }
const holder: BlockDefinition = {
  id: 'holder',
  name: 'Holder',
  base: { x: 0, y: 0 },
  elements: [createInsertElement(part, { id: toElementId('inner'), at: { x: 5, y: 5 } }), line('h', 30, 30, 40, 40)],
}

function drawing(): EditorDocument {
  const blocks = [part, holder]
  return {
    ...createEmptyEditorDocument(),
    blocks,
    elements: [
      createInsertElement(part, { id: toElementId('a'), at: { x: 100, y: 100 }, rotation: 90, scale: 2 }),
      createInsertElement(holder, { id: toElementId('b'), at: { x: 500, y: 500 } }, blocks),
    ],
    layouts: [{ id: 's', name: 'S', paper: 'A4', landscape: true, viewports: [], elements: [createInsertElement(part, { id: toElementId('c'), at: { x: 20, y: 20 }, mirrored: true })] }],
  }
}
const at = (document: EditorDocument, element: unknown) => {
  const insert = element as InsertElement
  const point = getInsertionPoint(insert, document.blocks!.find((block) => block.id === insert.blockId)!)
  return [Math.round(point.x * 1e6) / 1e6, Math.round(point.y * 1e6) / 1e6]
}
const placed = (document: EditorDocument) => [...document.elements, ...document.layouts![0].elements].map((element) => at(document, element))

describe('BEDIT', () => {
  it('opens a definition with its base point at 0,0, without the blocks that hold it', () => {
    const open = openBlock(drawing(), 'mark')!
    expect(open.elements.map((element) => [element.x, element.y])).toEqual([[-5, -5]])
    expect(open.blocks).toEqual([])
    expect([...blocksHolding(drawing().blocks!, 'mark')]).toEqual(['mark', 'holder'])
    expect(openBlock(drawing(), 'holder')!.blocks!.map((block) => block.id)).toEqual(['mark'])
    expect(openBlock(drawing(), 'gone')).toBeNull()
  })

  it('changes every insert, nested and on paper, about the same base point', () => {
    const before = drawing()
    const open = openBlock(before, 'mark')!
    // Grown up and to the left of the base point.
    const next = saveBlock(before, 'mark', { ...open, elements: [...open.elements, line('more', -20, -30, 0, 0)] })!
    expect(placed(next)).toEqual(placed(before))
    expect(next.blocks![0]).toMatchObject({ base: { x: 20, y: 30 } })
    expect(next.elements[0].width).toBeGreaterThan(before.elements[0].width)
    // The attribute's place goes with the base point.
    expect(next.blocks![0].attributeDefinitions![0].at).toEqual({ x: 20, y: 45 })
    // The block that holds it is measured anew too, and its own line stays where it was drawn.
    const b = next.elements[1] as InsertElement
    const held = next.blocks![1]
    const drawn = held.elements[1]
    expect([b.x + drawn.x - 500, b.y + drawn.y - 500]).toEqual([30, 30])
    expect(() => deserializeEditorDocument(serializeEditorDocument(next))).not.toThrow()
  })

  it('refuses to leave a block with nothing', () => {
    const before = { ...drawing(), blocks: [mark, holder] }
    expect(saveBlock(before, 'mark', { ...openBlock(before, 'mark')!, elements: [] })).toBeNull()
    expect(saveBlock(before, 'gone', before)).toBeNull()
  })

  it('refuses a block that would hold itself', () => {
    const before = drawing()
    const open = openBlock(before, 'mark')!
    const inside = createInsertElement(holder, { id: toElementId('x'), at: { x: 0, y: 0 } }, before.blocks)
    expect(saveBlock(before, 'mark', { ...open, elements: [...open.elements, inside] })).toBeNull()
  })
})
