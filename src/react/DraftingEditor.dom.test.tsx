// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRectangleElement } from '../elements/RectangleElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import { createLayer } from '../model/EditorLayer'
import { toElementId } from '../model/ElementId'
import { DraftingEditor, type DraftingEditorProps } from './DraftingEditor'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const drawing: EditorDocument = {
  ...createEmptyEditorDocument(),
  layers: [createLayer({ id: 'walls', name: 'Walls' })],
  elements: [createRectangleElement({ id: toElementId('r'), x: 100, y: 100, width: 100, height: 100, layerId: 'walls' })],
}

let root: Root | undefined
let host: HTMLElement

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
})

function show(props: Partial<DraftingEditorProps> = {}) {
  const onChange = vi.fn()
  if (!host?.isConnected) {
    host = window.document.body.appendChild(window.document.createElement('div'))
    root = createRoot(host)
  }
  const again = (next: Partial<DraftingEditorProps>) =>
    act(() => root!.render(createElement(DraftingEditor, { document: drawing, onChange, ...next })))
  again(props)
  return { onChange, again }
}

const all = <T extends Element>(selector: string) => [...host.querySelectorAll<T>(selector)]
const button = (name: string) => all<HTMLButtonElement>('button').find((entry) => entry.textContent === name)
const click = (element: Element) => act(() => (element as HTMLElement).click())
const key = (name: string, extra: KeyboardEventInit = {}) =>
  act(() => void host.querySelector('.flowmat-drafting')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, ...extra })))

// jsdom lays nothing out: given the default surface's own size, client coordinates are the canvas's.
Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 800)

/** A press and release on the drawing. */
function point(x: number, y: number) {
  const surface = host.querySelector('svg.flowmat-editor-surface')!
  for (const type of ['pointerdown', 'pointerup']) {
    act(() => void surface.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true })))
  }
}

async function open(source: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
  const file = { size: source.length, arrayBuffer: async () => new TextEncoder().encode(source).buffer }
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}
const DXF = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '11', '5', '0', 'ENDSEC', '0', 'EOF'].join('\n')
const said = () => host.querySelector('output')!.textContent

describe('a read-only editor', () => {
  it('has no way to draw, edit, undo or open a file', () => {
    show({ readOnly: true })
    for (const name of ['Line', 'Move', 'Erase', 'Undo', 'Linear dimension', 'Insert block']) expect(button(name)).toBeUndefined()
    for (const name of ['Select', 'Measure', 'Zoom extents', 'Layers', 'Print']) expect(button(name)).toBeDefined()
    expect(all('input[type="file"]')).toEqual([])
    expect(all('input:not([type="checkbox"])')).toEqual([])
  })

  it('selects, measures, moves the view and shows layers without ever calling onChange', () => {
    const { onChange } = show({ readOnly: true })
    point(100, 150)
    expect(said()).toContain('Length 400')
    for (const name of ['Delete', 'Backspace', 'Enter', 'a', '+', '-', 'Home', 'ArrowLeft', 'Escape']) key(name)
    key('z', { ctrlKey: true })
    key('y', { ctrlKey: true })
    click(button('Measure')!)
    point(0, 0)
    point(30, 40)
    click(button('Zoom in')!)
    click(button('Layers')!)
    expect(all('.flowmat-drafting-blocks')).toEqual([])
    expect(button('Add layer')).toBeUndefined()
    expect(all<HTMLInputElement>('input[aria-label="Name: Walls"]')[0].disabled).toBe(true)
    expect(button('Remove')!.disabled).toBe(true)
    click(all('input[aria-label="Visible: Walls"]')[0])
    expect(all('[data-element-id="r"]')).toEqual([])
    click(all('input[aria-label="Visible: Walls"]')[0])
    expect(all('[data-element-id="r"]')).toHaveLength(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('stops a tool that was on when it turns read-only', () => {
    const { onChange, again } = show()
    click(button('Line')!)
    point(0, 0)
    again({ readOnly: true })
    point(50, 50)
    point(60, 60)
    key('Delete')
    expect(onChange).not.toHaveBeenCalled()
    expect(button('Select')!.getAttribute('aria-pressed')).toBe('true')
  })

  it('does not call onChange for the view alone when editing either', () => {
    const { onChange } = show()
    click(button('Zoom in')!)
    key('ArrowLeft')
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('opening a DXF file', () => {
  it('replaces the drawing at once when the host does not ask to', async () => {
    const { onChange } = show()
    await open(DXF)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].elements).toHaveLength(1)
  })

  it('asks the host, and keeps the drawing when told no', async () => {
    const onImport = vi.fn(async () => false)
    const { onChange } = show({ onImport })
    await open(DXF)
    expect(onImport).toHaveBeenCalledWith(expect.objectContaining({ blockBytes: 0, skipped: {}, approximated: {} }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('replaces it when told yes', async () => {
    const { onChange } = show({ onImport: () => true })
    await open(DXF)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('says why a file could not be read, in the host’s words if it has them', async () => {
    const { again } = show()
    await open('nonsense\nfile')
    expect(said()).toBe('Could not open the file: Not a DXF file, or a broken one: line 1.')
    again({ labels: { 'open-failed': '열지 못함', 'dxf-not-dxf': '{line}번째 줄이 DXF가 아닙니다.' } })
    await open('nonsense\nfile')
    expect(said()).toBe('열지 못함: 1번째 줄이 DXF가 아닙니다.')
  })
})
