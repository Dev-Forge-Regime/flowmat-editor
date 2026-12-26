import { fromDxf } from '../dxf/DxfImport'
import { toDxf } from '../dxf/DxfExport'
import { serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { createEllipseElement } from '../elements/EllipseElement'
import type { LineElement } from '../model/EditorElement'
import { toCanvasPoint } from '../geometry/Placement'
// @vitest-environment jsdom
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createGroupElement } from '../elements/GroupElement'
import { createTextElement } from '../elements/TextElement'
import { createLineElement } from '../elements/LineElement'
import { createLeaderElement } from '../elements/LeaderElement'
import { createTableElement } from '../elements/TableElement'
import { createInsertElement } from '../model/Block'
import { createSymbolBlock } from '../model/Symbols'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { DimensionElement, TableElement } from '../model/EditorElement'
import { createLayer } from '../model/EditorLayer'
import { toElementId } from '../model/ElementId'
import { ko } from '../locales/ko'
import { DraftingEditor, type DraftingEditorProps, type DraftingHistory } from './DraftingEditor'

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
    // No input line; the grid's spacing is a setting of the view.
    expect(all('.flowmat-drafting-input, textarea')).toEqual([])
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

describe('grips', () => {
  const rect = drawing.elements[0]
  const line = createLineElement({ id: toElementId('l'), start: { x: 300, y: 100 }, end: { x: 500, y: 100 }, layerId: 'walls' })
  const run = createPolylineElement({ id: toElementId('p'), points: [{ x: 300, y: 300 }, { x: 500, y: 300 }, { x: 500, y: 500 }] })
  const two: EditorDocument = { ...drawing, elements: [rect, line, run] }
  const grips = () => all('[data-grip]')
  const pointer = (type: string, x: number, y: number) =>
    act(() => void host.querySelector('svg.flowmat-editor-surface')!.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true })))
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const lineEnd = (document: EditorDocument) => {
    const moved = document.elements[1]
    return moved.type === 'line' ? [moved.x + moved.end.x, moved.y + moved.end.y] : null
  }

  it('drags the end of the selected line, as one change that one undo takes back', () => {
    const { onChange } = show({ document: two })
    expect(grips()).toEqual([])
    point(400, 100)
    expect(grips()).toHaveLength(3)
    pointer('pointerdown', 500, 100)
    pointer('pointermove', 550, 150)
    pointer('pointermove', 600, 200)
    expect(onChange).not.toHaveBeenCalled()
    pointer('pointerup', 600, 200)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(lineEnd(last(onChange))).toEqual([600, 200])
    click(button('Undo')!)
    expect(lineEnd(last(onChange))).toEqual([500, 100])
  })

  it('takes a click, snaps to other shapes, and goes back on Escape', () => {
    const { onChange } = show({ document: two })
    point(400, 100)
    point(500, 100)
    pointer('pointermove', 250, 250)
    key('Escape')
    expect(grips()).toHaveLength(3)
    expect(onChange).not.toHaveBeenCalled()

    point(500, 100)
    // Near the rectangle's corner.
    point(203, 197)
    expect(lineEnd(last(onChange))).toEqual([200, 200])
  })

  it('takes a typed point after a grip chosen by keyboard', () => {
    const { onChange } = show({ document: two })
    point(400, 100)
    const end = host.querySelector('[data-grip="vertex-1"]')!
    expect(end.getAttribute('aria-label')).toBe('Point 2')
    act(() => void end.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    const field = host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    expect(window.document.activeElement).toBe(field)
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '@0,-50')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void field.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    // Typed y grows upwards.
    expect(lineEnd(last(onChange))).toEqual([500, 150])
  })

  it('adds, bends and removes points of a polyline', () => {
    let document = two
    const { onChange, again } = show({ document })
    const step = (act: () => void) => {
      act()
      document = last(onChange)
      again({ document, onChange })
    }
    const vertices = () => {
      const shape = document.elements[2]
      return shape.type === 'polyline' ? shape.points : []
    }
    point(400, 300)
    point(400, 300)
    step(() => click(button('Add point')!))
    expect(vertices()).toHaveLength(4)
    point(350, 300)
    step(() => click(button('Make arc')!))
    expect(vertices()[0].bulge).toBeGreaterThan(0)
    point(500, 500)
    step(() => key('Delete'))
    expect(vertices()).toHaveLength(3)
    expect(document.elements).toHaveLength(3)
  })

  it('shows none on a locked layer, when read-only, or for too many at once', () => {
    const locked = { ...two, layers: [{ ...two.layers![0], locked: true }] }
    const { again } = show({ document: locked })
    point(400, 100)
    expect(grips()).toEqual([])
    again({ document: two, readOnly: true })
    point(400, 100)
    expect(grips()).toEqual([])

    const many = Array.from({ length: 200 }, (_, index) =>
      createLineElement({ id: toElementId(`m${index}`), start: { x: 0, y: index * 4 }, end: { x: 100, y: index * 4 } }),
    )
    again({ document: { ...drawing, elements: many } })
    // A window from right to left takes all it crosses.
    pointer('pointerdown', 900, 900)
    pointer('pointermove', 50, -10)
    pointer('pointerup', 50, -10)
    expect(grips()).toEqual([])
    expect(said()).toContain('Too many grips')
  })

  it('gives the members of a group their own grips, and keeps the group round them', () => {
    const group = createGroupElement({ id: toElementId('g'), x: 100, y: 100, width: 400, height: 100, hidden: true, childIds: [rect.id, line.id] })
    const grouped = { ...two, elements: [{ ...rect, parentId: group.id }, { ...line, parentId: group.id }, run, group] }
    const { onChange } = show({ document: grouped })
    point(400, 100)
    expect(grips()).toHaveLength(9 + 3)
    point(500, 100)
    point(600, 100)
    expect(last(onChange).elements[3]).toMatchObject({ x: 100, width: 500 })
  })
})

describe('lettering and hatching', () => {
  const scaled: EditorDocument = { ...drawing, units: 'mm', drawingScale: 100, layers: [] , elements: [{ ...drawing.elements[0], layerId: null }] }
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const field = (label: string) =>
    all<HTMLLabelElement>('label').find((entry) => entry.textContent?.trim().startsWith(label))!.querySelector('input')!
  const enter = (input: HTMLInputElement, value: string) => {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  }

  function dimension(document: EditorDocument) {
    const shown = show({ document })
    click(button('Linear dimension')!)
    point(100, 200)
    point(200, 200)
    point(150, 260)
    return { ...shown, made: last(shown.onChange) }
  }

  it('letters a new dimension 2.5 mm high on paper, and as before without a scale', () => {
    const height = (document: EditorDocument) => {
      const made = dimension(document).made.elements[1]
      return made.type === 'dimension' ? made.style.fontSize * 0.72 : 0
    }
    expect(height(scaled)).toBeCloseTo(250)
    act(() => root!.unmount())
    host.remove()
    expect(height({ ...scaled, drawingScale: undefined })).toBeCloseTo(14 * 0.72)
  })

  it('sizes a selected dimension in millimetres on paper', () => {
    const { made, again, onChange } = dimension(scaled)
    again({ document: made, onChange })
    click(button('Select')!)
    point(150, 260)
    enter(field('Dimension text on paper'), '5')
    const sized = last(onChange).elements[1]
    expect(sized.type === 'dimension' && sized.style.fontSize).toBeCloseTo(500 / 0.72)
  })

  it('hatches the selected shape, spaced by the scale, and takes it off', () => {
    const { onChange, again } = show({ document: scaled })
    point(100, 150)
    click(button('Apply hatch')!)
    const hatched = last(onChange)
    expect(hatched.elements[0]).toMatchObject({ style: { hatch: { pattern: 'lines', angle: -45, spacing: 300 } } })
    again({ document: hatched, onChange })
    point(100, 150)
    click(button('Remove hatch')!)
    expect(last(onChange).elements[0]).not.toHaveProperty('style.hatch')
  })

  it('takes the input hint and new layer names from labels', () => {
    const { onChange } = show({ labels: { 'input-placeholder': '점 또는 거리' }, layerLabels: { 'new-layer': '도면층 {number}' } })
    expect(host.querySelector('.flowmat-drafting-input input')!.getAttribute('placeholder')).toBe('점 또는 거리')
    click(button('Layers')!)
    click(button('Add layer')!)
    expect(last(onChange).layers!.map((layer) => layer.name)).toEqual(['Walls', '도면층 1'])
  })
})

describe('changes from outside', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const line = createLineElement({ id: toElementId('their'), start: { x: 0, y: 0 }, end: { x: 5, y: 5 } })

  it('makes the host’s own change a step, and keeps steps over someone else’s', () => {
    const historyRef = createRef<DraftingHistory>()
    const { onChange, again } = show({ historyRef })
    act(() => historyRef.current!.commit({ ...drawing, units: 'mm' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const mine = last(onChange)
    again({ historyRef, document: mine, onChange })

    const merged: EditorDocument = { ...mine, elements: [...mine.elements, line] }
    act(() => historyRef.current!.merge(merged))
    again({ historyRef, document: merged, onChange })
    expect(onChange).toHaveBeenCalledTimes(1)
    click(button('Undo')!)
    expect(last(onChange).units).toBeUndefined()
    expect(last(onChange).elements.map((element) => element.id)).toEqual(['r', 'their'])
  })

  it('still forgets the steps for a document it was told nothing about', () => {
    const historyRef = createRef<DraftingHistory>()
    const { onChange, again } = show({ historyRef })
    act(() => historyRef.current!.commit({ ...drawing, units: 'mm' }))
    again({ historyRef, document: { ...drawing }, onChange })
    expect(button('Undo')!.disabled).toBe(true)
  })
})

describe('the command line', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const field = () => host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
  function type(value: string, end: 'Enter' | ' ' = 'Enter') {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
    if (end === ' ') act(() => void field().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })))
    else act(() => void field().form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  }
  const pressed = (name: string) => button(name)!.getAttribute('aria-pressed') === 'true'

  it('draws from typed commands and points alone, and repeats the last command', () => {
    const { onChange, again } = show({ document: drawing })
    type('l', ' ')
    expect(pressed('Line')).toBe(true)
    expect(said()).toBe('Line: Start point')
    type('0,0', ' ')
    type('@100,0')
    again({ document: last(onChange), onChange })
    expect(last(onChange).elements).toHaveLength(2)
    // Ends the run, then the command, then starts it again.
    type('')
    type('')
    expect(pressed('Select')).toBe(true)
    type('', ' ')
    expect(pressed('Line')).toBe(true)
    type('rec')
    expect(pressed('Rectangle')).toBe(true)
  })

  it('takes a command typed in Korean, and says when it knows none', () => {
    show()
    type('채')
    expect(pressed('Copy')).toBe(true)
    type('zzz')
    expect(said()).toBe('Unknown command: zzz')
    expect(field().getAttribute('aria-invalid')).toBe('true')
    // A number that is no use here is not a command.
    key('Escape')
    type('5')
    expect(said()).not.toContain('Unknown')
  })

  it('leaves the words of a text alone', () => {
    const { onChange } = show()
    type('dt')
    type('0,0')
    type('line 채')
    expect(last(onChange).elements[1]).toMatchObject({ type: 'text', text: 'line 채' })
  })

  it('erases what is selected, or asks for it first', () => {
    const { onChange } = show()
    type('e')
    expect(said()).toBe('Select objects, then press Enter')
    point(100, 150)
    key('Enter')
    expect(last(onChange).elements).toEqual([])
  })

  it('moves a letter typed on the drawing to the line, unless it is taken or has a modifier', () => {
    show()
    const drawingArea = host.querySelector<HTMLElement>('.flowmat-drafting')!
    for (const extra of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      key('l', extra)
      expect(window.document.activeElement).not.toBe(field())
    }
    const taken = new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true })
    taken.preventDefault()
    act(() => void drawingArea.dispatchEvent(taken))
    expect(window.document.activeElement).not.toBe(field())
    key('l')
    expect(window.document.activeElement).toBe(field())
  })

  it('can be turned off', () => {
    show({ commandLine: false })
    key('l')
    expect(window.document.activeElement).not.toBe(field())
    type('l')
    expect(pressed('Select')).toBe(true)
    expect(said()).toBe('')
  })
})

