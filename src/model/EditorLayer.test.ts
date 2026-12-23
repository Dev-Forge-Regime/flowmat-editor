import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createFreehandElement } from '../elements/FreehandElement'
import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { moveLineEndpoint } from '../geometry/Transform'
import { recomputeBoundLines } from './ConnectorSync'
import { createEmptyEditorDocument, insertElement, withCamera } from './EditorDocument'
import { mergeEditorDocumentsById } from './EditorDocumentMerge'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import { addLayer, applyLayers, createLayer, getElementLayer, removeLayer, setElementLayer, updateLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { findTopmostElementAtPoint } from '../geometry/HitTest'
import { findElementsInBox } from '../selection/SelectionManager'
import { toSvgRenderNodes } from '../renderer/svg/SvgRenderer'
import { toSvgDocument } from '../renderer/svg/SvgExport'

const id = toElementId
const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 10, height: 10, layerId: 'walls' })
const walls = createLayer({ id: 'walls', name: 'Walls', color: '#ff0000', lineType: 'dashed', lineWeight: 0.5 })
const drawing = () => insertElement(addLayer(createEmptyEditorDocument(), walls), rect)

/** A document as 0.2.0 wrote it: no units, layers or layer fields. */
const OLD_DOCUMENT = JSON.stringify({
  schemaVersion: 1,
  elements: [
    {
      id: 'r', type: 'rectangle', x: 1, y: 2, width: 3, height: 4, rotation: 0, opacity: 1, parentId: null,
      locked: false, hidden: false, order: 1, cornerRadius: 0,
      style: { fill: '#fff', stroke: '#000', strokeWidth: 1, strokeStyle: 'solid', opacity: 1 },
    },
  ],
  selectedIds: [],
  camera: { x: 0, y: 0, zoom: 1 },
  nextElementSeq: 2,
})

describe('document format', () => {
  it('reads an older document and writes the same content back', () => {
    const doc = deserializeEditorDocument(OLD_DOCUMENT)
    expect(Object.keys(doc)).not.toContain('layers')
    expect(JSON.parse(serializeEditorDocument(doc))).toEqual(JSON.parse(OLD_DOCUMENT))
  })

  it('round-trips units, scale, layers and layer fields', () => {
    const doc = {
      ...setElementLayer(drawing(), [rect.id], 'walls'),
      units: 'mm' as const,
      drawingScale: 100,
      elements: [{ ...rect, byLayer: { color: true } }],
    }
    const read = deserializeEditorDocument(serializeEditorDocument(doc))
    expect(read).toEqual(doc)
  })

  it('writes version 2 only for what a version 1 reader would lose', () => {
    const version = (doc: Parameters<typeof serializeEditorDocument>[0]) => JSON.parse(serializeEditorDocument(doc)).schemaVersion
    const plain = deserializeEditorDocument(OLD_DOCUMENT)
    expect(version(plain)).toBe(1)
    expect(version({ ...plain, layers: [] })).toBe(1)
    expect(version({ ...plain, units: 'mm' })).toBe(2)
    expect(version({ ...plain, drawingScale: 50 })).toBe(2)
    expect(version(addLayer(plain, walls))).toBe(2)
    expect(version({ ...plain, elements: [rect] })).toBe(2)
    const dimension = createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 5, y: 0 }, offset: 2 })
    expect(version({ ...plain, elements: [dimension] })).toBe(2)
  })

  it('reads version 2 into the same shape and goes back to 1 when the new content is gone', () => {
    const read = deserializeEditorDocument(serializeEditorDocument(drawing()))
    expect(read.schemaVersion).toBe(1)
    const stripped = { ...removeLayer(read, 'walls'), elements: [] }
    expect(JSON.parse(serializeEditorDocument(stripped)).schemaVersion).toBe(1)
  })

  it('refuses a newer version', () => {
    const newer = JSON.stringify({ ...JSON.parse(OLD_DOCUMENT), schemaVersion: 5 })
    expect(() => deserializeEditorDocument(newer)).toThrow('Unsupported EditorDocument schemaVersion: 5')
    expect(() => serializeEditorDocument({ ...drawing(), schemaVersion: 5 })).toThrow('schemaVersion')
  })

  it('keeps fields it does not know at every level', () => {
    const source = JSON.parse(OLD_DOCUMENT)
    source.future = { a: 1 }
    source.camera.tilt = 2
    source.elements[0].note = 'keep'
    source.elements[0].style.gradient = ['#000', '#fff']
    source.schemaVersion = 2
    source.layers = [{ ...walls, printable: false }]
    source.elements.push({
      ...source.elements[0], id: 'l', type: 'line', start: { x: 0, y: 0, z: 3 }, end: { x: 3, y: 4 },
      style: { stroke: '#000', strokeWidth: 1, strokeStyle: 'solid', opacity: 1, cap: 'square' },
      startBinding: { elementId: 'r', anchor: 'top', gap: 2 }, endBinding: null,
    })
    const written = JSON.parse(serializeEditorDocument(deserializeEditorDocument(JSON.stringify(source))))
    expect(written).toEqual(source)
  })

  it.each([
    [{ units: 'furlong' }, 'Unsupported units'],
    [{ drawingScale: 0 }, 'drawingScale'],
    [{ layers: [walls, walls] }, 'Duplicate layer id'],
    [{ layers: [{ ...walls, visible: 'yes' }] }, 'visible'],
    [{ layers: [{ ...walls, lineType: 'wavy' }] }, 'Unsupported lineType'],
    [{ layers: [{ ...walls, lineWeight: -1 }] }, 'lineWeight'],
  ])('rejects %o', (change, message) => {
    const source = JSON.stringify({ ...JSON.parse(OLD_DOCUMENT), ...change })
    expect(() => deserializeEditorDocument(source)).toThrow(message)
  })

  it('accepts a layer id that matches no layer', () => {
    const source = JSON.parse(OLD_DOCUMENT)
    source.elements[0].layerId = 'gone'
    const doc = deserializeEditorDocument(JSON.stringify(source))
    expect(getElementLayer(doc, doc.elements[0])).toBeUndefined()
  })
})

