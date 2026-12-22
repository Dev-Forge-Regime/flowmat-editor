import { SaxesParser } from 'saxes'
import { describe, expect, it } from 'vitest'
import { createPolylineElement } from '../../elements/PolylineElement'
import { createRectangleElement } from '../../elements/RectangleElement'
import { createEmptyEditorDocument } from '../../model/EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from '../../model/EditorDocumentSerializer'
import type { EditorElement, Hatch } from '../../model/EditorElement'
import { toElementId } from '../../model/ElementId'
import { toSvgDocument } from './SvgExport'
import { getSvgElementShape } from './SvgShapes'

const hatch: Hatch = { pattern: 'lines', angle: 45, spacing: 8 }
const rect = createRectangleElement({ id: toElementId('r'), x: 0, y: 0, width: 40, height: 20, style: { hatch } })
const doc = (...elements: EditorElement[]) => ({ ...createEmptyEditorDocument(), elements })
const parse = (source: string) => new SaxesParser({ xmlns: true }).write(source).close()

describe('hatch', () => {
  it('draws the fill, the hatch and the outline in that order', () => {
    const [defs, fill, lines, outline] = getSvgElementShape(rect)!.children!
    expect(defs.tag).toBe('defs')
    expect(fill.attrs).toMatchObject({ fill: '#ffffff', stroke: 'none' })
    expect(lines.attrs.fill).toBe(`url(#${defs.children![0].attrs.id})`)
    expect(outline.attrs).toMatchObject({ fill: 'none', stroke: '#111827' })
  })

  it('applies the opacity once', () => {
    const shape = getSvgElementShape({ ...rect, style: { ...rect.style, opacity: 0.5 } })!
    expect(shape.attrs.opacity).toBe(0.5)
    expect(shape.children!.slice(1).map((layer) => layer.attrs.opacity)).toEqual([undefined, undefined, undefined])
  })

  it('takes the stroke colour unless it has its own', () => {
    const color = (value: Hatch) =>
      getSvgElementShape({ ...rect, style: { ...rect.style, hatch: value } })!.children![0].children![0].children![0].attrs.stroke
    expect(color(hatch)).toBe('#111827')
    expect(color({ ...hatch, color: '#f00' })).toBe('#f00')
  })

  it('leaves open polylines and bad spacing plain', () => {
    const open = createPolylineElement({ id: toElementId('p'), points: [{ x: 0, y: 0 }, { x: 9, y: 9 }], style: { hatch } })
    expect(getSvgElementShape(open)!.tag).toBe('path')
    expect(getSvgElementShape({ ...rect, style: { ...rect.style, hatch: { ...hatch, spacing: Number.NaN } } })!.tag).toBe('rect')
  })

  it('writes ids under the prefix, escaped, in well-formed XML', () => {
    const hostile = { ...rect, style: { ...rect.style, hatch: { ...hatch, color: '"/><script>' } } }
    const svg = toSvgDocument(doc(rect, hostile), { idPrefix: '1x-' })
    parse(svg)
    expect(svg).not.toContain('<script')
    const ids = [...svg.matchAll(/<pattern id="([^"]+)"/g)].map((match) => match[1])
    const used = [...svg.matchAll(/fill="url\(#([^)]+)\)"/g)].map((match) => match[1])
    expect(ids).toEqual(used)
    expect(ids.every((value) => value.startsWith('_1x-flowmat-editor-hatch-'))).toBe(true)
  })

  it('round-trips as format 2 and is checked on reading', () => {
    const written = serializeEditorDocument(doc(rect))
    expect(JSON.parse(written).schemaVersion).toBe(2)
    expect(deserializeEditorDocument(written).elements[0]).toEqual(rect)
    expect(() => deserializeEditorDocument(written.replace('"spacing":8', '"spacing":0'))).toThrow('spacing')
    expect(() => deserializeEditorDocument(written.replace('"lines"', '"dots"'))).toThrow('hatch pattern')
  })
})