describe('continued dimensions', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const base = createDimensionElement({ id: toElementId('d'), kind: 'linear', from: { x: 100, y: 300 }, to: { x: 200, y: 300 }, offset: 40, order: 2 })
  const start: EditorDocument = { ...drawing, elements: [...drawing.elements, base] }
  const offsets = (document: EditorDocument) => document.elements.flatMap((element) => (element.type === 'dimension' ? [Math.round(element.offset)] : []))

  it('are clicked one after another, and count only what is still there after undo', () => {
    let document = start
    const { onChange, again } = show({ document })
    const step = (run: () => void) => {
      run()
      document = last(onChange)
      again({ document, onChange })
    }
    click(button('Baseline dimension')!)
    expect(said()).toBe('Baseline dimension: Next point to measure to (Enter: choose another base)')
    step(() => point(260, 300))
    step(() => point(320, 300))
    expect(offsets(document)).toEqual([40, 55, 70])
    step(() => click(button('Undo')!))
    step(() => point(330, 300))
    expect(offsets(document)).toEqual([40, 55, 70])

    click(button('Continue dimension')!)
    step(() => point(400, 300))
    step(() => point(450, 300))
    const [a, b] = document.elements.slice(-2)
    expect([a.type === 'dimension' && a.from.x + a.x, b.type === 'dimension' && b.from.x + b.x]).toEqual([330, 400])
  })

  it('need a dimension to go on from', () => {
    const { onChange } = show()
    click(button('Continue dimension')!)
    expect(said()).toBe('Make or select a linear, aligned or angular dimension first')
    expect(button('Select')!.getAttribute('aria-pressed')).toBe('true')
    point(300, 300)
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('hatching an area picked inside', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const side = (name: string, x1: number, y1: number, x2: number, y2: number) =>
    createLineElement({ id: toElementId(name), start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })
  const sides = [side('a', 300, 300, 500, 300), side('b', 500, 300, 500, 400), side('c', 500, 400, 300, 400), side('d', 300, 400, 300, 300)]
  const room: EditorDocument = { ...drawing, layers: [createLayer({ id: 'walls', name: 'Walls', color: '#ff0000' })], elements: sides }

  it('adds one closed outline with the hatching and no line of its own', () => {
    const { onChange } = show({ document: room })
    click(button('Hatch area')!)
    expect(said()).toBe('Hatch area: Click inside the area to hatch (Enter to finish)')
    point(400, 350)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(last(onChange).elements[4]).toMatchObject({
      type: 'polyline', closed: true, x: 300, y: 300, width: 200, height: 100,
      style: { stroke: 'none', fill: 'none', hatch: { pattern: 'lines', angle: -45, spacing: 10, color: '#111827' } },
    })
  })

  it('marks the loose ends when the area is open, and changes nothing', () => {
    const { onChange } = show({ document: { ...room, elements: sides.slice(0, 3) } })
    click(button('Hatch area')!)
    point(400, 350)
    expect(onChange).not.toHaveBeenCalled()
    expect(said()).toContain('loose ends')
    expect(all('.flowmat-drafting-open-end')).toHaveLength(2)
  })
})

describe('match properties and align', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const red = createLineElement({ id: toElementId('red'), start: { x: 300, y: 100 }, end: { x: 500, y: 100 }, style: { stroke: '#ff0000' } })
  const plain = createLineElement({ id: toElementId('plain'), start: { x: 300, y: 200 }, end: { x: 400, y: 200 } })
  const two: EditorDocument = { ...drawing, elements: [red, plain] }

  it('gives the selected object’s looks to the one clicked', () => {
    const { onChange } = show({ document: two })
    point(400, 100)
    click(button('Match properties')!)
    expect(said()).toContain('Click what gets them')
    point(350, 200)
    expect(last(onChange).elements[1]).toMatchObject({ y: 200, style: { stroke: '#ff0000' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('moves by one pair of points and Enter', () => {
    const { onChange } = show({ document: two })
    point(350, 200)
    click(button('Align')!)
    point(300, 200)
    point(300, 500)
    key('Enter')
    expect(last(onChange).elements[1]).toMatchObject({ x: 300, y: 500, width: 100 })
  })

  it('turns and, if asked, scales to fit by two pairs', () => {
    const { onChange } = show({ document: two })
    point(350, 200)
    click(button('Align')!)
    for (const [x, y] of [[300, 200], [100, 500], [400, 200], [100, 700]]) point(x, y)
    expect(said()).toContain('Scale to fit?')
    expect(onChange).not.toHaveBeenCalled()
    click(button('Scale to fit')!)
    const moved = last(onChange).elements[1]
    // From (100, 500) straight down to (100, 700): turned a quarter and twice as long, about its box's middle.
    expect([moved.rotation, moved.width, moved.x + moved.width / 2, moved.y + moved.height / 2].map(Math.round)).toEqual([90, 200, 100, 600])
  })
})

describe('keys typed in an empty input line', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const field = () => host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
  const write = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  const enter = () => act(() => void field().form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  const press = (name: string, extra: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })
    act(() => void field().dispatchEvent(event))
    return event.defaultPrevented
  }
  /** Draws a line from the keyboard alone and leaves the focus in the input line. */
  function drawn() {
    const shown = show()
    for (const typed of ['l', '0,0', '@100,0', '', '']) {
      write(typed)
      enter()
      if (shown.onChange.mock.calls.length) shown.again({ document: last(shown.onChange), onChange: shown.onChange })
    }
    field().focus()
    const after = () => {
      shown.again({ document: last(shown.onChange), onChange: shown.onChange })
      return last(shown.onChange).elements.length
    }
    return { ...shown, after }
  }

  it.each([{ ctrlKey: true }, { metaKey: true }])('undo, redo and select all there (%o)', (modifier) => {
    const { after } = drawn()
    expect(press('z', modifier)).toBe(true)
    expect(after()).toBe(1)
    press('y', modifier)
    expect(after()).toBe(2)
    press('z', modifier)
    press('Z', { ...modifier, shiftKey: true })
    expect(after()).toBe(2)
    expect(press('a', modifier)).toBe(true)
    press('Delete')
    expect(after()).toBe(0)
  })

  it('leave the keys to the text while there is some', () => {
    const { onChange } = drawn()
    const calls = onChange.mock.calls.length
    write('lin')
    for (const [name, extra] of [['z', { ctrlKey: true }], ['a', { ctrlKey: true }], ['Delete', {}], ['Backspace', {}]] as const) {
      expect(press(name, extra)).toBe(false)
    }
    // Rubbed out to nothing, one Backspace too many erases nothing.
    write('')
    press('Backspace')
    expect(onChange).toHaveBeenCalledTimes(calls)
  })

  it('takes Backspace as erase when nothing has been typed since Enter, but not held down', () => {
    const { after, onChange } = drawn()
    press('a', { ctrlKey: true })
    const calls = onChange.mock.calls.length
    press('Backspace', { repeat: true })
    expect(onChange).toHaveBeenCalledTimes(calls)
    press('Backspace')
    expect(after()).toBe(0)
  })

  it('leaves other fields alone', () => {
    const { onChange } = show()
    click(button('Polygon')!)
    const sides = all<HTMLLabelElement>('label').find((label) => label.textContent?.startsWith('Sides'))!.querySelector('input')!
    const event = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })
    act(() => void sides.dispatchEvent(event))
    expect(event.defaultPrevented).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('multiline text', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const write = (element: HTMLTextAreaElement | HTMLInputElement, value: string) =>
    act(() => {
      const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const area = () => host.querySelector('textarea')
  const inArea = (name: string, extra: KeyboardEventInit = {}) =>
    act(() => void area()!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })))

  it('takes two corners and the words, and Ctrl+Enter', () => {
    const { onChange } = show()
    click(button('Multiline text')!)
    point(300, 300)
    point(500, 360)
    expect(said()).toContain('Ctrl+Enter')
    write(area()!, 'one\ntwo')
    inArea('Enter')
    expect(onChange).not.toHaveBeenCalled()
    inArea('Enter', { ctrlKey: true })
    expect(last(onChange).elements[1]).toMatchObject({ type: 'text', text: 'one\ntwo', x: 300, y: 300, wrapWidth: 200 })
    expect(area()).toBeNull()
    expect(window.document.activeElement).toBe(host.querySelector('.flowmat-drafting-input input'))
  })

  it('drops them on Escape', () => {
    const { onChange } = show()
    click(button('Multiline text')!)
    point(300, 300)
    point(500, 360)
    write(area()!, 'x')
    area()!.focus()
    inArea('Escape')
    expect(area()).toBeNull()
    expect(window.document.activeElement).toBe(host.querySelector('.flowmat-drafting-input input'))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('leaves the focus on the input line after Escape in a selected text’s box', () => {
    const words = createTextElement({ id: toElementId('w'), x: 300, y: 300, width: 40, height: 18, text: 'old' })
    show({ document: { ...drawing, elements: [words] } })
    point(310, 310)
    area()!.focus()
    inArea('Escape')
    expect(area()).toBeNull()
    expect(window.document.activeElement).toBe(host.querySelector('.flowmat-drafting-input input'))
  })

  it('edits a selected text, and changes nothing when nothing differs', () => {
    const words = createTextElement({ id: toElementId('w'), x: 300, y: 300, width: 40, height: 18, text: 'old' })
    const { onChange } = show({ document: { ...drawing, elements: [words] } })
    point(310, 310)
    click(button('Apply')!)
    expect(onChange).not.toHaveBeenCalled()
    write(area()!, 'new\nlines')
    area()!.focus()
    inArea('Enter', { metaKey: true })
    expect(window.document.activeElement).toBe(host.querySelector('.flowmat-drafting-input input'))
    expect(last(onChange).elements[0]).toMatchObject({ text: 'new\nlines', x: 300, y: 300 })
    expect(last(onChange).elements[0]).not.toHaveProperty('wrapWidth')
  })
})

describe('defining attributes', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const block = createSymbolBlock('pump')
  const placed = createInsertElement(block, { id: toElementId('i'), at: { x: 300, y: 300 } })
  const start: EditorDocument = { ...drawing, blocks: [block], elements: [placed] }
  const field = (label: string) =>
    all<HTMLLabelElement>('label').find((entry) => entry.textContent?.trim().startsWith(label))!.querySelector('input')!
  const write = (input: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

  it('adds one to the block where it is clicked, and the insert shows its value', () => {
    const { onChange, again } = show({ document: start })
    const corner = placed.x + placed.width / 2
    point(corner, placed.y)
    click(button('Blocks and tables')!)
    write(field('Tag'), 'NO')
    write(field('Default'), 'P-1')
    click(button('Place its text')!)
    expect(said()).toContain('Where the attribute text starts')
    point(400, 400)
    const made = last(onChange)
    expect(made.blocks![0].attributeDefinitions).toMatchObject([{ tag: 'NO', default: 'P-1', visible: true }])
    again({ document: made, onChange })
    expect(all('svg text').map((entry) => entry.textContent)).toContain('P-1')
    click(button('Remove from block')!)
    expect(last(onChange).blocks![0]).not.toHaveProperty('attributeDefinitions')
  })
})

describe('the clipboard', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const field = () => host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
  /** What a browser sends for Ctrl+C, X or V, with a clipboard of its own. */
  function send(type: 'copy' | 'cut' | 'paste', data: { text: string }, target: Element = host.querySelector('.flowmat-drafting')!) {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { setData: (_: string, value: string) => (data.text = value), getData: () => data.text },
    })
    act(() => void target.dispatchEvent(event))
    return event.defaultPrevented
  }

  it('copies and pastes where clicked, as one step, with new ids', () => {
    const data = { text: '' }
    const { onChange, again } = show()
    point(100, 150)
    expect(send('copy', data)).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(send('paste', data)).toBe(true)
    expect(said()).toContain('Where to place it')
    point(400, 500)
    expect(onChange).toHaveBeenCalledTimes(1)
    const made = last(onChange)
    expect(made.elements.map((element) => [element.id, element.x, element.y])).toEqual([['r', 100, 100], ['shape-1', 400, 400]])
    again({ document: made, onChange })
    click(button('Undo')!)
    expect(last(onChange).elements).toHaveLength(1)
  })

  it('cuts, but not what is on a locked layer, and drops a paste on Escape', () => {
    const data = { text: '' }
    const { onChange } = show()
    point(100, 150)
    send('cut', data)
    expect(last(onChange).elements).toEqual([])
    send('paste', data)
    key('Escape')
    point(400, 500)
    expect(onChange).toHaveBeenCalledTimes(1)

    act(() => root!.unmount())
    host.remove()
    const locked = show({ document: { ...drawing, layers: [{ ...drawing.layers![0], locked: true }] } })
    key('a', { ctrlKey: true })
    send('cut', { text: '' })
    expect(locked.onChange).not.toHaveBeenCalled()
  })

  it('leaves the keys to text in a field, and pastes only its own from the empty line', () => {
    const data = { text: '' }
    const { onChange } = show()
    point(100, 150)
    field().value = 'abc'
    expect(send('copy', data, field())).toBe(false)
    field().value = ''
    expect(send('copy', data, field())).toBe(true)
    expect(send('paste', { text: '10,20' }, field())).toBe(false)
    expect(send('paste', data, field())).toBe(true)
    key('Escape')
    send('paste', { text: 'just words' })
    expect(said()).toBe('The clipboard holds no drawing that can be pasted')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('copies by a base point, and works without the system’s clipboard from typed commands', async () => {
    const { onChange } = show()
    point(100, 150)
    key('c', { ctrlKey: true, shiftKey: true })
    expect(said()).toContain('Base point')
    point(200, 200)
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'pasteclip')
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      field().form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    point(700, 700)
    expect(last(onChange).elements[1]).toMatchObject({ x: 600, y: 600 })
  })

  it('copies but does not cut or paste when read-only', () => {
    const data = { text: '' }
    const { onChange } = show({ readOnly: true })
    point(100, 150)
    expect(send('copy', data)).toBe(true)
    expect(send('cut', data)).toBe(false)
    expect(send('paste', data)).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('select similar and grid snap', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const line = (name: string, y: number) => createLineElement({ id: toElementId(name), start: { x: 300, y }, end: { x: 500, y } })
  const three: EditorDocument = { ...drawing, elements: [...drawing.elements, line('a', 300), line('b', 400)] }

  it('selects the others like it', () => {
    const { onChange } = show({ document: three })
    point(400, 300)
    click(button('Select similar')!)
    key('Delete')
    expect(last(onChange).elements.map((element) => element.id)).toEqual(['r'])
  })

  it('puts points on the grid when on, with F9 or the box, but object snap first', () => {
    const onGridChange = vi.fn()
    const { onChange } = show({ onGridChange })
    key('F9')
    expect(onGridChange).toHaveBeenLastCalledWith({ snap: true, spacing: 10 })
    click(button('Line')!)
    point(403, 497)
    point(202, 198)
    const made = last(onChange).elements[1]
    expect(made.type === 'line' && [made.x + made.start.x, made.y + made.start.y, made.x + made.end.x, made.y + made.end.y]).toEqual([400, 500, 200, 200])
    key('F9')
    expect(onGridChange).toHaveBeenLastCalledWith({ snap: false, spacing: 10 })
  })

  it('shows what the host says, and leaves the document alone', () => {
    const onGridChange = vi.fn()
    const { onChange } = show({ grid: { snap: true, spacing: 25 }, onGridChange })
    expect(host.querySelector('pattern')!.getAttribute('width')).toBe('25')
    key('F9')
    // The host has not answered, so it stays as given.
    expect(onGridChange).toHaveBeenCalledWith({ snap: false, spacing: 25 })
    expect(host.querySelector('pattern')!.getAttribute('width')).toBe('25')
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('choosing another base while dimensioning', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const dim = (name: string, y: number, order: number) =>
    createDimensionElement({ id: toElementId(name), kind: 'linear', from: { x: 100, y }, to: { x: 200, y }, offset: 40, order })
  const two: EditorDocument = { ...drawing, elements: [dim('low', 600, 1), dim('high', 300, 2)] }

  it('asks on Enter, takes the clicked one by its near end, and ends on a second Enter', () => {
    const { onChange } = show({ document: two })
    click(button('Baseline dimension')!)
    key('Enter')
    expect(said()).toContain('Click a dimension to go on from')
    // On the low one's line, near its second point.
    point(190, 560)
    expect(onChange).not.toHaveBeenCalled()
    point(300, 600)
    const made = last(onChange).elements[2]
    expect(made.type === 'dimension' && [made.x + made.from.x, made.y + made.from.y, made.x + made.to.x]).toEqual([200, 600, 300])
    key('Enter')
    key('Enter')
    expect(button('Select')!.getAttribute('aria-pressed')).toBe('true')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('leaves the base as it was when the click finds none', () => {
    const { onChange } = show({ document: two })
    click(button('Continue dimension')!)
    key('Enter')
    point(900, 900)
    expect(said()).toContain('Click a dimension')
    key('Escape')
    expect(button('Select')!.getAttribute('aria-pressed')).toBe('true')
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('the Korean bundle', () => {
  const english = /[A-Za-z]{3,}/

  it('puts every button, field, prompt and panel in Korean', () => {
    show({ ...ko.editor })
    point(100, 150)
    click(button('도면층')!)
    click(button('선')!)
    const words = [
      ...all('button, legend, th, option').map((entry) => entry.textContent),
      ...all('label').map((entry) => [...entry.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join('')),
      said(),
    ]
    // File and paper names are what they are; symbol and pattern names are all translated.
    expect(words.filter((word) => english.test(word ?? '') && !/DXF|SVG|PDF|Ctrl|Enter|Esc|^A\d$/.test(word ?? ''))).toEqual([])
    expect(said()).toBe('선: 시작점')
  })

  it('words why something in a DXF file was left out', async () => {
    show({ ...ko.editor })
    await open(['0', 'SECTION', '2', 'ENTITIES', '0', 'CIRCLE', '40', '1e999', '0', 'ENDSEC', '0', 'EOF'].join('\n'))
    expect(said()).toBe('읽지 못한 항목: CIRCLE (깨짐) × 1')
  })
})

describe('ids from the host', () => {
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as EditorDocument
  const ids = (document: EditorDocument) => [...document.elements, ...(document.layers ?? []), ...(document.blocks ?? [])].map((item) => item.id as string)

  /** An editor that feeds every change back, and counts the host's ids. */
  function hosted(document: EditorDocument = drawing) {
    let number = 0
    let now = document
    const nextId = (kind: string) => `h-${kind}-${(number += 1)}`
    const shown = show({ document, nextId })
    const step = (run: () => void) => {
      run()
      now = last(shown.onChange)
      shown.again({ document: now, onChange: shown.onChange, nextId })
      return now
    }
    const feed = () => step(() => {})
    return { ...shown, step, feed, get now() { return now }, nextId }
  }
  const added = (before: EditorDocument, after: EditorDocument) => ids(after).filter((id) => !ids(before).includes(id))

  it('name everything that is drawn, copied, arrayed, pasted, exploded and made', () => {
    const editor = hosted()
    const check = (run: () => void) => {
      const before = editor.now
      const after = editor.step(run)
      const fresh = added(before, after)
      expect(fresh.length).toBeGreaterThan(0)
      expect(fresh.filter((id) => !id.startsWith('h-') && !id.startsWith('symbol-'))).toEqual([])
      expect(after.nextElementSeq).toBe(drawing.nextElementSeq)
    }
    check(() => {
      click(button('Line')!)
      point(300, 300)
      point(400, 300)
    })
    click(button('Select')!)
    point(100, 150)
    click(button('Copy')!)
    check(() => {
      point(0, 0)
      point(0, 300)
    })
    key('Escape')
    key('Escape')
    point(100, 150)
    check(() => {
      click(button('Array')!)
      click(button('Make array')!)
    })
    click(button('Mirror')!)
    check(() => {
      point(600, 0)
      point(600, 500)
    })
    key('Escape')
    const clipboard = { text: '' }
    const send = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', { value: { setData: (_: string, value: string) => (clipboard.text = value), getData: () => clipboard.text } })
      act(() => void host.querySelector('.flowmat-drafting')!.dispatchEvent(event))
    }
    key('Escape')
    point(100, 150)
    send('copy')
    send('paste')
    check(() => point(700, 700))
    check(() => {
      click(button('Layers')!)
      click(button('Add layer')!)
    })
    click(button('Insert block')!)
    check(() => point(800, 800))
    click(button('Select')!)
  })

  it('keep the new layer current and the new block’s insert selected', () => {
    const editor = hosted()
    click(button('Layers')!)
    editor.step(() => click(button('Add layer')!))
    click(button('Line')!)
    editor.step(() => {
      point(300, 300)
      point(400, 300)
    })
    const [layer] = editor.now.layers!.slice(-1)
    expect(editor.now.elements[1]).toMatchObject({ layerId: layer.id })
    click(button('Select')!)
    point(350, 300)
    click(button('Blocks and tables')!)
    const name = all<HTMLLabelElement>('label').find((entry) => entry.textContent?.startsWith('Block name'))!.querySelector('input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'mine')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    editor.step(() => click(button('Make block')!))
    expect(editor.now.blocks![0].id).toMatch(/^h-block-/)
    expect(button('Explode')).toBeDefined()
    editor.step(() => click(button('Explode')!))
    expect(ids(editor.now).filter((id) => !id.startsWith('h-') && id !== 'r' && id !== 'walls')).toEqual([])
    expect(button('Erase')!.disabled).toBe(false)
  })

  it('name an opened file’s things, even ones named as before', async () => {
    const file = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '11', '5', '0', 'ENDSEC', '0', 'EOF'].join('\n')
    const editor = hosted({ ...drawing, elements: [{ ...drawing.elements[0], id: toElementId('dxf-1') }] })
    await open(file)
    editor.feed()
    expect(ids(editor.now).every((id) => id.startsWith('h-'))).toBe(true)
  })
})

describe('waiting for the host’s answer to a DXF file', () => {
  const file = (length: number) => ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '11', String(length), '0', 'ENDSEC', '0', 'EOF'].join('\n')
  const answers: ((yes: boolean) => void)[] = []
  const onImport = () => new Promise<boolean>((resolve) => answers.push(resolve))
  const say = async (index: number, yes: boolean) =>
    act(async () => {
      answers[index](yes)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

  it('opens when the answer comes, and only then', async () => {
    answers.length = 0
    const { onChange } = show({ onImport })
    await open(file(5))
    expect(onChange).not.toHaveBeenCalled()
    await say(0, true)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('keeps a drawing that changed while it waited, and says so', async () => {
    answers.length = 0
    const { onChange, again } = show({ onImport })
    await open(file(5))
    again({ document: { ...drawing, elements: [...drawing.elements] }, onChange, onImport })
    await say(0, true)
    expect(onChange).not.toHaveBeenCalled()
    expect(said()).toContain('The drawing changed while the question was open')
  })

  it('takes the file opened last, whichever is answered first', async () => {
    for (const order of [[0, 1], [1, 0]]) {
      answers.length = 0
      const { onChange } = show({ onImport })
      await open(file(5))
      await open(file(7))
      for (const index of order) await say(index, true)
      expect(onChange).toHaveBeenCalledTimes(1)
      const made = onChange.mock.calls[0][0] as EditorDocument
      expect(made.elements[0].width).toBe(7)
      act(() => root!.unmount())
      host.remove()
    }
  })
})

describe('LEADER', () => {
  const type = (field: HTMLTextAreaElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const last = (onChange: ReturnType<typeof vi.fn>) => {
    const [{ elements }] = onChange.mock.calls[onChange.mock.calls.length - 1] as [EditorDocument]
    return elements[elements.length - 1]
  }
  const draw = () => {
    click(button('Leader')!)
    point(400, 400)
    point(450, 350)
    expect(said()).toContain('Next point')
    key('Enter')
  }

  it('draws the line, then asks for the note', () => {
    const { onChange } = show()
    draw()
    expect(said()).toContain('Type the note')
    expect(onChange).not.toHaveBeenCalled()
    type(host.querySelector('textarea')!, 'Grind\nsmooth')
    click(button('Apply')!)
    expect(last(onChange)).toMatchObject({ type: 'leader', text: 'Grind\nsmooth', points: [{ x: 0, y: 50 }, { x: 50, y: 0 }] })
    expect(last(onChange)).not.toHaveProperty('arrow')
  })

  it('drops the leader on Escape in the note, and keeps it without one when another command starts', () => {
    const { onChange } = show()
    draw()
    act(() => void host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(onChange).not.toHaveBeenCalled()
    expect(host.querySelector('textarea')).toBeNull()
    draw()
    click(button('Select')!)
    expect(last(onChange)).toMatchObject({ type: 'leader' })
    expect(last(onChange)).not.toHaveProperty('text')
  })

  it('stops adding lines when another tool is taken up or nothing is chosen', () => {
    const leader = createLeaderElement({ id: toElementId('a'), points: [{ x: 400, y: 400 }, { x: 450, y: 400 }], text: 'old' })
    const { onChange } = show({ document: { ...drawing, elements: [leader], selectedIds: [] } })
    click(button('Select')!)
    point(425, 400)
    const adding = () => button('Add line')?.getAttribute('aria-pressed')
    click(button('Add line')!)
    expect(adding()).toBe('true')
    click(button('Line')!)
    // One Escape leaves the line tool.
    key('Escape')
    expect(button('Line')!.getAttribute('aria-pressed')).not.toBe('true')
    point(425, 400)
    expect(adding()).toBe('false')
    point(500, 500)
    expect(onChange.mock.calls.every(([doc]) => !(doc as EditorDocument).elements.some((element) => element.type === 'leader' && element.branches))).toBe(true)
  })

  it('changes the note and the arrow of a chosen leader', () => {
    const leader = createLeaderElement({ id: toElementId('a'), points: [{ x: 400, y: 400 }, { x: 450, y: 400 }], text: 'old' })
    const { onChange } = show({ document: { ...drawing, elements: [leader] } })
    point(425, 400)
    const field = host.querySelector('textarea')!
    expect(field.value).toBe('old')
    type(field, 'new')
    click(host.querySelector('.flowmat-drafting-text input[type="checkbox"]')!)
    click(button('Apply')!)
    expect(last(onChange)).toMatchObject({ text: 'new', arrow: 'none' })
  })
})

describe('a dimension made on a shape', () => {
  /** An editor whose host keeps what it is given, as hosts do. */
  function held(document: EditorDocument) {
    let latest = document
    const shown = show({ document })
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    shown.again({ document, onChange })
    return () => latest
  }
  it('follows it when it is moved, and one undo takes both back', () => {
    const shapes = { ...drawing, elements: [createRectangleElement({ id: toElementId('r'), x: 400, y: 300, width: 100, height: 60 })] }
    const latest = held(shapes)
    const dimension = () => latest().elements.find((element) => element.type === 'dimension') as DimensionElement
    click(button('Linear dimension')!)
    point(400, 360)
    point(500, 360)
    point(450, 390)
    expect(dimension().anchors).toEqual({ from: { elementId: 'r', grip: 'corner-3' }, to: { elementId: 'r', grip: 'corner-2' } })

    click(button('Select')!)
    point(450, 300)
    click(button('Move')!)
    point(450, 300)
    point(450, 200)
    expect(dimension().y + dimension().from.y).toBeCloseTo(260)
    key('z', { ctrlKey: true })
    expect(latest().elements[0]).toMatchObject({ y: 300 })
    expect(dimension().y + dimension().from.y).toBeCloseTo(360)
  })

  it('is let go when its shape is erased', () => {
    const shapes = { ...drawing, elements: [createRectangleElement({ id: toElementId('r'), x: 400, y: 300, width: 100, height: 60 })] }
    const latest = held(shapes)
    click(button('Linear dimension')!)
    point(400, 360)
    point(500, 360)
    point(450, 390)
    click(button('Select')!)
    point(450, 300)
    key('Delete')
    expect(latest().elements.map((element) => element.type)).toEqual(['dimension'])
    expect(latest().elements[0]).not.toHaveProperty('anchors')
  })
})

describe('XLINE and POINT', () => {
  it('draws lines through one base until Enter, and points one by one', () => {
    let latest = drawing
    const shown = show({ document: drawing })
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    shown.again({ document: drawing, onChange })
    click(button('Construction line')!)
    point(400, 400)
    point(500, 500)
    point(500, 400)
    key('Enter')
    expect(latest.elements.map((element) => element.type)).toEqual(['rectangle', 'xline', 'xline'])
    click(button('Point')!)
    point(600, 600)
    point(620, 600)
    expect(latest.elements.map((element) => element.type).slice(3)).toEqual(['point', 'point'])
    expect(new Set(latest.elements.map((element) => element.id)).size).toBe(5)
    // A construction line chosen is marked along itself.
    click(button('Select')!)
    point(450, 450)
    expect(host.querySelector('line.flowmat-editor-selection')).not.toBeNull()
  })
})

describe('TABLE', () => {
  /** An editor whose host keeps what it is given. */
  function held(props: Partial<DraftingEditorProps> = {}) {
    let latest = props.document ?? { ...drawing, elements: [] }
    const onChange = vi.fn((next: EditorDocument) => {
      latest = next
      shown.again({ ...props, document: next, onChange })
    })
    const shown = show({ ...props, document: latest })
    shown.again({ ...props, document: latest, onChange })
    return { onChange, table: () => latest.elements.find((element) => element.type === 'table') as TableElement }
  }
  const field = () => host.querySelector<HTMLTextAreaElement>('.flowmat-drafting-table textarea')!
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value)
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  const press = (name: string, extra: KeyboardEventInit = {}) =>
    act(() => void field().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })))
  const paste = (target: Element, text: string, html = '') =>
    act(() => {
      const event = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', { value: { getData: (kind: string) => (kind === 'text/plain' ? text : kind === 'text/html' ? html : ''), setData() {} } })
      target.dispatchEvent(event)
    })
  const word = (table: TableElement, row: number, col: number) => table.cells.find((cell) => cell.row === row && cell.col === col)?.text
  const make = () => {
    click(button('Table')!)
    point(100, 100)
  }

  it('is made where clicked and written cell by cell, one undo step a cell', () => {
    const { onChange, table } = held()
    make()
    expect(table()).toMatchObject({ type: 'table', x: 100, y: 100, width: 336 })
    type('first')
    // Nothing changes while typing.
    expect(onChange).toHaveBeenCalledTimes(1)
    press('Tab')
    expect(table().cells).toEqual([{ row: 0, col: 0, text: 'first' }])
    expect(word(table(), 0, 0)).toBe('first')
    type('second')
    press('Enter', { isComposing: true })
    expect(onChange).toHaveBeenCalledTimes(2)
    press('Enter')
    expect(word(table(), 0, 1)).toBe('second')
    type('below')
    press('Enter')
    expect(word(table(), 1, 1)).toBe('below')
    key('z', { ctrlKey: true })
    expect(word(table(), 1, 1)).toBeUndefined()
    expect(word(table(), 0, 1)).toBe('second')
  })

  it('keeps the field while going from cell to cell, and takes what was typed when a cell is left by a click', () => {
    const { table } = held()
    make()
    const area = field()
    type('one')
    press('Tab')
    expect(field()).toBe(area)
    type('two')
    // Another cell clicked in the drawing.
    point(110, 130)
    expect(word(table(), 0, 1)).toBe('two')
    type('three')
    // Away from the table.
    point(700, 600)
    expect(word(table(), 1, 0)).toBe('three')
  })

  it('takes cells pasted from a spreadsheet, into a table and as a new one', () => {
    const { table } = held()
    make()
    paste(field(), 'a\tb\r\nc\td\r\ne\tf\r\ng\th\r\n')
    expect(table().rows).toHaveLength(4)
    expect(word(table(), 3, 1)).toBe('h')
    key('Delete')
    expect(table()).toBeUndefined()
    paste(host.querySelector('.flowmat-drafting')!, 'name\tqty\nP-101\t2\n')
    expect(said()).toContain('top left corner')
    point(300, 300)
    expect([table().columns.length, table().rows.length]).toEqual([2, 2])
    expect(word(table(), 1, 0)).toBe('P-101')
    // Copied, it goes out as cells.
    const copied: Record<string, string> = {}
    act(() => {
      const event = new Event('copy', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', { value: { setData: (kind: string, value: string) => (copied[kind] = value) } })
      host.querySelector('.flowmat-drafting')!.dispatchEvent(event)
    })
    expect(copied['text/plain']).toBe('name\tqty\nP-101\t2')
  })

  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)))

  it('takes the focus back when the cell being written in is clicked again', async () => {
    held()
    make()
    await settle()
    type('zero')
    act(() => host.querySelector<HTMLElement>('.flowmat-drafting')!.focus())
    point(110, 110)
    await settle()
    expect(document.activeElement).toBe(field())
  })

  it('undoes from the field with nothing typed there, right after Tab or a paste', () => {
    const { table } = held()
    make()
    type('one')
    press('Tab')
    press('z', { ctrlKey: true })
    expect(word(table(), 0, 0)).toBeUndefined()
    press('y', { ctrlKey: true })
    expect(word(table(), 0, 0)).toBe('one')
    paste(field(), 'a\tb')
    press('z', { ctrlKey: true })
    expect(word(table(), 0, 1)).toBeUndefined()
    // With words typed, the field keeps the key.
    type('draft')
    press('z', { ctrlKey: true })
    expect(word(table(), 0, 0)).toBe('one')
    expect(field().value).toBe('draft')
    // Not left typed: taking the editor down would otherwise take the words.
    press('Escape')
  })

  it('takes one column of a spreadsheet as cells, told by its HTML', () => {
    const { table } = held()
    make()
    paste(field(), 'x\ny\nz\n', '<html><table><tr><td>x</td></tr></table></html>')
    expect([word(table(), 0, 0), word(table(), 1, 0), word(table(), 2, 0)]).toEqual(['x', 'y', 'z'])
  })

  it('keeps words too long for a cell in the field, and stays on the cell', () => {
    const { table, onChange } = held()
    make()
    const long = 'x'.repeat(2001)
    type(long)
    press('Tab')
    expect(field().value).toBe(long)
    expect(said()).toContain('2,000')
    point(200, 130)
    expect(field().value).toBe(long)
    expect(word(table(), 0, 0)).toBeUndefined()
    expect(onChange).toHaveBeenCalledTimes(1)
    press('Escape')
  })

  it('shows what leaving would take, when the cell changes from elsewhere while being written in', () => {
    let latest: EditorDocument = { ...drawing, elements: [createTableElement({ id: toElementId('t'), at: { x: 100, y: 100 }, columns: [80], rows: [30] })] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    point(140, 115)
    type('mine')
    const table = latest.elements[0] as TableElement
    shown.again({ document: { ...latest, elements: [{ ...table, cells: [{ row: 0, col: 0, text: 'theirs' }] }] }, onChange })
    point(140, 115)
    expect(field().value).toBe('mine')
    press('Tab')
    expect((latest.elements[0] as TableElement).cells[0].text).toBe('mine')
  })

  it('puts rows in and out and merges a range, each one step to undo', () => {
    const { table } = held()
    make()
    type('a')
    click(button('Row below')!)
    expect(word(table(), 0, 0)).toBe('a')
    expect(table().rows).toHaveLength(4)
    click(button('Delete column')!)
    expect(table().columns).toHaveLength(2)
    key('z', { ctrlKey: true })
    expect(table().columns).toHaveLength(3)
    // From the first cell, two to the right and one down.
    point(110, 110)
    for (const arrow of ['ArrowRight', 'ArrowDown']) press(arrow, { ctrlKey: true, shiftKey: true })
    click(button('Merge cells')!)
    expect(table().cells).toEqual([{ row: 0, col: 0, text: 'a', rowSpan: 2, colSpan: 2 }])
    click(button('Split cell')!)
    expect(table().cells).toEqual([{ row: 0, col: 0, text: 'a' }])
  })

  it('is not written in when its layer is locked or the editor is read-only', () => {
    const made = createTableElement({ id: toElementId('t'), at: { x: 100, y: 100 }, columns: [80], rows: [20], layerId: 'walls' })
    const locked = { ...drawing, elements: [made], layers: [createLayer({ id: 'walls', name: 'Walls', locked: true })] }
    held({ document: locked })
    point(140, 110)
    expect(field()).toBeNull()
    act(() => root!.unmount())
    host.remove()
    held({ document: { ...drawing, elements: [made] }, readOnly: true })
    point(140, 110)
    expect(field()).toBeNull()
  })
})

describe('TABLE focus and refusals', () => {
  it('keeps the focus with the field on a click or Shift-click in the table, and stays put when a row is refused', () => {
    const made = createTableElement({ id: toElementId('t'), at: { x: 100, y: 100 }, columns: [80, 80], rows: Array(500).fill(1.2), style: { fontSize: 0.5 },
      cells: [{ row: 0, col: 0, text: 'a' }, { row: 0, col: 1, text: 'b' }] })
    const big = { ...made, rows: Array(500).fill(20), height: 10000 }
    show({ document: { ...drawing, elements: [big] } })
    point(110, 110)
    point(110, 130)
    const down = new MouseEvent('pointerdown', { clientX: 190, clientY: 110, button: 0, shiftKey: true, bubbles: true, cancelable: true })
    act(() => void host.querySelector('svg.flowmat-editor-surface')!.dispatchEvent(down))
    expect(down.defaultPrevented).toBe(true)
    const row = () => host.querySelector<HTMLInputElement>('.flowmat-drafting-table input')!.value
    expect(row()).toBe('2')
    click(button('Row above')!)
    expect(said()).toContain('Too much')
    expect(row()).toBe('2')
    click(button('Merge cells')!)
  })
})

describe('DIVIDE and LENGTHEN in the editor', () => {
  const set = (label: string, value: string) =>
    act(() => {
      const field = all<HTMLLabelElement>('label').find((entry) => entry.textContent!.startsWith(label))!.querySelector('input')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })

  it('acts on the object clicked with the number typed', () => {
    let latest: EditorDocument = { ...drawing, elements: [createLineElement({ id: toElementId('l'), start: { x: 100, y: 100 }, end: { x: 300, y: 100 } })] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    click(button('Divide')!)
    set('Parts', '4')
    point(200, 100)
    expect(latest.elements.filter((element) => element.type === 'point').map((element) => element.x)).toEqual([150, 200, 250])
    click(button('Lengthen')!)
    set('Value', 'abc')
    point(280, 100)
    expect(said()).toContain('Type a number')
    set('Value', '50')
    point(280, 100)
    expect(latest.elements[0]).toMatchObject({ width: 250 })
  })
})

describe('ARRAYPATH in the editor', () => {
  it('arrays what is chosen along the path clicked', () => {
    let latest: EditorDocument = {
      ...drawing,
      elements: [
        createRectangleElement({ id: toElementId('m'), x: 95, y: 95, width: 10, height: 10, order: 1 }),
        createLineElement({ id: toElementId('p'), start: { x: 100, y: 200 }, end: { x: 500, y: 200 }, order: 2 }),
      ],
    }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    point(95, 100)
    click(button('Path array')!)
    // One is no array: said, and nothing made.
    const count = all<HTMLLabelElement>('label').find((entry) => entry.textContent!.startsWith('Count'))!.querySelector('input')!
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(count, value)
        count.dispatchEvent(new Event('input', { bubbles: true }))
      })
    type('1')
    point(200, 200)
    expect(said()).toContain('Parts are 2 or more')
    expect(latest.elements).toHaveLength(2)
    type('5')
    point(200, 200)
    expect(latest.elements.slice(2).map((element) => element.x)).toEqual([195, 295, 395, 495])
  })
})

describe('FIND in the editor', () => {
  it('says how many places there are before replacing, and undoes as one step', () => {
    let latest: EditorDocument = {
      ...drawing,
      elements: [
        createTextElement({ id: toElementId('a'), x: 100, y: 100, width: 60, height: 20, text: 'pump' }),
        createTextElement({ id: toElementId('b'), x: 100, y: 200, width: 60, height: 20, text: 'pump' }),
      ],
    }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    click(button('Find and replace')!)
    const field = (name: string) => all<HTMLLabelElement>('label').find((entry) => entry.textContent!.trim() === name)!.querySelector('input')!
    const type = (name: string, value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), value)
        field(name).dispatchEvent(new Event('input', { bubbles: true }))
      })
    type('Find', 'pump')
    expect(host.querySelector('.flowmat-drafting-find')!.textContent).toContain('2 in 2 objects')
    type('Replace with', 'fan')
    click(button('Replace all')!)
    expect(latest.elements.map((element) => (element as { text: string }).text)).toEqual(['fan', 'fan'])
    expect(said()).toContain('2 replaced')
    // The button is off now; the command line has the keyboard, so undo works at once.
    expect(document.activeElement).toBe(host.querySelector('.flowmat-drafting-input input'))
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })))
    expect(latest.elements.map((element) => (element as { text: string }).text)).toEqual(['pump', 'pump'])
  })
})

describe('OVERKILL and PURGE in the editor', () => {
  const undo = () => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })))
  it('says what would go, does it, and one undo brings it back', () => {
    const line = (name: string, order: number) => createLineElement({ id: toElementId(name), start: { x: 100, y: 100 }, end: { x: 300, y: 100 }, order })
    let latest: EditorDocument = { ...drawing, elements: [line('a', 1), line('b', 2)], layers: [createLayer({ id: 'x', name: 'Spare' })] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    click(button('Remove overlaps')!)
    expect(host.querySelector('.flowmat-drafting-find')!.textContent).toContain('1 copies')
    click(button('Remove')!)
    expect(latest.elements).toHaveLength(1)
    // The keyboard is on the command line, so undo works at once.
    undo()
    expect(latest.elements).toHaveLength(2)
    click(button('Purge')!)
    expect(host.textContent).toContain('Layers: Spare')
    click(button('Purge all')!)
    expect(latest.layers).toEqual([])
    undo()
    expect(latest.layers).toHaveLength(1)
  })
})

describe('the FIND and QSELECT panels and the keyboard', () => {
  it('take the focus when opened and give it back on Escape', () => {
    show()
    for (const [name, first] of [['Find and replace', 'input'], ['Quick select', 'select']]) {
      click(button(name)!)
      expect(document.activeElement).toBe(host.querySelector(`.flowmat-drafting-find ${first}`))
      act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
      expect(host.querySelector('.flowmat-drafting-find')).toBeNull()
      expect(document.activeElement).toBe(host.querySelector('.flowmat-drafting-input input'))
    }
  })
})

describe('the toolbar', () => {
  const tabs = () => all<HTMLButtonElement>('[role="tab"]')
  const shown = () => all('[role="toolbar"] [data-group]:not([hidden]):not([role="tab"])').map((group) => group.getAttribute('data-group'))
  const press = (name: string) =>
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })))
  const typed = (word: string) => {
    const input = host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, word)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  }

  it('keeps the common commands in sight and shows one group of the rest, the one a typed command is on', () => {
    show()
    expect(shown()).toEqual(['common', 'draw'])
    click(button('Check and clean')!)
    expect(shown()).toEqual(['common', 'inspect'])
    for (const [word, group] of [['line', 'draw'], ['m', 'modify'], ['dli', 'dimension'], ['table', 'blocks'], ['find', 'inspect'], ['z', 'view']]) {
      typed(word)
      expect(shown()).toEqual(['common', group])
    }
    // Choosing and undoing leave the group as it is.
    typed('select')
    expect(shown()).toEqual(['common', 'view'])
  })

  it('is one stop for Tab, moved through with the arrows without moving the drawing', () => {
    show()
    const bar = host.querySelector('[role="toolbar"]')!
    const stops = () => [...bar.querySelectorAll<HTMLElement>('button, input')].filter((item) => item.tabIndex === 0)
    expect(stops().map((item) => item.textContent)).toEqual(['Select'])
    const view = () => host.querySelector('svg.flowmat-editor-surface')!.innerHTML
    const before = view()
    act(() => stops()[0].focus())
    press('ArrowRight')
    // Undo, redo and erase are off, so the tabs come next.
    expect(document.activeElement).toBe(tabs()[0])
    expect(stops()).toEqual([tabs()[0]])
    press('End')
    expect(document.activeElement!.textContent).toBe('Hatch area')
    press('ArrowRight')
    expect(document.activeElement!.textContent).toBe('Select')
    press('Home')
    expect(document.activeElement!.textContent).toBe('Select')
    expect(view()).toBe(before)
  })

  it('opens its windows in one place beside the drawing', () => {
    show()
    for (const name of ['Find and replace', 'Layers', 'Print']) click(button(name)!)
    const dock = host.querySelector('.flowmat-drafting-panels')!
    expect(dock.querySelectorAll('fieldset').length).toBeGreaterThanOrEqual(2)
    expect(dock.parentElement!.querySelector('.flowmat-drafting-canvas')).not.toBeNull()
    expect(host.querySelectorAll('.flowmat-drafting > fieldset')).toHaveLength(0)
  })
})

