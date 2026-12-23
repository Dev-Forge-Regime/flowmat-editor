import { describe, expect, it } from 'vitest'
import { toCanvasPoint } from '../geometry/Placement'
import { toDxf } from '../dxf/DxfExport'
import { decodeDxf, fromDxf } from '../dxf/DxfImport'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import {
  createInsertElement, explodeInsert, explodeInserts, pickElement, placeAttributes, setAttributeDefinitions, toBlockPoint,
} from './Block'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { createSymbolBlock } from './Symbols'

const id = toElementId
const pump = {
  ...createSymbolBlock('pump', 'mm'),
  attributeDefinitions: [
    { tag: 'TAG', prompt: '설비 번호', default: 'P-000', at: { x: 0, y: 800 }, fontSize: 100, visible: true },
    { tag: 'MAKER', default: 'acme', at: { x: 0, y: 950 }, fontSize: 100, visible: false },
  ],
}
const insert = (more: object = {}) =>
  createInsertElement(pump, { id: id('i'), at: { x: 1000, y: 1000 }, order: 1, attributes: { TAG: 'P-101' }, ...more })
const document = (...inserts: ReturnType<typeof insert>[]): EditorDocument => ({
  ...createEmptyEditorDocument(), units: 'mm', blocks: [pump], elements: inserts,
})
const words = (doc: EditorDocument) =>
  explodeInserts(doc.elements, doc.blocks).flatMap((element) => (element.type === 'text' ? [element.text] : []))

describe('attribute definitions', () => {
  it('show each insert’s value, else the default, unless hidden', () => {
    const doc = document(insert(), insert({ attributes: undefined }), insert({ attributes: { TAG: '' } }))
    expect(words(doc)).toEqual(['P-101', 'P-000'])
    expect(toSvgDocument(doc)).toContain('>P-101</text>')
  })

  it('follow the insert as it is turned, scaled and mirrored, and stay readable', () => {
    for (const more of [{}, { rotation: 90 }, { scale: 2 }, { mirrored: true }, { mirrored: true, rotation: 30 }]) {
      const placed = insert(more)
      const [text] = placeAttributes(placed, pump)
      expect(text.style.fontSize).toBeCloseTo(100 * placed.scale)
      expect(text.rotation % 360 === 0 || more.rotation !== undefined).toBe(true)
      // The definition's point is found again from where it shows.
      const middle = toCanvasPoint(text)({ x: text.width / 2, y: text.style.fontSize })
      const back = toBlockPoint(placed, middle)
      expect(back.y).toBeCloseTo(pump.attributeDefinitions[0].at.y)
    }
  })

  it('are picked as their insert, take its layer colour, and stay as text when exploded', () => {
    const layer = createLayer({ id: 'w', name: 'W', color: '#ff0000' })
    const doc = { ...document(insert({ layerId: 'w' })), layers: [layer] }
    const [shown] = placeAttributes(doc.elements[0] as ReturnType<typeof insert>, pump)
    expect(pickElement(doc, toCanvasPoint(shown)({ x: 50, y: 50 }), 1)?.id).toBe('i')
    expect(explodeInserts(doc.elements, doc.blocks, doc.layers).find((element) => element.type === 'text')).toMatchObject({
      style: { color: '#ff0000' },
    })
    const apart = explodeInsert(doc, id('i'))!.document
    expect(apart.elements.filter((element) => element.type === 'text')).toMatchObject([{ text: 'P-101', layerId: 'w' }])
  })

  it('are saved, read back, and refused when broken', () => {
    const doc = document(insert())
    expect(deserializeEditorDocument(serializeEditorDocument(doc)).blocks).toEqual(doc.blocks)
    expect(setAttributeDefinitions(doc, pump.id, []).blocks![0]).not.toHaveProperty('attributeDefinitions')
    for (const broken of [{ tag: '' }, { fontSize: 0 }, { visible: 'yes' }, { default: 3 }]) {
      const bad = setAttributeDefinitions(doc, pump.id, [{ ...pump.attributeDefinitions[0], ...(broken as object) }])
      expect(() => serializeEditorDocument(bad)).toThrow()
    }
    const twice = setAttributeDefinitions(doc, pump.id, [pump.attributeDefinitions[0], pump.attributeDefinitions[0]])
    expect(() => serializeEditorDocument(twice)).toThrow('once each')
  })

  it('go through DXF as ATTDEF and ATTRIB', () => {
    const doc = document(insert({ rotation: 30 }))
    const written = toDxf(doc)
    expect(written.dxf.match(/\r\nATTDEF\r\n/g)).toHaveLength(2)
    expect(written.dxf.match(/\r\nATTRIB\r\n/g)).toHaveLength(2)
    const read = fromDxf(decodeDxf(new TextEncoder().encode(written.dxf)))
    expect(read.skipped).toEqual({})
    const [block] = read.document.blocks!
    expect(block.attributeDefinitions).toMatchObject([
      { tag: 'TAG', prompt: '설비 번호', default: 'P-000', visible: true },
      { tag: 'MAKER', default: 'acme', visible: false },
    ])
    for (const [index, definition] of block.attributeDefinitions!.entries()) {
      // Where it was from the base point.
      expect(definition.at.x - block.base.x).toBeCloseTo(pump.attributeDefinitions[index].at.x - pump.base.x, 4)
      expect(definition.at.y - block.base.y).toBeCloseTo(pump.attributeDefinitions[index].at.y - pump.base.y, 4)
      expect(definition.fontSize).toBeCloseTo(100, 4)
    }
    expect(read.document.elements[0]).toMatchObject({ attributes: { TAG: 'P-101', MAKER: 'acme' } })
    expect(words(read.document)).toEqual(['P-101'])
  })
})
