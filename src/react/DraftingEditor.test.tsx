import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { DraftingEditor } from './DraftingEditor'

describe('DraftingEditor', () => {
  const markup = (labels?: Record<string, string>) =>
    renderToStaticMarkup(createElement(DraftingEditor, { document: createEmptyEditorDocument(), onChange: () => {}, labels }))

  it('renders its tools, with the select tool on and nothing to undo', () => {
    const html = markup()
    for (const name of ['Line', 'Trim', 'Fillet', 'Linear dimension', 'Erase']) expect(html).toContain(`>${name}</button>`)
    expect(html).toContain('aria-pressed="true">Select</button>')
    expect(html).toMatch(/disabled="">Undo/)
  })

  it('takes other labels', () => {
    expect(markup({ line: '선' })).toContain('>선</button>')
  })
})