describe('the toolbar keeps the focus', () => {
  it('when the button pressed goes off, so that Ctrl+Z works at once', () => {
    let latest: EditorDocument = { ...drawing }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    const count = latest.elements.length
    const undoKey = () => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })))
    for (const name of ['Erase', 'Cut']) {
      key('a', { ctrlKey: true })
      act(() => button(name)!.focus())
      click(button(name)!)
      expect(latest.elements).toHaveLength(0)
      const held = document.activeElement as HTMLButtonElement
      expect([held.closest('[role="toolbar"]') !== null, held.disabled]).toEqual([true, false])
      undoKey()
      expect(latest.elements).toHaveLength(count)
    }
    // Undone to the end, the button goes off and the focus stays in the toolbar.
    // Something to undo again.
    key('a', { ctrlKey: true })
    click(button('Erase')!)
    act(() => button('Undo')!.focus())
    while (!button('Undo')!.disabled) click(button('Undo')!)
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false)
    expect(document.activeElement!.closest('[role="toolbar"]')).not.toBeNull()
  })

  it('shows the block panel for a selected block only while its tab is open', () => {
    const pump = createSymbolBlock('pump', 'mm')
    show({ document: { ...drawing, blocks: [pump], elements: [createInsertElement(pump, { id: toElementId('p'), at: { x: 300, y: 300 } })] } })
    key('a', { ctrlKey: true })
    expect(host.querySelector('.flowmat-drafting-blocks')).toBeNull()
    click(button('Blocks and tables')!)
    expect(host.querySelector('.flowmat-drafting-blocks')).not.toBeNull()
  })
})

