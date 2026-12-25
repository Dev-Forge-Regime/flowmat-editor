// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { toDxf } from '../dxf/DxfExport'
import { toSvgLayout } from '../renderer/svg/SvgLayout'
import { createInsertElement, type BlockDefinition } from './Block'
import { findUnused, purge } from './Cleanup'
import { copyElements, pasteClipboard } from './Clipboard'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import { createLayer, removeLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { addLayout, paperSizeOf, removeLayout, type Layout } from './Layout'

const id = toElementId
const line = (name: string, to: number, layerId?: string) =>
  createLineElement({ id: id(name), start: { x: 0, y: 0 }, end: { x: to, y: 0 }, ...(layerId ? { layerId } : null) })
const stamp: BlockDefinition = { id: 'stamp', name: 'Stamp', base: { x: 0, y: 0 }, elements: [line('i', 5, 'ink')] }
const layout: Layout = {
  id: 'l1',
  name: 'A',
  paper: 'A3',
  landscape: true,
  viewports: [{ id: 'v1', x: 10, y: 10, width: 200, height: 150, center: { x: 500, y: 0 }, scale: 10, hiddenLayerIds: ['pipes'] }],
  elements: [createInsertElement(stamp, { id: id('shape-9'), at: { x: 300, y: 250 } }, [stamp]), line('shape-8', 100, 'frame')],
}
const layers = ['ink', 'frame', 'pipes', 'spare'].map((name) => createLayer({ id: name, name }))
const model: EditorDocument = {
  ...createEmptyEditorDocument({ nextElementSeq: 10 }),
  units: 'mm',
  layers,
  blocks: [stamp],
  elements: [line('shape-1', 1000), line('shape-2', 1000, 'pipes')],
}
const drawing = addLayout(model, layout)

describe('layouts', () => {
  it('are saved as version 6 and read back; none and an empty list stay apart', () => {
    const saved = serializeEditorDocument(drawing)
    expect(JSON.parse(saved).schemaVersion).toBe(6)
    expect(deserializeEditorDocument(saved).layouts).toEqual(drawing.layouts)
    const emptied = removeLayout(drawing, 'l1')
    const written = JSON.parse(serializeEditorDocument(emptied))
    expect([written.layouts, written.schemaVersion]).toEqual([[], 2])
    expect(deserializeEditorDocument(JSON.stringify(written)).layouts).toEqual([])
    expect('layouts' in JSON.parse(serializeEditorDocument(model))).toBe(false)
    expect('layouts' in deserializeEditorDocument(serializeEditorDocument(model))).toBe(false)
  })

  it('refuses what cannot be drawn, ids used twice and more than a drawing holds', () => {
    const written = JSON.parse(serializeEditorDocument(drawing))
    const with_ = (change: (layout: any) => void) => {
      const copy = structuredClone(written)
      change(copy.layouts[0])
      return () => deserializeEditorDocument(JSON.stringify(copy))
    }
    expect(with_((entry) => (entry.paper = 'B5'))).toThrow('paper')
    expect(with_((entry) => (entry.paper = { width: 0, height: 10 }))).toThrow('width')
    expect(with_((entry) => (entry.viewports[0].scale = 0))).toThrow('scale')
    expect(with_((entry) => (entry.elements[1].id = 'shape-1'))).toThrow('Duplicate element id')
    expect(with_((entry) => entry.viewports.push(entry.viewports[0]))).toThrow('viewport')
    expect(with_((entry) => (entry.viewports = Array.from({ length: 33 }, (_, n) => ({ ...entry.viewports[0], id: `v${n}` }))))).toThrow('Too many')
    expect(with_((entry) => (entry.paper = { width: 200, height: 100 }))).not.toThrow()
    expect(() => addLayout(drawing, { ...layout, id: 'l2' })).toThrow('already')
  })

  it('count as users of blocks and layers, and follow a removed layer', () => {
    // The block and the frame layer are used on the layout alone.
    const unused = findUnused(drawing)
    expect([unused.blocks, unused.layers.map((layer) => layer.id)]).toEqual([[], ['spare']])
    expect(purge(drawing).blocks).toHaveLength(1)
    const without = removeLayer(removeLayer(drawing, 'frame'), 'pipes')
    expect(without.layouts![0].elements[1].layerId).toBeNull()
    expect(without.layouts![0].viewports[0].hiddenLayerIds).toEqual([])
  })

  it('keep their ids from being given out by a paste, and are left out of DXF with a word', () => {
    const copy = copyElements(drawing, [id('shape-1')])!
    const pasted = pasteClipboard({ ...drawing, nextElementSeq: 8 }, copy, { x: 0, y: 0 })
    expect(pasted.ids).toEqual(['shape-10'])
    expect(toDxf(drawing, { version: 'R12' }).skipped.layouts).toBe(1)
  })

  it('draw each viewport’s piece of the model at its scale, clipped, with the paper’s own elements over', () => {
    expect(paperSizeOf(layout)).toEqual({ width: 420, height: 297 })
    expect(paperSizeOf({ paper: 'A4', landscape: false })).toEqual({ width: 210, height: 297 })
    const sheet = toSvgLayout(drawing, 'l1')!
    expect([sheet.width, sheet.height]).toEqual([420, 297])
    const page = new DOMParser().parseFromString(sheet.svg, 'image/svg+xml')
    expect(page.querySelector('parsererror')).toBeNull()
    // 1:10 in millimetres, the point (500, 0) in the middle of the window at (110, 85).
    expect(page.querySelector('g[clip-path] > g')!.getAttribute('transform')).toBe('translate(60 85) scale(0.1)')
    // The hidden layer's line is not in the window; the model's other one is.
    expect(page.querySelectorAll('g[clip-path] line')).toHaveLength(1)
    expect(sheet.svg.indexOf('clip-path')).toBeLessThan(sheet.svg.lastIndexOf('<line'))
    expect(toSvgLayout(drawing, 'nope')).toBeNull()
    // Two sheets in one page do not cut each other's windows.
    const two = addLayout(drawing, { ...layout, id: 'l2', name: 'B', elements: [] })
    const made = ['l1', 'l2'].flatMap((name) => [...toSvgLayout(two, name)!.svg.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]))
    expect(new Set(made).size).toBe(made.length)
    expect(toSvgLayout(two, 'l1', { idPrefix: 'page2' })!.svg).toContain('url(#page2viewport-0-clip)')
  })
})
