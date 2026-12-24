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
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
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

describe('OVERKILL does not change a drawing without saying', () => {
  const measuring = (from: number, to: number, on: string) =>
    createDimensionElement({
      id: id('d'), from: { x: from, y: 0 }, to: { x: to, y: 0 }, offset: 5, order: 9,
      anchors: { from: { elementId: id(on), grip: 'vertex-0' }, to: { elementId: id(on), grip: 'vertex-1' } },
    })
  const after = (document: EditorDocument) => {
    const made = updateAnchoredDimensions(document, findOverkill(document).document)
    return deserializeEditorDocument(serializeEditorDocument(made)).elements.find((element) => element.id === 'd') as DimensionElement
  }
  const measured = (dimension: DimensionElement) => [dimension.from, dimension.to].map(toCanvasPoint(dimension)).map(({ x, y }) => [x, y])

  it('keeps a dimension’s value and place when its line is taken into a longer one, or grows', () => {
    const short = measuring(50, 100, 'a')
    const taken = after(holding(line('a', 50, 100, 1), line('b', 0, 200, 2), short))
    expect([measured(taken), taken.anchors]).toEqual([[[50, 0], [100, 0]], undefined])
    // The line that stays grows: the end it still has is held, the other let go.
    const grown = after(holding(line('a', 0, 100, 2), line('b', 60, 200, 1), measuring(0, 100, 'a')))
    expect([measured(grown), grown.anchors]).toEqual([[[0, 0], [100, 0]], { from: { elementId: 'a', grip: 'vertex-0' } }])
  })

  it('uses the tolerance for places and lengths, not for width, opacity or turn', () => {
    const at = (name: string, extra: object) => ({ ...createRectangleElement({ id: id(name), x: 0, y: 0, width: 50, height: 20, order: 1 }), ...extra })
    const style = at('r', {}).style
    for (const other of [{ style: { ...style, strokeWidth: style.strokeWidth + 1 } }, { opacity: 0.5 }, { rotation: 2 }]) {
      const two = holding(at('a', {}), at('b', other))
      expect(findOverkill(two, { tolerance: 5 }).document).toBe(two)
    }
    expect(findOverkill(holding(at('a', {}), at('b', { x: 4, width: 53 })), { tolerance: 5 }).duplicates).toHaveLength(1)
    const thick = holding(line('a', 0, 10, 1), line('b', 0, 10, 2, { style: { strokeWidth: 2 } }))
    expect(findOverkill(thick, { tolerance: 5 }).document).toBe(thick)
  })

  it('joins lines side by side within the tolerance, wherever they lie, and steep ones either way', () => {
    const across = (name: string, from: [number, number], to: [number, number], order: number) =>
      createLineElement({ id: id(name), start: { x: from[0], y: from[1] }, end: { x: to[0], y: to[1] }, order })
    // Either side of where squares and hundredths begin.
    for (const y of [0, 255.999, 1023.9, 100000]) {
      const near = holding(across('a', [0, y], [100, y], 1), across('b', [50, y + 0.3], [180, y + 0.3], 2))
      expect(findOverkill(near, { tolerance: 1 }).merged).toEqual(['a'])
      expect(findOverkill(near).document).toBe(near)
    }
    const upright = holding(across('a', [5, 0], [5 + 1e-9, 100], 1), across('b', [5 + 1e-9, 40], [5, 160], 2))
    expect(findOverkill(upright).merged).toEqual(['a'])
    // A short line far along a long one, and not one that only crosses it.
    const long = holding(across('a', [0, 0], [100000, 100], 1), across('b', [90000, 90], [90010, 90.01], 2), across('c', [500, -10], [500, 10], 3))
    // The one on top stays, stretched to cover the other.
    expect(findOverkill(long).merged).toEqual(['a'])
  })

  it('looks through twenty thousand lines on one line quickly', () => {
    const many = holding(...Array.from({ length: 20000 }, (_, index) => line(`l${index}`, index * 10, index * 10 + 12, index)))
    const started = performance.now()
    expect(findOverkill(many).merged).toHaveLength(19999)
    expect(performance.now() - started).toBeLessThan(1500)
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

  it('takes an unused layer without the block that is called alike', () => {
    const twin = { ...outer, id: 'empty' }
    const same: EditorDocument = { ...document, elements: [createInsertElement(twin, { id: id('o'), at: { x: 0, y: 0 } }, [inner, twin])], blocks: [inner, twin] }
    expect(purge(same, 'kept').blocks!.map((block) => block.id)).toEqual(['inner', 'empty'])
    expect(purge(same, 'kept').layers!.map((layer) => layer.id)).not.toContain('empty')
  })
})