describe('object snap settings and tracking', () => {
  const start: EditorDocument = { ...drawing, elements: [createLineElement({ id: toElementId('a'), start: { x: 100, y: 100 }, end: { x: 300, y: 100 } })] }
  const move = (x: number, y: number) =>
    act(() => void host.querySelector('svg.flowmat-editor-surface')!.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true })))
  const typed = (word: string) => {
    const input = host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, word)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  }
  function drawingLine() {
    const shown = show({ document: start })
    click(button('Line')!)
    const made = () => {
      const last = shown.onChange.mock.calls[shown.onChange.mock.calls.length - 1][0] as EditorDocument
      const own = last.elements[last.elements.length - 1] as LineElement
      return [own.start, own.end].map(toCanvasPoint(own)).map(({ x, y }) => [Math.round(x), Math.round(y)])
    }
    return { ...shown, made }
  }
  const marker = () => host.querySelector('.flowmat-editor-snap-marker')?.getAttribute('data-snap-kind')

  it('takes one kind of point for the next click only, and places nothing where there is none', () => {
    const { onChange, made } = drawingLine()
    typed('mid')
    expect(said()).toContain('Next point only: Midpoint')
    point(101, 101)
    expect(said()).toContain('No Midpoint there')
    point(196, 102)
    typed('non')
    point(101, 101)
    expect(made()).toEqual([[200, 100], [101, 101]])
    expect(onChange).toHaveBeenCalledTimes(1)
    // The one after is snapped as usual.
    point(101, 400)
    point(298, 101)
    expect(made()[1]).toEqual([300, 100])
  })

  it('is turned off and on by F3 and by kind', () => {
    drawingLine()
    move(101, 101)
    expect(marker()).toBe('endpoint')
    key('F3')
    move(101, 102)
    expect(marker()).toBeUndefined()
    key('F3')
    typed('os')
    const box = all<HTMLLabelElement>('.flowmat-drafting-panels label').find((entry) => entry.textContent!.trim() === 'Endpoint')!
    click(box.querySelector('input')!)
    move(101, 101)
    expect(marker()).toBeUndefined()
    click(box.querySelector('input')!)
    move(101, 101)
    expect(marker()).toBe('endpoint')
  })

  it('follows from a point rested on, once tracking is on', () => {
    vi.useFakeTimers()
    try {
      const { made } = drawingLine()
      key('F11')
      move(300, 100)
      act(() => void vi.advanceTimersByTime(400))
      expect(host.querySelectorAll('.flowmat-drafting-tracking path')).toHaveLength(1)
      // Upright below the rested end.
      move(303, 300)
      expect(host.querySelectorAll('.flowmat-drafting-tracking line')).toHaveLength(1)
      point(303, 300)
      expect(host.querySelectorAll('.flowmat-drafting-tracking path')).toHaveLength(0)
      point(500, 300)
      expect(made()[0]).toEqual([300, 300])
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes the next of the points that lie together with Tab', () => {
    const near: EditorDocument = {
      ...drawing,
      elements: [createLineElement({ id: toElementId('a'), start: { x: 100, y: 100 }, end: { x: 108, y: 100 } })],
    }
    show({ document: near })
    click(button('Line')!)
    move(101, 100)
    const where = () => host.querySelector('.flowmat-editor-snap-marker')!.getAttribute('transform')
    const first = where()
    key('Tab')
    expect(where()).not.toBe(first)
    key('Tab')
    key('Tab')
    expect(where()).toBe(first)
  })
})

