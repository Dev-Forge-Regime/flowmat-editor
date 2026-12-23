import { describe, expect, it } from 'vitest'
import { rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { toDxf } from '../dxf/DxfExport'
import { findTopmostElementAtPoint } from '../geometry/HitTest'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { toSvgRenderNodes } from '../renderer/svg/SvgRenderer'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { createBlock, createInsertElement, explodeInsert, findBlockCycle, getDrawnElements, getInsertionPoint, makeBlock, setAttributes } from './Block'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { InsertElement } from './EditorElement'
import { toElementId } from './ElementId'

const id = toElementId
const at = (x: number, y: number) => ({ x, y })
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0
const rect = createRectangleElement({ id: id('r'), x: 100, y: 100, width: 40, height: 20 })
const line = createLineElement({ id: id('l'), start: at(100, 110), end: at(140, 110) })
const block = createBlock({ id: 'desk', name: 'Desk', base: at(100, 120), elements: [rect, line] })
const documentWith = (...inserts: InsertElement[]): EditorDocument => ({
  ...createEmptyEditorDocument(), blocks: [block], elements: inserts,
})
const insert = createInsertElement(block, { id: id('i'), at: at(500, 300) })

describe('block definitions', () => {
  it('start their contents at the origin, the base with them', () => {
    expect(block.base).toEqual(at(0, 20))
    expect(block.elements[0]).toMatchObject({ x: 0, y: 0 })
  })

  it('places an insert so that the base lands on the point, however turned or scaled', () => {
    expect(insert).toMatchObject({ x: 500, y: 280, width: 40, height: 20, scale: 1 })
    for (const [scale, rotation] of [[1, 90], [2.5, 37], [0.1, 200]]) {
      const placed = createInsertElement(block, { id: id('i'), at: at(7, 9), scale, rotation })
      const point = getInsertionPoint(placed, block)
      expect([round(point.x), round(point.y)]).toEqual([7, 9])
    }
  })

  it('opens an insert where it stands', () => {
    const doubled = createInsertElement(block, { id: id('i'), at: at(0, 0), scale: 2, rotation: 90 })
    const drawn = getDrawnElements(documentWith(doubled))
    expect(drawn.map((element) => [element.type, element.id])).toEqual([['rectangle', 'i'], ['line', 'i']])
    // Twice 40 by 20, turned a quarter about the base.
    const svg = toSvgDocument(documentWith(doubled), { padding: 0 })
    const [x, y, width, height] = svg.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number)
    expect([width, height]).toEqual([41, 81])
    expect([x, y]).toEqual([-0.5, -0.5])
  })

  it('follows rotate and scale as one element', () => {
    const [turned] = rotateElementsAbout([insert], at(500, 300), 90) as InsertElement[]
    const [bigger] = scaleElementsAbout([insert], at(500, 300), 3) as InsertElement[]
    for (const changed of [turned, bigger]) {
      const point = getInsertionPoint(changed, block)
      expect([round(point.x), round(point.y)]).toEqual([500, 300])
    }
    expect(bigger.scale).toBe(3)
  })

  it('draws under one id with unique node keys, and is hit and snapped to', () => {
    const nodes = toSvgRenderNodes([insert], undefined, [block])
    expect(new Set(nodes.map((node) => node.id)).size).toBe(2)
    expect(nodes.every((node) => node.element.id === 'i')).toBe(true)
    expect(findTopmostElementAtPoint([insert], at(520, 290))?.id).toBe('i')
    const snap = findObjectSnap(getDrawnElements(documentWith(insert)), at(540, 290), { radius: 2, kinds: ['endpoint'] })
    expect(snap?.point).toEqual(at(540, 290))
  })

  it('draws a crossed box for a block that is missing', () => {
    const lost = { ...insert, blockId: 'gone' }
    expect(toSvgRenderNodes([lost], undefined, [block]).map((node) => node.element.type)).toEqual(['rectangle', 'line', 'line'])
    expect(() => deserializeEditorDocument(serializeEditorDocument(documentWith(lost)))).not.toThrow()
  })

  it('takes the insert layer for inner elements that follow their layer', () => {
    const follows = { ...block, elements: [{ ...block.elements[0], byLayer: { color: true } }] }
    const layers = [{ id: 'red', name: 'Red', visible: true, locked: false, color: '#ff0000' }]
    const doc = { ...documentWith({ ...insert, layerId: 'red' }), blocks: [follows], layers }
    expect(toSvgDocument(doc)).toContain('stroke="#ff0000"')
    expect(toSvgDocument({ ...doc, layers: [{ ...layers[0], visible: false }] })).not.toContain('<rect')
  })

  it('nests, and refuses loops', () => {
    const outer = createBlock(
      { id: 'room', name: 'Room', base: at(0, 0), elements: [createInsertElement(block, { id: id('a'), at: at(0, 20) })] },
      [block],
    )
    const doc = { ...documentWith(createInsertElement(outer, { id: id('o'), at: at(10, 10) }, [block, outer])), blocks: [block, outer] }
    expect(getDrawnElements(doc)).toHaveLength(2)
    expect(findBlockCycle(doc.blocks)).toBeNull()

    const loop = { ...block, elements: [{ ...insert, blockId: 'desk' }] }
    expect(findBlockCycle([loop])).toBe('desk')
    // Even a document held in memory with a loop draws without running away.
    expect(getDrawnElements({ ...documentWith(insert), blocks: [loop] })).toEqual([])
    expect(() => serializeEditorDocument({ ...documentWith(insert), blocks: [loop] })).toThrow('holds itself')
  })

  it('round-trips with attributes as format 2 and checks them', () => {
    const tagged = { ...insert, attributes: { number: 'M-101', note: '' } }
    const written = serializeEditorDocument(documentWith(tagged))
    expect(JSON.parse(written).schemaVersion).toBe(2)
    const read = deserializeEditorDocument(written)
    expect(read.elements[0]).toEqual(tagged)
    expect(read.blocks).toEqual([block])
    expect(() => deserializeEditorDocument(written.replace('"M-101"', '101'))).toThrow('number')
    expect(() => deserializeEditorDocument(written.replace('"scale":1', '"scale":0'))).toThrow('scale')
  })

  it('is made from elements and taken apart again', () => {
    const doc: EditorDocument = { ...createEmptyEditorDocument(), elements: [rect, line] }
    const made = makeBlock(doc, [rect.id, line.id], 'Desk', at(100, 120))!
    expect(made.document.elements).toHaveLength(1)
    expect(made.document.elements[0]).toMatchObject({ type: 'insert', x: 100, y: 100, width: 40, height: 20 })
    const apart = explodeInsert(made.document, made.insertId)!
    expect(apart.ids).toHaveLength(2)
    expect(apart.document.elements.map((element) => [element.type, element.x, element.y])).toEqual([
      ['rectangle', 100, 100],
      ['line', 100, 110],
    ])
    expect(makeBlock(doc, [], 'x', at(0, 0))).toBeNull()
    expect(explodeInsert(doc, rect.id)).toBeNull()
  })

  it('sets and clears attributes', () => {
    const tagged = setAttributes(documentWith(insert), id('i'), { number: 'P-1' })
    expect(tagged.elements[0]).toMatchObject({ attributes: { number: 'P-1' } })
    expect(setAttributes(tagged, id('i'), {}).elements[0]).not.toHaveProperty('attributes')
  })

  it('is written to DXF as what it draws, and says so', () => {
    const { dxf, notes } = toDxf(documentWith(insert), { version: 'R12' })
    expect(dxf).toContain('POLYLINE')
    expect(notes).toEqual([{ id: 'i', reason: 'block-exploded' }])
  })
})
