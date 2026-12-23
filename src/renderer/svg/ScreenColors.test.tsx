import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../../elements/DimensionElement'
import { createRectangleElement } from '../../elements/RectangleElement'
import { createTextElement } from '../../elements/TextElement'
import { createEmptyEditorDocument } from '../../model/EditorDocument'
import { toElementId } from '../../model/ElementId'
import { DraftingEditor } from '../../react/DraftingEditor'
import { screenColors } from './ScreenColors'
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