describe('what comes and goes beside the drawing', () => {
  // jsdom lays nothing out; this holds the arrangement that keeps the drawing still.
  it('is laid over it, or has its place kept', () => {
    show()
    key('a', { ctrlKey: true })
    const stage = host.querySelector('.flowmat-drafting-stage')!
    expect(stage.querySelector('.flowmat-drafting-options')!.childElementCount).toBeGreaterThan(0)
    expect(host.querySelectorAll('.flowmat-drafting > .flowmat-drafting-options')).toHaveLength(0)
    expect(all('.flowmat-drafting-tabpanels > [data-group]')).toHaveLength(8)
  })
})

describe('the dimension style window', () => {
  it('makes a style, draws new dimensions in it, says how many a change touches and undoes as one', () => {
    let latest: EditorDocument = { ...drawing, units: 'mm', drawingScale: 1, elements: [] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    const field = (name: string) => all<HTMLLabelElement>('label').find((entry) => entry.textContent!.trim() === name)!.querySelector('input')!
    const write = (name: string, value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), value)
        field(name).dispatchEvent(new Event('input', { bubbles: true }))
      })
    click(button('Dimension styles')!)
    write('Name', 'Site')
    write('Text height on paper (mm)', '5')
    click(button('Save style')!)
    expect(latest.dimensionStyles).toMatchObject([{ name: 'Site', textHeight: 5 }])
    click(button('Aligned dimension')!)
    point(100, 100)
    point(300, 100)
    point(200, 60)
    const made = () => latest.elements[0] as DimensionElement
    expect(made().styleId).toBe(latest.dimensionStyles![0].id)
    const size = made().style.fontSize
    write('Text height on paper (mm)', '10')
    expect(host.textContent).toContain('Saving changes 1 objects')
    click(button('Save style')!)
    expect(made().style.fontSize).toBeCloseTo(size * 2)
    key('z', { ctrlKey: true })
    expect([made().style.fontSize, latest.dimensionStyles![0].textHeight]).toEqual([size, 5])
  })
})

