import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { toCanvasPoint } from '../geometry/Placement'
import { findCommand } from '../tools/Commands'
import { createInsertElement, type BlockDefinition } from './Block'
import { findOverkill, findUnused, purge } from './Cleanup'
import { updateAnchoredDimensions } from './DimensionAnchors'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { serializeEditorDocument } from './EditorDocumentSerializer'
import type { DimensionElement, EditorElement, LineElement } from './EditorElement'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'

const id = toElementId
const line = (name: string, from: number, to: number, order: number, extra: Partial<Parameters<typeof createLineElement>[0]> = {}) =>
  createLineElement({ id: id(name), start: { x: from, y: 0 }, end: { x: to, y: 0 }, order, ...extra })
const holding = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements })
const ends = (element: EditorElement) => {
  const own = element as LineElement
  return [own.start, own.end].map(toCanvasPoint(own)).map(({ x, y }) => [x, y])
}

describe('OVERKILL', () => {
  it('drops exact copies, either way round, keeping the top one, and lines of no length', () => {
    const rect = createRectangleElement({ id: id('r'), x: 0, y: 10, width: 5, height: 5, order: 3 })
    const found = findOverkill(holding(line('a', 0, 10, 1), line('b', 10, 0, 2), line('z', 4, 4, 5), rect, { ...rect, id: id('s'), order: 4 }))
    expect([found.duplicates, found.empty, found.merged]).toEqual([['r', 'a'], ['z'], []])
    expect(found.document.elements.map((element) => element.id)).toEqual(['b', 's'])
    // Another look is another thing.
    const red = line('c', 0, 10, 2, { style: { stroke: '#ff0000' } })
    const two = holding(line('a', 0, 10, 1), red)
    expect(findOverkill(two).document).toBe(two)
  })

  it('makes one line of lines that overlap, and of touching ones only when asked', () => {
    const three = holding(line('a', 0, 60, 1), line('b', 40, 100, 2), line('c', 100, 130, 3), line('d', 10, 20, 0))
    const found = findOverkill(three)
    expect(found.merged.sort()).toEqual(['a', 'd'])
    expect(found.document.elements.map((element) => element.id)).toEqual(['b', 'c'])
    expect(ends(found.document.elements[0])).toEqual([[0, 0], [100, 0]])
    const all = findOverkill(three, { joinTouching: true })
    expect(all.document.elements).toHaveLength(1)
    expect(ends(all.document.elements[0])).toEqual([[0, 0], [130, 0]])
    // Side by side, crossing and at a slant apart they stay.
    const apart = holding(line('a', 0, 10, 1), createLineElement({ id: id('p'), start: { x: 0, y: 1 }, end: { x: 10, y: 1 }, order: 2 }))
    expect(findOverkill(apart).document).toBe(apart)
    const arrow = holding(line('a', 0, 60, 1), line('b', 40, 100, 2, { style: { endArrow: 'arrow' } }))
    expect(findOverkill(arrow).document).toBe(arrow)
  })

  it('leaves locked and hidden ones, looks only through what it is given, and keeps dimensions hanging', () => {
    const locked = { ...holding(line('a', 0, 10, 1, { layerId: 'w' }), line('b', 0, 10, 2, { layerId: 'w' })), layers: [createLayer({ id: 'w', name: 'W', locked: true })] }
    expect(findOverkill(locked).document).toBe(locked)
    const hidden = holding(line('a', 0, 10, 1), line('b', 0, 10, 2, { hidden: true }))
    expect(findOverkill(hidden).document).toBe(hidden)
    const pair = holding(line('a', 0, 10, 1), line('b', 0, 10, 2), line('c', 0, 10, 3))
    expect(findOverkill(pair, { ids: [id('a'), id('b')] }).duplicates).toEqual(['a'])

    const dimension = createDimensionElement({
      id: id('d'), from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, offset: 5, order: 9,
      anchors: { from: { elementId: id('a'), grip: 'vertex-0' }, to: { elementId: id('a'), grip: 'vertex-1' } },
    })
    // Drawn the other way round: the ends trade names.
    const before = holding(line('a', 0, 10, 1), line('b', 10, 0, 2), dimension)
    const after = updateAnchoredDimensions(before, findOverkill(before).document)
    expect((after.elements[1] as DimensionElement).anchors).toEqual({
      from: { elementId: 'b', grip: 'vertex-1' },
      to: { elementId: 'b', grip: 'vertex-0' },
    })
    expect(JSON.parse(serializeEditorDocument(after)).schemaVersion).toBe(JSON.parse(serializeEditorDocument(before)).schemaVersion)
    expect(findCommand('overkill')).toBe('overkill')
  })
})

describe('PURGE', () => {
  const inner: BlockDefinition = { id: 'inner', name: 'Inner', base: { x: 0, y: 0 }, elements: [line('i', 0, 1, 1, { layerId: 'deep' })] }
  const outer: BlockDefinition = { id: 'outer', name: 'Outer', base: { x: 0, y: 0 }, elements: [createInsertElement(inner, { id: id('n'), at: { x: 0, y: 0 } })] }
  const spare: BlockDefinition = { id: 'spare', name: 'Spare', base: { x: 0, y: 0 }, elements: [line('j', 0, 1, 1, { layerId: 'only-spare' })] }
  const layers = ['deep', 'only-spare', 'used', 'empty', 'kept', 'shut'].map((name) => createLayer({ id: name, name, locked: name === 'shut' }))
  const document: EditorDocument = {
    ...holding(line('a', 0, 10, 1, { layerId: 'used' }), createInsertElement(outer, { id: id('o'), at: { x: 0, y: 0 } }, [inner, outer])),
    blocks: [inner, outer, spare],
    layers,
  }

  it('finds what the drawing does not use, through blocks in blocks, and takes it out at once', () => {
    const found = findUnused(document, 'kept')
    expect(found.blocks.map((block) => block.id)).toEqual(['spare'])
    expect(found.layers.map((layer) => layer.id)).toEqual(['only-spare', 'empty'])
    const next = purge(document, 'kept')
    expect(next.blocks!.map((block) => block.id)).toEqual(['inner', 'outer'])
    expect(next.layers!.map((layer) => layer.id)).toEqual(['deep', 'used', 'kept', 'shut'])
    expect(next.elements).toBe(document.elements)
    expect(purge(next, 'kept')).toBe(next)
    expect(findCommand('pu')).toBe('purge')
  })
})
