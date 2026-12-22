import { describe, expect, it } from 'vitest'
import { createPolygonElement } from '../elements/PolygonElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { getElementPath } from '../edit/Path'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { EditorElement } from './EditorElement'
import { applyLayers, setLineStyle } from './EditorLayer'
import { toElementId } from './ElementId'

const rect = createRectangleElement({ id: toElementId('r'), x: 0, y: 0, width: 10, height: 10 })
const doc = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements })

describe('open polygons', () => {
  const open = createPolygonElement({
    id: toElementId('p'), closed: false, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
  })

  it('are drawn, measured and snapped as open', () => {
    expect(toSvgDocument(doc(open))).toContain('<polyline ')
    expect(toSvgDocument(doc({ ...open, closed: true }))).toContain('<polygon ')
    expect(getElementPath(open)!.closed).toBe(false)
    // No middle on the side that is not there.
    expect(findObjectSnap([open], { x: 5, y: 5 }, { radius: 1, kinds: ['midpoint'] })).toBeNull()
  })
})

describe('line types and widths', () => {
  it('draws millimetre widths and dash-dot lines', () => {
    const svg = toSvgDocument(doc({ ...rect, style: { ...rect.style, strokeStyle: 'dashdot', lineWeight: 25.4 / 96 * 4 } }))
    expect(svg).toContain('stroke-dasharray="12 4 2 4"')
    expect(svg).toContain('stroke-width="4"')
  })

  it('sets them on a selection, taking them away from the layer', () => {
    const layered = { ...rect, layerId: 'a', byLayer: { color: true, lineType: true, lineWeight: true } }
    const changed = setLineStyle(doc(layered), [rect.id], { lineType: 'dashdot', lineWeight: 0.5 })
    expect(changed.elements[0]).toMatchObject({ style: { strokeStyle: 'dashdot', lineWeight: 0.5 }, byLayer: { color: true } })
    expect(changed.elements[0].byLayer).not.toHaveProperty('lineType')
    expect(setLineStyle(changed, [rect.id], { lineWeight: null }).elements[0]).not.toHaveProperty('style.lineWeight')
  })

  it('lets a layer width replace an element width that follows the layer', () => {
    const element = { ...rect, layerId: 'a', byLayer: { lineWeight: true }, style: { ...rect.style, lineWeight: 2 } }
    const layers = [{ id: 'a', name: 'A', visible: true, locked: false, lineWeight: 0.5 }]
    expect(applyLayers([element], layers)[0]).toMatchObject({ style: { lineWeight: 0.5 } })
  })

  it('round-trips them as format 2 and checks them', () => {
    for (const style of [{ lineWeight: 0.5 }, { strokeStyle: 'dashdot' as const }]) {
      const written = serializeEditorDocument(doc({ ...rect, style: { ...rect.style, ...style } }))
      expect(JSON.parse(written).schemaVersion).toBe(2)
      expect(deserializeEditorDocument(written).elements[0]).toMatchObject({ style })
    }
    const bad = serializeEditorDocument(doc({ ...rect, style: { ...rect.style, lineWeight: 1 } })).replace('"lineWeight":1', '"lineWeight":-1')
    expect(() => deserializeEditorDocument(bad)).toThrow('lineWeight')
  })
})
