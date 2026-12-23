import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createGroupElement } from '../elements/GroupElement'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createInsertElement } from './Block'
import { copyElements, pasteClipboard, readClipboard, writeClipboard } from './Clipboard'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { serializeEditorDocument } from './EditorDocumentSerializer'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { createSymbolBlock } from './Symbols'

const id = toElementId
const pump = createSymbolBlock('pump', 'mm')
const rect = createRectangleElement({
  id: id('shape-1'), x: 1000, y: 2000, width: 500, height: 300, layerId: 'layer-1', order: 1, parentId: id('group-4'),
  style: { hatch: { pattern: 'lines', angle: 45, spacing: 100 } },
})
const line = createLineElement({
  id: id('shape-2'), start: { x: 1000, y: 2000 }, end: { x: 3000, y: 2000 }, order: 2, parentId: id('group-4'),
  startBinding: { elementId: id('shape-1'), anchor: 'top' }, endBinding: { elementId: id('outside'), anchor: 'top' },
})
const group = createGroupElement({ id: id('group-4'), x: 1000, y: 2000, width: 2000, height: 300, childIds: [rect.id, line.id], order: 3 })
const insert = createInsertElement(pump, { id: id('insert-3'), at: { x: 2000, y: 2000 }, order: 4, layerId: 'layer-1' })
const source: EditorDocument = {
  ...createEmptyEditorDocument(), units: 'mm', nextElementSeq: 5,
  layers: [createLayer({ id: 'layer-1', name: 'Pipes', color: '#ff0000' })],
  blocks: [pump],
  elements: [rect, line, group, insert],
}
const copied = () => copyElements(source, source.elements.map((element) => element.id))!

describe('copy and paste', () => {
  it('takes what is chosen with its layers and blocks, by the lower left corner', () => {
    const content = copied()
    expect(content.base).toEqual({ x: 1000, y: expect.any(Number) })
    expect(content.document.layers).toHaveLength(1)
    expect(content.document.blocks).toHaveLength(1)
    // A group is taken only whole, and a binding to something left behind is dropped.
    const one = copyElements(source, [line.id, group.id])!.document.elements
    expect(one).toHaveLength(1)
    expect(one[0]).toMatchObject({ parentId: null, startBinding: null, endBinding: null })
    expect(copyElements(source, [])).toBeNull()
  })

  it('pastes into the same drawing under new ids that still point at each other', () => {
    const content = copyElements(source, source.elements.map((element) => element.id), { x: 1000, y: 2000 })!
    const { document, ids } = pasteClipboard(source, content, { x: 0, y: 0 })
    expect(ids).toEqual(['shape-5', 'shape-6', 'group-7', 'insert-8'])
    const [a, b, g] = document.elements.slice(4)
    expect(a).toMatchObject({ x: 0, y: 0, parentId: 'group-7', order: 5 })
    expect(b).toMatchObject({ parentId: 'group-7', startBinding: { elementId: 'shape-5' }, endBinding: null })
    expect(g).toMatchObject({ childIds: ['shape-5', 'shape-6'] })
    // Nothing is defined twice.
    expect([document.layers!.length, document.blocks!.length, document.nextElementSeq]).toEqual([1, 1, 9])
    expect(() => serializeEditorDocument(document)).not.toThrow()
  })

  it('brings its layers and blocks to another drawing, under new names where they differ', () => {
    const other: EditorDocument = {
      ...createEmptyEditorDocument(), units: 'mm',
      layers: [createLayer({ id: 'layer-1', name: 'pipes', color: '#0000ff' })],
      blocks: [{ ...createSymbolBlock('tank', 'mm'), id: pump.id, name: pump.name }],
    }
    const { document } = pasteClipboard(other, copied(), { x: 0, y: 0 })
    expect(document.layers!.map((layer) => [layer.id, layer.name, layer.color])).toEqual([
      ['layer-1', 'pipes', '#0000ff'],
      ['layer-2', 'Pipes (2)', '#ff0000'],
    ])
    expect(document.blocks!.map((block) => block.name)).toEqual([pump.name, `${pump.name} (2)`])
    expect(document.elements[3]).toMatchObject({ blockId: document.blocks![1].id, layerId: 'layer-2' })
    expect(() => serializeEditorDocument(document)).not.toThrow()
    // Pasted again, what came over is used again.
    const twice = pasteClipboard(document, copied(), { x: 9, y: 9 }).document
    expect([twice.layers!.length, twice.blocks!.length]).toEqual([2, 2])
  })

  it('keeps the real size between units', () => {
    const metres = { ...createEmptyEditorDocument(), units: 'm' as const }
    const dimension = createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 1000, y: 0 }, offset: 100 })
    const content = copyElements({ ...source, elements: [...source.elements, dimension] }, ['shape-1', 'insert-3', 'd'].map(toElementId), { x: 0, y: 0 })!
    const [a, b, c] = pasteClipboard(metres, content, { x: 0, y: 0 }).document.elements
    expect(a).toMatchObject({ x: 1, y: 2, width: 0.5, style: { hatch: { spacing: 0.1 } } })
    expect(b).toMatchObject({ scale: 0.001 })
    expect(c.width).toBeCloseTo(1)
  })

  it('goes through text, and takes nothing that would not be read as a drawing', () => {
    const text = writeClipboard(copied())
    expect(readClipboard(text)!.document.elements).toHaveLength(4)
    const value = JSON.parse(text)
    for (const broken of [
      'hello', '{}', '[1]', 'null', JSON.stringify({ ...value, type: 'other' }), JSON.stringify({ ...value, base: { x: 'a', y: 0 } }),
      JSON.stringify({ ...value, document: { ...value.document, elements: [{ id: 'z', type: 'script' }] } }),
      text + ' '.repeat(5_000_001),
    ]) {
      expect(readClipboard(broken)).toBeNull()
    }
  })

  it('takes no insert without its block, in the drawing or in a block', () => {
    const value = JSON.parse(writeClipboard(copied()))
    expect(readClipboard(JSON.stringify({ ...value, document: { ...value.document, blocks: [] } }))).toBeNull()
    const nested = { ...createSymbolBlock('tank', 'mm'), elements: [insert] }
    const inner = { ...value, document: { ...value.document, blocks: [{ ...nested, id: 'outer' }] } }
    inner.document.elements = [{ ...insert, blockId: 'outer' }]
    expect(readClipboard(JSON.stringify(inner))).toBeNull()

    // A drawing that has lost a block gives its other things, and leaves that insert where it is.
    const lost = copyElements({ ...source, blocks: [] }, source.elements.map((element) => element.id))!
    expect(lost.document.elements.map((element) => element.id)).toEqual(['shape-1', 'shape-2', 'group-4'])
    expect(copyElements({ ...source, blocks: [] }, [insert.id])).toBeNull()
    const holder = { ...createSymbolBlock('tank', 'mm'), id: 'outer', elements: [...nested.elements, rect] }
    const outer = { ...insert, blockId: 'outer' }
    const part = copyElements({ ...source, blocks: [holder], elements: [outer] }, [outer.id])!
    expect(part.document.blocks![0].elements.map((element) => element.id)).toEqual(['shape-1'])
    expect(readClipboard(writeClipboard(part))).not.toBeNull()
  })
})