describe('layer operations', () => {
  it('adds, changes and finds layers', () => {
    const doc = updateLayer(drawing(), 'walls', { locked: true })
    expect(getElementLayer(doc, doc.elements[0])).toMatchObject({ name: 'Walls', locked: true, visible: true })
    expect(() => addLayer(doc, walls)).toThrow('already exists')
    expect(() => updateLayer(doc, 'nope', {})).toThrow('does not exist')
    expect(() => setElementLayer(doc, [rect.id], 'nope')).toThrow('does not exist')
  })

  it('clears an option set to undefined', () => {
    const doc = updateLayer(drawing(), 'walls', { lineWeight: undefined })
    expect(doc.layers![0]).not.toHaveProperty('lineWeight')
    expect(() => serializeEditorDocument(doc)).not.toThrow()
  })

  it('moves elements off a removed layer without deleting them', () => {
    const doc = addLayer(drawing(), createLayer({ id: 'other', name: 'Other' }))
    expect(removeLayer(doc, 'walls').elements[0].layerId).toBeNull()
    expect(removeLayer(doc, 'walls', 'other').elements[0].layerId).toBe('other')
    expect(() => removeLayer(doc, 'walls', 'walls')).toThrow('being removed')
  })

  it('gives new elements of every kind their layer', () => {
    const points = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 5 }]
    for (const element of [
      createLineElement({ id: id('l'), start: points[0], end: points[1], layerId: 'walls' }),
      createFreehandElement({ id: id('f'), points, layerId: 'walls' }),
      createPolygonElement({ id: id('p'), points, layerId: 'walls' }),
    ]) {
      expect(element.layerId).toBe('walls')
    }
  })
})

describe('edits that rebuild things', () => {
  const line = {
    ...createLineElement({
      id: id('l'), start: { x: 0, y: 0 }, end: { x: 50, y: 0 }, layerId: 'walls',
      endBinding: { elementId: rect.id, anchor: 'left' },
    }),
    note: 'keep',
  }

  it('keep layer and unknown fields on a line', () => {
    expect(moveLineEndpoint(line, 'start', { x: 1, y: 1 })).toMatchObject({ layerId: 'walls', note: 'keep' })
    const synced = recomputeBoundLines(insertElement(drawing(), line), [rect.id])
    expect(synced.elements.find((element) => element.id === line.id)).toMatchObject({ layerId: 'walls', note: 'keep' })
  })

  it('keep document settings through a merge and a camera change', () => {
    const settings = { ...addLayer(createEmptyEditorDocument(), walls), units: 'm' as const, extra: { a: 1 } }
    const plain = insertElement(createEmptyEditorDocument(), rect)
    for (const merged of [
      mergeEditorDocumentsById(plain, settings),
      mergeEditorDocumentsById(settings, plain),
    ]) {
      expect(merged).toMatchObject({ units: 'm', layers: [walls], extra: { a: 1 } })
      expect(merged.elements).toHaveLength(1)
    }
    expect(withCamera(settings, { x: 1, y: 1, zoom: 2 })).toMatchObject({ units: 'm', layers: [walls] })
  })
})

describe('layer behaviour', () => {
  const byLayer = { ...rect, byLayer: { color: true, lineType: true, lineWeight: true } }

  it('takes looks from the layer only where the element asks', () => {
    const [asks, keeps] = applyLayers([byLayer, rect], [walls])
    expect(asks).toMatchObject({ style: { stroke: '#ff0000', strokeStyle: 'dashed', fill: '#ffffff' } })
    expect((asks as typeof rect).style.strokeWidth).toBeCloseTo(1.89, 2)
    expect(keeps).toMatchObject({ style: rect.style })
    expect(byLayer.style).toEqual(rect.style)
  })

  it('leaves hidden layers out of drawing, export, hit testing and selection', () => {
    const layers = [{ ...walls, visible: false }]
    const shown = applyLayers([rect], layers)
    expect(toSvgRenderNodes([rect], layers)).toEqual([])
    expect(toSvgDocument({ ...drawing(), layers })).not.toContain('<rect')
    expect(findTopmostElementAtPoint(shown, { x: 5, y: 5 })).toBeNull()
    expect(findElementsInBox(shown, { x: -1, y: -1, width: 20, height: 20 })).toEqual([])
  })

  it('writes layer looks into the export and locks with the layer', () => {
    const svg = toSvgDocument({ ...drawing(), elements: [byLayer] })
    expect(svg).toContain('stroke="#ff0000"')
    expect(svg).toContain('stroke-dasharray="8 6"')
    expect(applyLayers([rect], [{ ...walls, locked: true }])[0].locked).toBe(true)
  })

  it('changes nothing without layers', () => {
    const elements = [rect]
    expect(applyLayers(elements, undefined)).toBe(elements)
  })
})
