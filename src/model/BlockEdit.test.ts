import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createInsertElement, getInsertionPoint, type BlockDefinition } from './Block'
import { blocksHolding, openBlock, saveBlock } from './BlockEdit'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import type { InsertElement } from './EditorElement'
import { createLayer } from './EditorLayer'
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

/** Opens a block, draws as `draw` says, and saves to the drawing as `meanwhile` has left it. */
function edit(
  document: EditorDocument,
  id: string,
  draw: (open: EditorDocument) => EditorDocument,
  meanwhile: (document: EditorDocument) => EditorDocument = (same) => same,
) {
  const open = openBlock(document, id)!
  return saveBlock(meanwhile(document), document.blocks!.find((block) => block.id === id)!, open, draw(open))
}
const saved = (...args: Parameters<typeof edit>) => {
  const made = edit(...args)
  if (typeof made === 'string') throw new Error(made)
  return made
}
const adding = (...elements: EditorDocument['elements']) => (open: EditorDocument) => ({ ...open, elements: [...open.elements, ...elements] })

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
    // Grown up and to the left of the base point.
    const next = saved(before, 'mark', adding(line('more', -20, -30, 0, 0)))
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

  it('brings only what was changed in it to the drawing as another has left it', () => {
    const other: BlockDefinition = { id: 'other', name: 'Other', base: { x: 0, y: 0 }, elements: [line('o', 0, 0, 40, 40)] }
    const layer = createLayer({ id: 'p', name: 'Pipes' })
    const before: EditorDocument = { ...drawing(), layers: [layer], blocks: [mark, other] }
    before.elements = [createInsertElement(mark, { id: toElementId('a'), at: { x: 100, y: 100 } }), createInsertElement(other, { id: toElementId('o'), at: { x: 300, y: 300 } })]
    const grown = { ...other, elements: [...other.elements, line('o2', 0, 40, 40, 80)] }
    const theirs = (document: EditorDocument): EditorDocument => ({
      ...document,
      blocks: [mark, grown],
      layers: [{ ...layer, name: 'Water pipes', locked: true }, createLayer({ id: 'w', name: 'Walls' })],
      elements: [document.elements[0], createInsertElement(grown, { id: toElementId('o'), at: { x: 300, y: 300 } })],
    })
    const next = saved(before, 'mark', adding(line('more', 0, 0, 0, 30)), theirs)
    expect(next.blocks!.find((block) => block.id === 'other')).toEqual(grown)
    expect(next.layers).toEqual(theirs(before).layers)
    expect(next.elements[1]).toEqual(theirs(before).elements[1])
    expect(next.blocks!.find((block) => block.id === 'mark')!.elements).toHaveLength(2)
  })

  it('takes over what was added or changed in the window, under another id where another has taken it', () => {
    const before: EditorDocument = { ...drawing(), layers: [createLayer({ id: 'p', name: 'Pipes' })], blocks: [mark] }
    before.elements = []
    const next = saved(
      before,
      'mark',
      (open) => ({
        ...open,
        layers: [{ ...open.layers![0], color: '#ff0000' }, createLayer({ id: 'new', name: 'Mine' })],
        elements: [{ ...open.elements[0], layerId: 'new' }],
      }),
      (document) => ({ ...document, layers: [{ ...document.layers![0], name: 'Water' }, createLayer({ id: 'new', name: 'Theirs' })] }),
    )
    expect(next.layers!.map((layer) => [layer.id, layer.name, layer.color])).toEqual([
      ['p', 'Water', '#ff0000'],
      ['new', 'Theirs', createLayer({ id: 'x', name: 'x' }).color],
      ['new-2', 'Mine', createLayer({ id: 'x', name: 'x' }).color],
    ])
    expect(next.blocks![0].elements[0].layerId).toBe('new-2')
  })

  it('keeps a block the window has not, where the drawing or a kept block places it', () => {
    const inner: BlockDefinition = { id: 'deep', name: 'Deep', base: { x: 0, y: 0 }, elements: [line('d', 0, 0, 5, 5)] }
    const outer: BlockDefinition = { id: 'box', name: 'Box', base: { x: 0, y: 0 }, elements: [createInsertElement(inner, { id: toElementId('n'), at: { x: 0, y: 0 } })] }
    const spare: BlockDefinition = { ...inner, id: 'spare', name: 'Spare' }
    const before: EditorDocument = { ...drawing(), blocks: [mark, inner, outer, spare], layouts: [] }
    before.elements = [createInsertElement(outer, { id: toElementId('b'), at: { x: 50, y: 50 } }, before.blocks)]
    const next = saved(before, 'mark', (open) => ({ ...open, blocks: [] }))
    expect(next.blocks!.map((block) => block.id).sort()).toEqual(['box', 'deep', 'mark'])
  })

  it('makes a block again that another has taken out', () => {
    const before = { ...drawing(), blocks: [mark], elements: [], layouts: [] }
    const next = saved(before, 'mark', adding(line('more', 0, 0, 0, 30)), (document) => ({ ...document, blocks: [] }))
    expect(next.blocks!.map((block) => [block.id, block.name, block.elements.length])).toEqual([['mark', 'Mark', 2]])
  })

  it('refuses to leave a block with nothing', () => {
    const before = { ...drawing(), blocks: [mark, holder] }
    expect(edit(before, 'mark', (open) => ({ ...open, elements: [] }))).toBe('empty')
  })

  it('refuses a block that would hold itself', () => {
    const before = drawing()
    const inside = createInsertElement(holder, { id: toElementId('x'), at: { x: 0, y: 0 } }, before.blocks)
    expect(edit(before, 'mark', adding(inside))).toBe('cycle')
  })
})
