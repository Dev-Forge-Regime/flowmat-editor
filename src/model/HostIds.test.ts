import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createGroupElement } from '../elements/GroupElement'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createInsertElement } from './Block'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { serializeEditorDocument } from './EditorDocumentSerializer'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { assignHostIds, type IdKind } from './HostIds'
import { createSymbolBlock } from './Symbols'

const id = toElementId
const counter = () => {
  let number = 0
  return (kind: IdKind) => `u7-${kind}-${(number += 1)}`
}
const old = createRectangleElement({ id: id('shape-1'), x: 0, y: 0, width: 1, height: 1 })
const before: EditorDocument = { ...createEmptyEditorDocument(), nextElementSeq: 2, elements: [old] }

describe('ids from the host', () => {
  it('go to what is new, and everything that pointed there follows', () => {
    const block = { ...createSymbolBlock('pump'), id: 'block-1' }
    const symbol = createSymbolBlock('tank')
    const line = createLineElement({
      id: id('shape-2'), start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, parentId: id('group-4'), layerId: 'layer-1',
      startBinding: { elementId: id('shape-1'), anchor: 'top' },
    })
    const insert = createInsertElement(block, { id: id('insert-3'), at: { x: 0, y: 0 } })
    const group = createGroupElement({ id: id('group-4'), x: 0, y: 0, width: 1, height: 1, childIds: [line.id, old.id] })
    const next: EditorDocument = {
      ...before, nextElementSeq: 5, selectedIds: [line.id],
      layers: [createLayer({ id: 'layer-1', name: 'A' })],
      blocks: [block, symbol, { ...block, id: 'block-2', name: 'holder', elements: [{ ...insert, layerId: 'layer-1' }] }],
      elements: [old, line, insert, group],
    }
    const { document, renamed } = assignHostIds(before, next, counter())
    expect(document.elements.map((element) => element.id)).toEqual(['shape-1', 'u7-shape-1', 'u7-insert-2', 'u7-group-3'])
    const [, a, b, c] = document.elements
    expect(a).toMatchObject({ parentId: 'u7-group-3', layerId: 'u7-layer-4', startBinding: { elementId: 'shape-1' } })
    expect(c).toMatchObject({ childIds: ['u7-shape-1', 'shape-1'] })
    expect(b).toMatchObject({ blockId: 'u7-block-5' })
    expect(document.blocks!.map((each) => each.id)).toEqual(['u7-block-5', 'symbol-tank', 'u7-block-6'])
    expect(document.blocks![2].elements[0]).toMatchObject({ id: 'insert-3', blockId: 'u7-block-5', layerId: 'u7-layer-4' })
    expect(document.selectedIds).toEqual(['u7-shape-1'])
    expect([document.nextElementSeq, renamed('shape-2'), renamed('shape-1')]).toEqual([2, 'u7-shape-1', 'shape-1'])
    expect(() => serializeEditorDocument(document)).not.toThrow()
  })

  it('asks again for a taken one, and at last adds a number to the answer', () => {
    const two = [createRectangleElement({ id: id('x'), x: 0, y: 0, width: 1, height: 1 }), createRectangleElement({ id: id('y'), x: 0, y: 0, width: 1, height: 1 })]
    const next = { ...before, elements: [old, ...two] }
    let asked = 0
    const answers = assignHostIds(before, next, () => ((asked += 1) === 1 ? 'shape-1' : `n${asked}`)).document.elements
    expect(answers.map((element) => element.id)).toEqual(['shape-1', 'n2', 'n3'])
    const stuck = assignHostIds(before, next, () => 'shape-1').document.elements
    expect(stuck.map((element) => element.id)).toEqual(['shape-1', 'shape-1-2', 'shape-1-3'])
  })

  it('has one way into the document from the editor', () => {
    // Ids are given where changes are committed; a second way would pass them by.
    const editor = readFileSync(new URL('../react/DraftingEditor.tsx', import.meta.url), 'utf8')
    expect(editor.match(/history\.commit\(/g)).toHaveLength(2)
    expect(editor).not.toMatch(/[^.\w]onChange\(/)
  })
})
