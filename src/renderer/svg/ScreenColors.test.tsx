import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../../elements/DimensionElement'
import { createRectangleElement } from '../../elements/RectangleElement'
import { createTextElement } from '../../elements/TextElement'
import { createEmptyEditorDocument } from '../../model/EditorDocument'
import { toElementId } from '../../model/ElementId'
import { DraftingEditor } from '../../react/DraftingEditor'
import { contrast, parseColor, screenColors } from './ScreenColors'
import { toSvgDocument } from './SvgExport'
import { toSvgSheet } from './SvgSheet'

const id = toElementId
const document = {
  ...createEmptyEditorDocument(),
  elements: [
    createRectangleElement({ id: id('r'), x: 0, y: 0, width: 10, height: 10 }),
    createRectangleElement({ id: id('c'), x: 20, y: 0, width: 10, height: 10, style: { stroke: '#ff0000', fill: '#dff7ef' } }),
    createTextElement({ id: id('t'), x: 0, y: 30, width: 20, height: 20, text: 'a' }),
    createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, offset: 20 }),
  ],
}

describe('colours on screen', () => {
  it('turns ink and white fills into variables that keep the colour by default', () => {
    expect(screenColors({ stroke: '#111827', fill: '#FFFFFF' })).toEqual({
      stroke: 'var(--flowmat-ink, #111827)',
      fill: 'var(--flowmat-paper, #FFFFFF)',
    })
    expect(screenColors({ fill: '#000000' })).toEqual({ fill: 'var(--flowmat-ink, #000000)' })
  })

  it('leaves other colours and white strokes alone', () => {
    const attrs = { stroke: '#ffffff', fill: '#dff7ef' }
    expect(screenColors(attrs)).toBe(attrs)
  })

  const DARK = 'rgb(11, 17, 32)'
  const stroke = (color: string, background: string) => screenColors({ stroke: color }, 'line', background).stroke

  it('turns dark greys into ink on a dark background', () => {
    for (const grey of ['#1f2937', '#333', '#374151', '#475569']) {
      expect(stroke(grey, DARK)).toBe('var(--flowmat-ink, #e5e7eb)')
      expect(screenColors({ fill: grey }, 'text', DARK).fill).toBe('var(--flowmat-ink, #e5e7eb)')
    }
    // A grey that shows stays, and so does an area's fill.
    expect(stroke('#9ca3af', DARK)).toBe('#9ca3af')
    expect(screenColors({ stroke: '#ff8800', fill: '#1f2937' }, 'rect', DARK).fill).toBe('#1f2937')
  })

  it('makes a dark colour lighter and keeps its hue', () => {
    for (const color of ['#0000ff', '#7f1d1d', '#14532d']) {
      const drawn = parseColor(stroke(color, DARK))!
      expect(contrast(drawn, parseColor(DARK)!)).toBeGreaterThanOrEqual(3)
      const strongest = (rgb: number[]) => rgb.indexOf(Math.max(...rgb))
      expect(strongest(drawn)).toBe(strongest(parseColor(color)!))
    }
    // Arrowheads go with their lines.
    expect(screenColors({ fill: '#0000ff' }, 'polygon', DARK).fill).toBe(stroke('#0000ff', DARK))
  })

  it('turns near-white lines into ink on a light background and leaves the rest', () => {
    const light = 'rgb(255, 255, 255)'
    expect(stroke('#fafafa', light)).toBe('var(--flowmat-ink, #111827)')
    expect(stroke('#ffffff', light)).toBe('var(--flowmat-ink, #111827)')
    for (const color of ['#9ca3af', '#ffff00', '#1f2937']) expect(stroke(color, light)).toBe(color)
    expect(screenColors({ fill: '#f9fafb' }, 'text', light).fill).toBe('#f9fafb')
    expect(stroke('#1f2937', 'rgba(0, 0, 0, 0)')).toBe('#1f2937')
  })

  it('applies on screen, never in exports or prints', () => {
    const screen = renderToStaticMarkup(createElement(DraftingEditor, { document, onChange: () => {}, theme: 'dark' }))
    expect(screen).toContain('class="flowmat-drafting flowmat-drafting--dark"')
    expect(screen).toContain('stroke="var(--flowmat-ink, #111827)"')
    expect(screen).toContain('fill="var(--flowmat-paper, #ffffff)"')
    for (const svg of [toSvgDocument(document), toSvgSheet(document).svg]) {
      expect(svg).not.toContain('--flowmat')
      expect(svg).toContain('#111827')
    }
  })
})