describe('dimensions by typed points', () => {
  const typed = (word: string) => {
    const input = host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, word)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  }

  it('takes absolute and relative points (up is positive), and picks a circle at one', () => {
    let latest: EditorDocument = { ...drawing, elements: [createEllipseElement({ id: toElementId('c'), x: 500, y: 300, width: 100, height: 100 })] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    for (const word of ['dal', '100,100', '@300,0', '200,60']) typed(word)
    const first = latest.elements[1] as DimensionElement
    expect([first.kind, first.to.x - first.from.x, first.offset, first.anchors]).toEqual(['aligned', 300, -40, undefined])
    for (const word of ['dra', '600,-350']) typed(word)
    expect(latest.elements[2]).toMatchObject({ type: 'dimension', kind: 'radius' })
    // Nothing to pick there: the field says so and nothing is made.
    typed('10,700')
    expect(latest.elements).toHaveLength(3)
    expect(host.querySelector('.flowmat-drafting-input input')!.getAttribute('aria-invalid')).toBe('true')
  })
})

describe('a command line entry that is not understood', () => {
  it('stays, all selected, so that what is typed next takes its place', () => {
    show()
    const input = host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'abc')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['abc', 0, 3])
  })
})

describe('layout tabs', () => {
  function editor(props: Partial<DraftingEditorProps> = {}) {
    let latest: EditorDocument = { ...drawing, units: 'mm' }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ ...props, document: next, onChange })
    }
    const shown = show({ ...props, document: latest })
    shown.again({ ...props, document: latest, onChange })
    return () => latest
  }
  const tab = (name: string) => all<HTMLButtonElement>('.flowmat-drafting-sheets [role="tab"]').find((entry) => entry.textContent === name)
  const field = (name: string) => all<HTMLLabelElement>('label').find((entry) => entry.textContent!.trim().startsWith(name))!.querySelector<HTMLInputElement>('input, select')!

  it('are not there unless asked for', () => {
    show()
    expect(host.querySelector('.flowmat-drafting-sheets')).toBeNull()
    expect(button('New layout')).toBeUndefined()
  })

  it('make a sheet that shows the whole model, name it, change its paper and remove it, each undone alone', () => {
    const now = editor({ layouts: true })
    click(button('New layout')!)
    const [made] = now().layouts!
    expect([made.name, made.paper, made.viewports.length]).toEqual(['Layout1', 'A3', 1])
    expect(made.viewports[0].scale).toBeGreaterThan(0)
    expect(host.querySelector('img')!.getAttribute('alt')).toBe('Sheet: Layout1')
    const name = field('Layout name') as HTMLInputElement
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Plan')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(tab('Plan')!.getAttribute('aria-selected')).toBe('true')
    act(() => {
      const paper = field('Paper') as unknown as HTMLSelectElement
      paper.value = 'A4'
      paper.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(now().layouts![0].paper).toBe('A4')
    key('z', { ctrlKey: true })
    expect(now().layouts![0]).toMatchObject({ name: 'Plan', paper: 'A3' })
    click(button('Delete layout')!)
    expect(now().layouts).toEqual([])
    expect(tab('Model')!.getAttribute('aria-selected')).toBe('true')
  })

  it('size an untouched window to another paper, with a scale that holds what was in sight', () => {
    const now = editor({ layouts: true })
    click(button('New layout')!)
    const before = now().layouts![0].viewports[0]
    const select = field('Paper') as unknown as HTMLSelectElement
    const paper = (value: string) =>
      act(() => {
        select.value = value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
    paper('A4')
    const [small] = now().layouts![0].viewports
    expect([small.width, small.height, small.center]).toEqual([277, 190, before.center])
    expect(small.scale).toBeGreaterThanOrEqual(before.scale)
    click(field('Landscape'))
    expect(now().layouts![0].viewports[0]).toMatchObject({ width: 190, height: 277 })
  })

  it('say why another’s name is not taken, whatever its case', () => {
    const now = editor({ layouts: true })
    click(button('New layout')!)
    click(button('New layout')!)
    const name = field('Layout name') as HTMLInputElement
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'LAYOUT1')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('There is a layout of this name already')
    expect(now().layouts![1].name).toBe('Layout2')
  })

  it('keep the keys of the model away from a model that is out of sight', () => {
    const now = editor({ layouts: true })
    const count = now().elements.length
    key('a', { ctrlKey: true })
    click(button('New layout')!)
    for (const name of ['a', 'Delete', 'Backspace']) key(name, name === 'a' ? { ctrlKey: true } : {})
    expect(now().elements).toHaveLength(count)
    // Taking the sheet back leaves the model in front again.
    key('z', { ctrlKey: true })
    expect(tab('Model')!.getAttribute('aria-selected')).toBe('true')
    expect('layouts' in now()).toBe(false)
  })

  it('can be looked at but not changed when read-only', () => {
    show({ layouts: true, readOnly: true, document: { ...drawing, layouts: [{ id: 'l', name: 'A', paper: 'A4', landscape: true, viewports: [], elements: [] }] } })
    expect(button('New layout')).toBeUndefined()
    click(tab('A')!)
    expect(host.querySelector('img')).not.toBeNull()
    expect(button('Delete layout')).toBeUndefined()
  })
})

describe('viewports on a layout', () => {
  function sheet() {
    let latest: EditorDocument = { ...drawing, units: 'mm', layers: [createLayer({ id: 'w', name: 'Pipes' })] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ layouts: true, document: next, onChange })
    }
    const shown = show({ layouts: true, document: latest })
    shown.again({ layouts: true, document: latest, onChange })
    click(button('New layout')!)
    return () => latest
  }
  const windows = () => all<SVGRectElement>('.flowmat-drafting-window')
  const view = (now: () => EditorDocument, index = 0) => now().layouts![0].viewports[index]
  const field = (name: string) => all<HTMLLabelElement>('label').find((entry) => entry.textContent!.trim().startsWith(name))!.querySelector('input')!
  const write = (name: string, value: string) => {
    const input = field(name)
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  }
  const press = (target: Element, key: string, extra: KeyboardEventInit = {}) =>
    act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })))
  const pointer = (target: Element, type: string, x: number, y: number) =>
    act(() => void target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true })))
  const choose = (index = 0) => act(() => (windows()[index] as unknown as HTMLElement).focus())

  it('are added, moved and sized by keys and fields, each step undone alone', () => {
    const now = sheet()
    click(button('Add viewport')!)
    expect(windows()).toHaveLength(2)
    expect([view(now, 1).width, view(now, 1).height]).toEqual([210, 148.5])
    choose(1)
    press(windows()[1], 'ArrowRight', { shiftKey: true })
    expect(view(now, 1).x).toBe(115)
    write('Width (mm)', '100')
    expect(view(now, 1).width).toBe(100)
    key('z', { ctrlKey: true })
    expect([view(now, 1).x, view(now, 1).width]).toEqual([115, 210])
    press(windows()[1], 'Delete')
    expect(windows()).toHaveLength(1)
  })

  it('are moved by dragging and sized by the corner, kept on the paper, as one step', () => {
    const now = sheet()
    click(button('Add viewport')!)
    // A3 lies 420 by 297 in the middle of the 1200 by 800 the test's surface measures.
    const scale = Math.min(1200 / 420, 800 / 297)
    const at = (x: number, y: number) => [(1200 - 420 * scale) / 2 + x * scale, (800 - 297 * scale) / 2 + y * scale] as const
    const surface = () => host.querySelector('.flowmat-drafting-windows')!
    const before = view(now, 1)
    pointer(windows()[1], 'pointerdown', ...at(200, 100))
    pointer(surface(), 'pointermove', ...at(220, 110))
    pointer(surface(), 'pointerup', ...at(220, 110))
    expect([view(now, 1).x, view(now, 1).y]).toEqual([before.x + 20, before.y + 10])
    pointer(host.querySelector('.flowmat-drafting-window-grip')!, 'pointerdown', ...at(300, 200))
    pointer(surface(), 'pointermove', ...at(900, 200))
    pointer(surface(), 'pointerup', ...at(900, 200))
    // Pulled past the paper it stops at its edge, the left side where it was.
    expect([view(now, 1).x, view(now, 1).width]).toEqual([before.x + 20, Number((420 - (before.x + 20)).toFixed(2))])
    key('z', { ctrlKey: true })
    expect(view(now, 1).width).toBe(before.width)
  })

  it('keep the focus on the fields as values change, and on a window or the button after one is deleted', () => {
    const now = sheet()
    choose()
    const height = field('Height (mm)')
    act(() => field('Width (mm)').focus())
    write('Width (mm)', '100')
    // The same field still, so that Tab goes on to it.
    expect(field('Height (mm)')).toBe(height)
    expect(document.activeElement).toBe(field('Width (mm)'))
    click(button('Add viewport')!)
    choose(0)
    press(windows()[0], 'Delete')
    expect(document.activeElement).toBe(windows()[0])
    press(windows()[0], 'Delete')
    expect(document.activeElement).toBe(button('Add viewport'))
    expect(now().layouts![0].viewports).toEqual([])
  })

  it('move the view in a window by keys and by dragging, the window staying, each undone alone', () => {
    const now = sheet()
    choose()
    write('Scale 1:', '2')
    const before = view(now)
    click(button('Move the view')!)
    expect(button('Move the view')!.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('.flowmat-drafting-window-grip')).toBeNull()
    // What is shown goes the way of the arrow: the point in the middle goes the other way, at the window's scale.
    press(windows()[0], 'ArrowRight', { shiftKey: true })
    expect([view(now).center.x, view(now).center.y, view(now).x]).toEqual([before.center.x - 20, before.center.y, before.x])
    key('z', { ctrlKey: true })
    expect(view(now).center).toEqual(before.center)
    const scale = Math.min(1200 / 420, 800 / 297)
    const at = (x: number, y: number) => [(1200 - 420 * scale) / 2 + x * scale, (800 - 297 * scale) / 2 + y * scale] as const
    const surface = () => host.querySelector('.flowmat-drafting-windows')!
    pointer(windows()[0], 'pointerdown', ...at(200, 100))
    pointer(surface(), 'pointermove', ...at(210, 130))
    expect(surface().querySelector('image')).not.toBeNull()
    expect(view(now).center).toEqual(before.center)
    pointer(surface(), 'pointerup', ...at(210, 130))
    expect(surface().querySelector('image')).toBeNull()
    expect(view(now).center.x).toBeCloseTo(before.center.x - 20)
    expect(view(now).center.y).toBeCloseTo(before.center.y - 60)
    expect([view(now).x, view(now).y, view(now).width]).toEqual([before.x, before.y, before.width])
    key('z', { ctrlKey: true })
    expect(view(now).center).toEqual(before.center)
    // A press that goes nowhere is no step, and Escape lets a drag go, then the moving of the view.
    const untouched = now()
    pointer(windows()[0], 'pointerdown', ...at(200, 100))
    pointer(surface(), 'pointerup', ...at(200, 100))
    pointer(windows()[0], 'pointerdown', ...at(200, 100))
    pointer(surface(), 'pointermove', ...at(250, 100))
    press(windows()[0], 'Escape')
    pointer(surface(), 'pointerup', ...at(250, 100))
    expect(now()).toBe(untouched)
    press(windows()[0], 'Escape')
    expect(button('Move the view')!.getAttribute('aria-pressed')).toBe('false')
    press(windows()[0], 'ArrowRight')
    expect(view(now).x).toBe(before.x + 1)
  })

  it('stop moving the view when another window is chosen, or none', () => {
    const now = sheet()
    click(button('Add viewport')!)
    for (const choice of ['another', 'none']) {
      choose(0)
      click(button('Move the view')!)
      if (choice === 'another') choose(1)
      else press(windows()[0], 'Escape'), press(windows()[0], 'Escape')
      const before = view(now)
      choose(0)
      expect(button('Move the view')!.getAttribute('aria-pressed')).toBe('false')
      press(windows()[0], 'ArrowRight')
      expect([view(now).x, view(now).center]).toEqual([before.x + 1, before.center])
    }
    // By pressing outside the windows, too.
    choose(0)
    click(button('Move the view')!)
    pointer(host.querySelector('.flowmat-drafting-windows')!, 'pointerdown', 1, 1)
    const before = view(now)
    pointer(windows()[0], 'pointerdown', 600, 400)
    pointer(host.querySelector('.flowmat-drafting-windows')!, 'pointermove', 610, 400)
    pointer(host.querySelector('.flowmat-drafting-windows')!, 'pointerup', 610, 400)
    expect(view(now).center).toEqual(before.center)
    expect(view(now).x).toBeGreaterThan(before.x)
  })

  it('do not move a locked view', () => {
    const now = sheet()
    choose()
    click(button('Move the view')!)
    click(field('Lock the view'))
    const before = view(now)
    expect([button('Move the view')!.disabled, button('Move the view')!.getAttribute('aria-pressed')]).toEqual([true, 'false'])
    press(windows()[0], 'ArrowRight')
    expect([view(now).center, view(now).x]).toEqual([before.center, before.x + 1])
  })

  it('lets go of the window, or of a drag, on Escape', () => {
    const now = sheet()
    choose()
    press(windows()[0], 'Escape')
    expect(host.querySelector('.flowmat-drafting-viewport-fields')).toBeNull()
    const before = view(now)
    pointer(windows()[0], 'pointerdown', 600, 400)
    pointer(host.querySelector('.flowmat-drafting-windows')!, 'pointermove', 700, 400)
    press(windows()[0], 'Escape')
    pointer(host.querySelector('.flowmat-drafting-windows')!, 'pointerup', 700, 400)
    expect(view(now)).toEqual(before)
  })

  it('says the scale is not true in a drawing without a unit', () => {
    show({ layouts: true, document: { ...drawing, layouts: [{ id: 'l', name: 'A', paper: 'A4', landscape: true, elements: [], viewports: [{ id: 'v', x: 10, y: 10, width: 50, height: 50, center: { x: 0, y: 0 }, scale: 50 }] }] } })
    click(all<HTMLButtonElement>('.flowmat-drafting-sheets [role="tab"]')[1])
    act(() => (host.querySelector('.flowmat-drafting-window') as unknown as HTMLElement).focus())
    expect(host.querySelector('[role="note"]')!.textContent).toContain('no unit')
  })

  it('take a scale, hide layers of their own and keep their view when locked', () => {
    const now = sheet()
    choose()
    write('Scale 1:', '1:25')
    expect(view(now).scale).toBe(25)
    write('Scale 1:', 'abc')
    expect(view(now).scale).toBe(25)
    click(field('Pipes'))
    expect(view(now).hiddenLayerIds).toEqual(['w'])
    click(field('Lock the view'))
    expect([view(now).locked, field('Scale 1:').disabled, button('Show all')!.disabled]).toEqual([true, true, true])
    click(field('Lock the view'))
    click(button('Show all')!)
    expect(view(now).scale).not.toBe(25)
  })
})

