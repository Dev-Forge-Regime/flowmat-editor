import { SaxesParser } from 'saxes'
import { describe, expect, it } from 'vitest'
import { createLineElement } from '../../elements/LineElement'
import { createRectangleElement } from '../../elements/RectangleElement'
import { createEmptyEditorDocument, type EditorDocument } from '../../model/EditorDocument'
import type { EditorElement } from '../../model/EditorElement'
import { toElementId } from '../../model/ElementId'
import { toPrintHtml, toSvgSheet } from './SvgSheet'

const rect = createRectangleElement({ id: toElementId('r'), x: 0, y: 0, width: 20000, height: 10000, style: { stroke: 'none' } })
const doc = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), units: 'mm', elements })
const parse = (svg: string) => new SaxesParser({ xmlns: true }).write(svg).close()
const placed = (svg: string) => svg.match(/transform="translate\(([^ ]+) ([^)]+)\) scale\(([^)]+)\)"/)!.slice(1).map(Number)

describe('toSvgSheet', () => {
  it('draws at the scale given, centred on the paper', () => {
    const sheet = toSvgSheet(doc(rect), { paper: 'A3', scale: 100 })
    parse(sheet.svg)
    expect(sheet).toMatchObject({ width: 420, height: 297, scale: 100, fits: true })
    expect(sheet.svg).toContain('width="420mm" height="297mm" viewBox="0 0 420 297"')
    const [x, y, k] = placed(sheet.svg)
    expect(k).toBe(0.01)
    // 200 by 100 mm on the paper, in the middle.
    expect([x + 100, y + 50]).toEqual([210, 148.5])
  })

  it('finds the scale that fills the sheet, and says when a scale is too large for it', () => {
    const filled = toSvgSheet(doc(rect), { paper: 'A4' })
    // 297 less 10 mm margins and 4 mm clearance leaves 269 mm for 20 m.
    expect(filled.scale).toBeCloseTo(20000 / 269, 6)
    expect(filled.fits).toBe(true)
    expect(toSvgSheet(doc(rect), { paper: 'A4', scale: 10 }).fits).toBe(false)
    expect(toSvgSheet(doc(), {}).scale).toBe(1)
  })

  it('writes a title block with escaped text', () => {
    const sheet = toSvgSheet(doc(rect), { titleBlock: { title: '<공장>', fields: [['도번', 'A & B']] } })
    parse(sheet.svg)
    expect(sheet.svg).toContain('&lt;공장&gt;')
    expect(sheet.svg).toContain('A &amp; B')
  })

  it('keeps arrowheads and hatch lines their size on paper', () => {
    const line = createLineElement({ id: toElementId('l'), start: { x: 0, y: 0 }, end: { x: 9000, y: 0 }, style: { endArrow: 'arrow' } })
    const hatched = { ...rect, style: { ...rect.style, hatch: { pattern: 'lines' as const, angle: 45, spacing: 500 } } }
    const sheet = toSvgSheet(doc(line, hatched), { paper: 'A3', scale: 100 })
    parse(sheet.svg)
    // One pixel is 25.4 / 96 mm of paper, 100 times that in the drawing.
    const pixel = (25.4 / 96) * 100
    expect(Number(sheet.svg.match(/markerWidth="([^"]+)"/)![1])).toBeCloseTo(6 * pixel, 2)
    expect(sheet.svg).toContain('markerUnits="userSpaceOnUse"')
    expect(Number(sheet.svg.match(/<pattern[^>]+><path[^>]+stroke-width="([^"]+)"/)![1])).toBeCloseTo(2 * pixel, 2)
  })

  it('wraps the sheet in a page of its size', () => {
    const html = toPrintHtml(toSvgSheet(doc(rect), { paper: 'A4', orientation: 'portrait' }), '</title><script>')
    expect(html).toContain('size: 210mm 297mm')
    expect(html).not.toContain('<script>')
  })
})