describe('drawing on a layout’s paper', () => {
  function onPaper() {
    let latest: EditorDocument = { ...drawing, units: 'mm', layers: [createLayer({ id: 'w', name: 'Model only' })] }
    latest = { ...latest, elements: latest.elements.map((element) => ({ ...element, layerId: 'w' })) }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ layouts: true, document: next, onChange })
    }
    const shown = show({ layouts: true, document: latest })
    shown.again({ layouts: true, document: latest, onChange })
    click(button('New layout')!)
    click(button('Draw on the paper')!)
    // `fromOutside` hands the editor another document, as a host does when someone else has changed it.
    return Object.assign(() => latest, { fromOutside: () => shown.again({ layouts: true, document: drawing, onChange }) })
  }
  const inner = () => host.querySelector<HTMLElement>('.flowmat-drafting-paper .flowmat-drafting')!
  const press = (name: string) => click([...inner().querySelectorAll('button')].find((entry) => entry.textContent === name)!)
  // A3 is 420 by 297 mm, drawn 1200 wide in a surface the test measures as 1200 by 800.
  const at = (x: number, y: number) => {
    const view = { width: 1200, height: (297 * 1200) / 420 }
    const fit = Math.min(1200 / view.width, 800 / view.height)
    return [(1200 - view.width * fit) / 2 + x * (1200 / 420) * fit, (800 - view.height * fit) / 2 + y * (1200 / 420) * fit] as const
  }
  const tap = (x: number, y: number) => {
    const surface = inner().querySelector('svg.flowmat-editor-surface')!
    const [clientX, clientY] = at(x, y)
    for (const type of ['pointerdown', 'pointerup']) {
      act(() => void surface.dispatchEvent(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true })))
    }
  }
  const keys = (name: string, extra: KeyboardEventInit = {}) =>
    act(() => void inner().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })))

  it('uses the model’s tools on the paper’s elements, in millimetres, with one undo for both', () => {
    const now = onPaper()
    const model = now().elements
    press('Line')
    tap(50, 50)
    tap(150, 50)
    const [made] = now().layouts![0].elements as LineElement[]
    expect([made.x, made.y, made.width].map((value) => Math.round(value))).toEqual([50, 50, 100])
    expect(now().elements).toBe(model)
    expect(now().nextElementSeq).toBeGreaterThan(1)
    expect(() => serializeEditorDocument(now())).not.toThrow()
    keys('z', { ctrlKey: true })
    expect(now().layouts![0].elements).toEqual([])
    expect(now().elements).toEqual(model)
    keys('y', { ctrlKey: true })
    expect(now().layouts![0].elements).toHaveLength(1)
    click(button('Back to the sheet')!)
    expect(host.querySelector('img')).not.toBeNull()
  })

  const typeLine = (...points: string[]) => {
    press('Line')
    const input = inner().querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    for (const value of points) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => void input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    }
  }

  it('counts typed points from the paper’s lower left corner upwards, as DXF does', () => {
    const now = onPaper()
    typeLine('20,20', '@100,0', '@0,30')
    const lines = now().layouts![0].elements.filter((element) => element.type === 'line')
    const height = 297
    // Kept, as all of the drawing is, from the top left downwards.
    // The second line goes 30 up from where the first one ended.
    expect(lines.map((line) => [line.x, line.y])).toEqual([[20, height - 20], [120, height - 50]])
    const { dxf } = toDxf(now())
    const read = fromDxf(dxf, { layouts: true }).document.layouts![0].elements.filter((element) => element.type === 'line')
    expect(read.map((line) => line.y)).toEqual([height - 20, height - 50])
    const pairs = dxf.split(/\r?\n/)
    const at = pairs.findIndex((value, index) => value === 'LINE' && pairs[index - 1]?.trim() === '0')
    const code = (wanted: string) => Number(pairs[pairs.findIndex((value, index) => index > at && value.trim() === wanted && (index - at) % 2 === 1) + 1])
    expect([code('10'), code('20')]).toEqual([20, 20])
  })

  it('shows the windows’ edges while drawing, over lines as thick as on the sheet', () => {
    onPaper()
    expect(host.querySelectorAll('.flowmat-drafting-underlay-window')).toHaveLength(1)
    const under = decodeURIComponent(host.querySelector('.flowmat-drafting-underlay image')!.getAttribute('href')!)
    expect(under).not.toContain('non-scaling-stroke')
  })

  it('keeps the keyboard when undo takes the layout away', () => {
    onPaper()
    click(button('Back to the sheet')!)
    button('Undo')!.focus()
    click(button('Undo')!)
    expect(host.querySelector('.flowmat-drafting-paper')).toBeNull()
    expect(document.activeElement).toBe(host.querySelector('.flowmat-drafting'))
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true })))
    expect(host.querySelector('.flowmat-drafting-paper')).not.toBeNull()
  })

  it('leaves the focus on a field outside the editor when the layout is taken away from outside', () => {
    const paper = onPaper()
    const outside = document.body.appendChild(document.createElement('input'))
    outside.focus()
    paper.fromOutside()
    expect(host.querySelector('.flowmat-drafting-paper')).toBeNull()
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })

  it('keeps the keyboard when the layout being drawn on goes, by undo or from outside', () => {
    for (const from of ['undo', 'outside']) {
      const paper = onPaper()
      const input = inner().querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
      input.focus()
      if (from === 'undo') act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })))
      else paper.fromOutside()
      expect(host.querySelector('.flowmat-drafting-paper')).toBeNull()
      expect(document.activeElement).toBe(host.querySelector('.flowmat-drafting'))
      if (from === 'undo') {
        act(() => root!.unmount())
        host.remove()
      }
    }
  })

  it('has the properties window for what is on the paper, in paper millimetres', () => {
    const now = onPaper()
    press('Line')
    tap(50, 50)
    tap(150, 50)
    press('Select')
    press('Properties')
    tap(100, 50)
    const labels = [...inner().querySelectorAll<HTMLLabelElement>('.flowmat-drafting-properties label')]
    const length = labels.find((entry) => entry.textContent!.trim() === 'Length')!.querySelector('input')!
    expect([Number(length.value), now().layouts![0].elements.length]).toEqual([expect.closeTo(100, 0), 1])
  })

  it('has no file, print or purge, and does not take from the model what the model uses', () => {
    const now = onPaper()
    expect(inner().querySelector('[role="tab"][data-group="file"]')).toBeNull()
    press('Layers')
    const layers = inner().querySelector('.flowmat-drafting-layers')!
    click([...layers.querySelectorAll('button')].find((entry) => entry.textContent === 'Remove')!)
    expect(now().layers!.map((layer) => layer.id)).toEqual(['w'])
    expect(now().elements.every((element) => element.layerId === 'w')).toBe(true)
  })
})

describe('a sheet’s title block, printing and reading', () => {
  function sheet() {
    let latest: EditorDocument = { ...drawing, units: 'mm' }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ layouts: true, document: next, onChange })
    }
    const shown = show({ layouts: true, document: latest })
    shown.again({ layouts: true, document: latest, onChange })
    click(button('New layout')!)
    return () => latest
  }
  const field = (name: string) => all<HTMLLabelElement>('label').find((entry) => entry.textContent!.trim() === name)!.querySelector('input')!
  const write = (name: string, value: string) => {
    const input = field(name)
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  }

  it('puts a frame and title block on the paper, takes new words and clears it, each undone alone', () => {
    const now = sheet()
    click(button('Add title block')!)
    const texts = () => now().layouts![0].elements.filter((element) => element.type === 'text').map((element) => (element as { text: string }).text)
    expect(texts()).toEqual(expect.arrayContaining(['Title', 'Layout1', 'Drawing no.', 'Scale']))
    expect(button('Add title block')!.disabled).toBe(true)
    write('Drawing no.', 'P-001')
    expect(texts()).toContain('P-001')
    write('Drawing no.', '   ')
    expect(texts()).toContain('P-001')
    expect(() => serializeEditorDocument(now())).not.toThrow()
    key('z', { ctrlKey: true })
    expect(texts()).not.toContain('P-001')
    click(button('Clear the paper')!)
    expect(now().layouts![0].elements).toEqual([])
  })

  const undoHere = () => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })))
  const scaleSaid = (now: () => EditorDocument) => {
    const found = now().layouts![0].elements.find((element) => element.id.startsWith('paper-value-scale-'))
    return (found as { text: string }).text
  }
  const windowScale = (scale: string) => {
    act(() => void host.querySelector('.flowmat-drafting-window')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    write('Scale 1:', scale)
  }

  it('keeps the title block’s scale true to the windows, unless other words were typed', () => {
    const now = sheet()
    click(button('Add title block')!)
    const made = scaleSaid(now)
    windowScale('50')
    expect(scaleSaid(now)).toBe('1:50')
    key('z', { ctrlKey: true })
    expect([scaleSaid(now), now().layouts![0].viewports[0].scale === 50]).toEqual([made, false])
    click(button('Add viewport')!)
    windowScale('7')
    expect(scaleSaid(now)).toBe('As noted')
    write('Scale', 'NTS')
    windowScale('9')
    expect(scaleSaid(now)).toBe('NTS')
  })

  it('takes a typed value back with Ctrl+Z from the field where Enter left the focus', () => {
    sheet()
    click(button('Add title block')!)
    const input = field('Drawing no.')
    input.focus()
    write('Drawing no.', 'P-001')
    expect(document.activeElement).toBe(input)
    undoHere()
    expect(input.value).toBe('-')
    expect(document.activeElement).toBe(input)
  })

  it('says the kept value after one the paper’s edge sends back, without a step to undo', () => {
    const now = sheet()
    act(() => void host.querySelector('.flowmat-drafting-window')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    write('Left (mm)', '999')
    const kept = now().layouts![0].viewports[0].x
    const before = now()
    write('Left (mm)', '999')
    expect(field('Left (mm)').value).toBe(String(kept))
    expect(now()).toBe(before)
  })

  it('has a field for the title block’s values only', () => {
    const now = sheet()
    click(button('Add title block')!)
    const fields = all<HTMLInputElement>('.flowmat-drafting-paper-fields input[size="12"]')
    expect(fields).toHaveLength(5)
    expect(now().layouts![0].elements.filter((element) => element.type === 'text')).toHaveLength(10)
  })

  it('draws the title block anew for another paper, its words kept', () => {
    const now = sheet()
    click(button('Add title block')!)
    write('Drawing no.', 'P-001')
    const paper = all<HTMLLabelElement>('label').find((entry) => entry.textContent!.trim().startsWith('Paper'))!.querySelector('select')!
    act(() => {
      paper.value = 'A4'
      paper.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const elements = now().layouts![0].elements
    expect(Math.max(...elements.map((element) => element.x + element.width))).toBeLessThanOrEqual(297 - 10 + 1e-9)
    expect(elements.some((element) => element.type === 'text' && element.text === 'P-001')).toBe(true)
  })

  it('saves the sheet as SVG under its name', () => {
    sheet()
    const made: Blob[] = []
    const create = vi.fn((blob: Blob) => (made.push(blob), 'blob:x'))
    const before = URL.createObjectURL
    URL.createObjectURL = create as typeof URL.createObjectURL
    URL.revokeObjectURL = () => {}
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('Layout1.svg')
    })
    click(button('Save SVG')!)
    expect([clicked.mock.calls.length, made[0].type]).toEqual([1, 'image/svg+xml'])
    clicked.mockRestore()
    URL.createObjectURL = before
  })

  const file = toDxf({
    ...createEmptyEditorDocument(),
    units: 'mm',
    elements: [createLineElement({ id: toElementId('m'), start: { x: 0, y: 0 }, end: { x: 10, y: 0 } })],
    layouts: [{ id: 'l', name: 'Sheet', paper: 'A4', landscape: true, viewports: [{ id: 'v', x: 10, y: 10, width: 50, height: 50, center: { x: 5, y: 0 }, scale: 1 }], elements: [] }],
  }).dxf

  it('brings a DXF file’s layouts in only where layouts are on', async () => {
    for (const layouts of [true, false]) {
      const shown = show({ layouts })
      await open(file)
      const read = shown.onChange.mock.calls[shown.onChange.mock.calls.length - 1][0] as EditorDocument
      expect(read.layouts?.map((entry) => entry.name)).toEqual(layouts ? ['Sheet'] : undefined)
      act(() => root!.unmount())
      host.remove()
    }
  })
})

describe('the properties window', () => {
  const two: EditorDocument = {
    ...drawing,
    layers: [createLayer({ id: 'w', name: 'Pipes' }), createLayer({ id: 'k', name: 'Kept', locked: true })],
    elements: [
      createLineElement({ id: toElementId('a'), start: { x: 100, y: 100 }, end: { x: 200, y: 100 } }),
      createLineElement({ id: toElementId('b'), start: { x: 100, y: 200 }, end: { x: 400, y: 200 } }),
    ],
  }
  function open() {
    let latest = two
    const changes = vi.fn()
    const onChange = (next: EditorDocument) => {
      latest = next
      changes()
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    click(button('Properties')!)
    return { now: () => latest, changes }
  }
  const field = (name: string) => all<HTMLLabelElement>('.flowmat-drafting-properties label').find((entry) => entry.textContent!.trim() === name)!.querySelector('input')!
  const write = (name: string, value: string) => {
    const input = field(name)
    act(() => input.focus())
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
  }
  const press = (name: string, extra: KeyboardEventInit = {}) =>
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })))
  const lengths = (now: () => EditorDocument) => now().elements.map((element) => element.width)

  it('shows what the chosen share, and takes one value to all of them as one step', () => {
    const { now, changes } = open()
    expect(host.textContent).toContain('Nothing is chosen.')
    point(150, 100)
    expect([field('X').value, field('End X').value, field('Length').value]).toEqual(['100', '200', '100'])
    for (const type of ['pointerdown', 'pointerup']) {
      act(() => void host.querySelector('svg.flowmat-editor-surface')!.dispatchEvent(new MouseEvent(type, { clientX: 150, clientY: 200, button: 0, shiftKey: true, bubbles: true })))
    }
    expect([field('X').value, field('Length').value, field('Length').placeholder]).toEqual(['100', '', 'Several values'])
    write('Length', '50')
    expect(lengths(now)).toEqual([50, 50])
    expect(changes).toHaveBeenCalledTimes(1)
    // The field keeps the focus, and Ctrl+Z from it takes the drawing back.
    expect(document.activeElement).toBe(field('Length'))
    press('z', { ctrlKey: true })
    expect(lengths(now)).toEqual([100, 300])
  })

  it('changes nothing for the value that is there, and keeps letters typed in a field from the commands', () => {
    const { changes } = open()
    point(150, 100)
    write('Length', '100')
    write('Length', 'abc')
    press('l')
    press('Delete')
    expect(changes).not.toHaveBeenCalled()
    // What is not a number stays to be put right.
    expect(field('Length').value).toBe('abc')
  })

  it('takes what was typed to what was chosen before a press on the drawing chooses something else', () => {
    const { now, changes } = open()
    point(150, 100)
    const input = field('Length')
    act(() => input.focus())
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '130')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // The second line, then nothing.
    point(150, 200)
    expect(lengths(now)).toEqual([130, 300])
    expect(field('Length').value).toBe('300')
    point(600, 600)
    expect(changes).toHaveBeenCalledTimes(1)
  })

  it('reads thousands set off by commas, and says why a value is not taken, leaving it in the field', () => {
    const { now, changes } = open()
    point(150, 100)
    for (const [typed, why] of [['abc', 'Not a number.'], ['0', 'Must be above 0.'], ['-5', 'Must be above 0.'], ['1,00', 'Not a number.']]) {
      write('Length', typed)
      // The reason is tied to the field and is no part of its name.
      const told = document.getElementById(field('Length').getAttribute('aria-describedby')!)!
      expect([field('Length').value, told.textContent!.trim()]).toEqual([typed, why])
    }
    expect(changes).not.toHaveBeenCalled()
    write('Length', '1,000')
    expect(lengths(now)).toEqual([1000, 300])
    expect(field('Length').value).toBe('1000')
    expect(field('Length').getAttribute('aria-describedby')).toBeNull()
  })

  it('puts the chosen on a layer and in a colour', () => {
    const { now } = open()
    point(150, 100)
    const select = host.querySelector<HTMLSelectElement>('.flowmat-drafting-properties select')!
    act(() => {
      select.value = 'w'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(now().elements[0].layerId).toBe('w')
    write('Colour', '#ff0000')
    expect((now().elements[0] as LineElement).style.stroke).toBe('#ff0000')
    // Onto a locked layer: it is to be read only from then on.
    const again = host.querySelector<HTMLSelectElement>('.flowmat-drafting-properties select')!
    act(() => {
      again.value = 'k'
      again.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(host.textContent).toContain('to be read only')
    expect(field('Length').disabled).toBe(true)
  })

  it('keeps the keyboard when undo takes the chosen element away', () => {
    const { now } = open()
    point(150, 100)
    write('Length', '50')
    press('z', { ctrlKey: true })
    expect(lengths(now)).toEqual([100, 300])
    expect(host.querySelector('.flowmat-drafting')!.contains(document.activeElement)).toBe(true)
  })
})

describe('the ELLIPSE tool', () => {
  it('is chosen by its button, asks in turn and draws one by points', () => {
    let latest: EditorDocument = { ...drawing, elements: [] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    click(button('Ellipse')!)
    expect(host.textContent).toContain('End of an axis')
    click(button('By centre (c)')!)
    expect(button('By centre (c)')!.getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('Centre of the ellipse')
    key('c')
    expect(host.textContent).toContain('End of an axis')
    point(300, 300)
    point(500, 300)
    point(400, 350)
    expect(latest.elements[0]).toMatchObject({ type: 'ellipse', x: 300, y: 250, width: 200, height: 100 })
  })
})

describe('editing a block’s definition', () => {
  const block = { id: 'mark', name: 'Mark', base: { x: 0, y: 0 }, elements: [createLineElement({ id: toElementId('l'), start: { x: 0, y: 0 }, end: { x: 100, y: 0 } })] }
  const two: EditorDocument = {
    ...drawing,
    nextElementSeq: 10,
    blocks: [block],
    elements: [
      createInsertElement(block, { id: toElementId('a'), at: { x: 100, y: 100 } }),
      createInsertElement(block, { id: toElementId('b'), at: { x: 100, y: 300 } }),
    ],
  }
  function open() {
    let latest = two
    const changes = vi.fn()
    const onChange = (next: EditorDocument) => {
      latest = next
      changes()
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    point(150, 100)
    click(all<HTMLButtonElement>('[role="tab"]').find((entry) => entry.getAttribute('data-group') === 'blocks')!)
    click(button('Edit block')!)
    return { now: () => latest, changes, fromOutside: (document: EditorDocument) => shown.again({ document, onChange }) }
  }
  const inner = () => host.querySelector<HTMLElement>('.flowmat-drafting-block-editor .flowmat-drafting')!
  const command = (...values: string[]) => {
    const input = inner().querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    for (const value of values) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => void input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    }
  }
  const save = () => click(button('Save and close')!)
  const heights = (now: () => EditorDocument) => now().elements.map((element) => element.height)

  it('opens the chosen insert’s block, and saving changes every insert as one step', () => {
    const { now, changes } = open()
    expect(host.textContent).toContain('Editing block: Mark')
    expect(document.activeElement).toBe(inner())
    command('line', '0,0', '0,50', '')
    expect(changes).not.toHaveBeenCalled()
    save()
    expect(host.querySelector('.flowmat-drafting-block-editor')).toBeNull()
    expect(changes).toHaveBeenCalledTimes(1)
    expect(now().blocks![0].elements).toHaveLength(2)
    expect(heights(now)).toEqual([50, 50])
    // Back on the drawing with the keyboard, one undo takes the whole edit back.
    expect(host.querySelector('.flowmat-drafting')!.contains(document.activeElement)).toBe(true)
    key('z', { ctrlKey: true })
    expect(heights(now)).toEqual([0, 0])
  })

  it('leaves the drawing as it was on Cancel, and on saving what was not changed', () => {
    const { now, changes } = open()
    const outer = () => host.querySelector<HTMLElement>('.flowmat-drafting')!
    // Nothing drawn: left at once.
    click(button('Cancel')!)
    expect(host.querySelector('.flowmat-drafting-block-editor')).toBeNull()
    click(button('Edit block')!)
    command('line', '0,0', '0,50', '')
    expect(outer().dataset.unsaved).toBe('true')
    click(button('Cancel')!)
    expect(host.textContent).toContain('not saved')
    click(button('Keep editing')!)
    expect(document.activeElement).toBe(inner())
    click(button('Cancel')!)
    click(button('Discard')!)
    expect(outer().dataset.unsaved).toBeUndefined()
    click(button('Edit block')!)
    save()
    expect(changes).not.toHaveBeenCalled()
    expect(now()).toBe(two)
  })

  it('keeps its keys to itself: undo and Delete there do not reach the drawing', () => {
    const { changes } = open()
    command('line', '0,0', '0,50', '')
    act(() => void inner().dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })))
    act(() => void inner().dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })))
    expect(changes).not.toHaveBeenCalled()
    save()
    expect(changes).not.toHaveBeenCalled()
  })

  it('refuses an empty block', () => {
    open()
    act(() => void inner().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })))
    act(() => void inner().dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })))
    save()
    expect(host.textContent).toContain('a block needs something in it')
  })

  it('says why when another removes the block and there is nothing to lose', () => {
    const paper = open()
    paper.fromOutside(drawing)
    expect(host.querySelector('.flowmat-drafting-block-editor')).toBeNull()
    expect(host.textContent).toContain('Another removed the block being edited.')
    expect(host.querySelector('.flowmat-drafting')!.contains(document.activeElement)).toBe(true)
  })

  it('stays open with the work when another removes the block, and makes it again on saving', () => {
    const paper = open()
    command('line', '0,0', '0,50', '')
    paper.fromOutside({ ...two, blocks: [], elements: [] })
    expect(host.textContent).toContain('saving makes it again')
    save()
    expect(paper.now().blocks!.map((entry) => entry.elements.length)).toEqual([2])
  })

  it('says so when another has changed the block meanwhile', () => {
    const paper = open()
    paper.fromOutside({ ...two, blocks: [{ ...block, name: 'Mark', elements: [] }] })
    expect(host.textContent).toContain('changed by another')
  })
})

describe('the diameter and ordinate tools', () => {
  it('are chosen by their buttons; the ordinate asks for its datum on d', () => {
    let latest: EditorDocument = { ...drawing, elements: [] }
    const onChange = (next: EditorDocument) => {
      latest = next
      shown.again({ document: next, onChange })
    }
    const shown = show({ document: latest })
    shown.again({ document: latest, onChange })
    click(button('Ordinate')!)
    key('d')
    expect(button('Datum (d)')!.getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('counts as 0')
    point(100, 500)
    point(300, 400)
    point(300, 200)
    expect(latest.elements[0]).toMatchObject({ type: 'dimension', kind: 'ordinate', axis: 'horizontal' })
    expect(button('Diameter')).toBeDefined()
  })
})
