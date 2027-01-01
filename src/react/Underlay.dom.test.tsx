// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageElement } from '../elements/ImageElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { ImageElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { allowedImageUrl } from '../renderer/svg/ImageUrls'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { DraftingEditor, type DraftingEditorProps } from './DraftingEditor'

const PICTURE = 'data:image/png;base64,iVBORw0KGgo='
const underlay = (more: Partial<ImageElement> = {}): ImageElement => ({
  ...createImageElement({ id: toElementId('u'), source: { id: 'file-1', name: 'plan.png' }, pixels: { width: 400, height: 200 }, x: 100, y: 100, width: 400 }),
  ...more,
})

describe('the addresses a picture may be drawn from', () => {
  it('takes blob and data pictures, and nothing that reaches elsewhere', () => {
    for (const url of ['blob:https://x/1', 'data:image/png;base64,AA==', 'data:image/jpeg,AA', '/files/1.png', `${location.origin}/a.png`]) {
      expect(allowedImageUrl(url), url).toBe(true)
    }
    for (const url of ['https://elsewhere.test/a.png', '//elsewhere.test/a.png', 'data:image/svg+xml,<svg/>', 'data:image/SVG+xml;base64,AA', 'data:text/html,x', 'javascript:alert(1)', 'file:///etc/passwd']) {
      expect(allowedImageUrl(url), url).toBe(false)
    }
  })

  it('are all that an SVG is written with', () => {
    const document = { ...createEmptyEditorDocument(), elements: [underlay()] }
    expect(toSvgDocument(document, { images: () => PICTURE })).toContain(`<image href="${PICTURE}"`)
    for (const images of [undefined, () => null, () => 'https://elsewhere.test/a.png']) {
      const svg = toSvgDocument(document, { images })
      expect(svg).not.toContain('<image')
      expect(svg).toContain('plan.png')
    }
  })
})

describe('underlays in the editor', () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    host = window.document.body.appendChild(window.document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  let last: EditorDocument
  let changes: number
  function show(document: EditorDocument, images?: DraftingEditorProps['images'], readOnly = false) {
    last = document
    changes = 0
    function Host() {
      const [held, setHeld] = useState(document)
      return (
        <DraftingEditor document={held} images={images} readOnly={readOnly} onChange={(next) => {
          last = next
          changes += 1
          setHeld(next)
        }} />
      )
    }
    act(() => root.render(<Host />))
  }
  const settle = () => act(async () => { await new Promise((done) => setTimeout(done)) })
  const button = (name: string) => [...host.querySelectorAll('button')].find((entry) => entry.textContent === name)!
  const click = (element: Element) => act(() => (element as HTMLElement).click())
  const type = (value: string) => {
    const input = host.querySelector<HTMLInputElement>('.flowmat-drafting-input input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  }
  const openPanel = () => {
    click(button('View'))
    click(button('Underlays'))
  }
  const choose = async (label: string, file: File) => {
    const input = [...host.querySelectorAll('label')].find((entry) => entry.textContent!.startsWith(label))!.querySelector('input')!
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    act(() => void input.dispatchEvent(new Event('change', { bubbles: true })))
    await settle()
  }
  const images = () => last.elements.filter((element): element is ImageElement => element.type === 'image')
  const empty = (elements: EditorDocument['elements'] = []) => ({ ...createEmptyEditorDocument(), elements })

  it('shows the picture the host gives, asking once, and the frame without one', async () => {
    const resolve = vi.fn(async () => PICTURE)
    show(empty([underlay()]), { resolve })
    await settle()
    expect(host.querySelector('svg.flowmat-editor-surface image')!.getAttribute('href')).toBe(PICTURE)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledWith('file-1', undefined)
    act(() => root.unmount())
    root = createRoot(host)
    for (const refusing of [undefined, null, { resolve: async () => null }, { resolve: async () => 'https://elsewhere.test/a.png' }, { resolve: () => Promise.reject(new Error('no')) }]) {
      show(empty([underlay()]), refusing)
      await settle()
      expect(host.querySelector('svg.flowmat-editor-surface image')).toBeNull()
      expect(host.querySelector('svg.flowmat-editor-surface')!.textContent).toContain('plan.png')
    }
  })

  it('puts a chosen picture in at a corner and a width, under everything else', async () => {
    const add = vi.fn(async (file: File) => ({ id: 'kept', name: file.name, width: 300, height: 150 }))
    show(empty([underlay({ id: toElementId('other'), order: 1 })]), { resolve: async () => PICTURE, add })
    openPanel()
    await choose('Put in a picture', new File(['x'], 'floor.png', { type: 'image/png' }))
    type('0,0')
    type('600')
    const made = images().find((element) => element.source.id === 'kept')!
    // Typed points count upwards, and the corner is the lower left one.
    expect(made).toMatchObject({ x: 0, y: -300, width: 600, height: 300, pixels: { width: 300, height: 150 } })
    expect(made.order).toBeLessThan(1)
    expect(changes).toBe(1)
  })

  it('refuses other files, and says why the host could not keep one', async () => {
    const add = vi.fn(async () => { throw new Error('too large') })
    show(empty(), { resolve: async () => null, add })
    openPanel()
    await choose('Put in a picture', new File(['x'], 'a.svg', { type: 'image/svg+xml' }))
    expect(add).not.toHaveBeenCalled()
    expect(host.querySelector('output')!.textContent).toContain('Only PNG and JPEG')
    await choose('Put in a picture', new File(['x'], 'a.png', { type: 'image/png' }))
    expect(host.querySelector('output')!.textContent).toContain('too large')
    expect(changes).toBe(0)
  })

  it('fits the scale to a known length in one step, the first point staying', async () => {
    show(empty([underlay()]), { resolve: async () => PICTURE })
    openPanel()
    click(button('Fit the scale'))
    // Two points 100 apart, on the picture, that are really 250 apart.
    type('200,-200')
    type('300,-200')
    type('250')
    const [made] = images()
    expect(made.width).toBeCloseTo(1000, 9)
    expect(made.height).toBeCloseTo(500, 9)
    // The point that was (200, 200) is still there: a quarter of the way across and halfway down.
    expect([made.x + made.width / 4, made.y + made.height / 2]).toEqual([200, 200])
    expect(changes).toBe(1)
  })

  it('dims, locks, unlocks and removes from the panel', async () => {
    show(empty([underlay()]), { resolve: async () => PICTURE })
    openPanel()
    const select = host.querySelector<HTMLSelectElement>('[data-underlay] select')!
    act(() => {
      select.value = '50'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(images()[0].opacity).toBe(0.5)
    const lock = () => host.querySelector<HTMLInputElement>('[data-underlay] input[type="checkbox"]')!
    click(lock())
    expect(images()[0].locked).toBe(true)
    expect(button('Remove').disabled).toBe(true)
    expect(button('Fit the scale').disabled).toBe(true)
    click(lock())
    click(button('Remove'))
    expect(images()).toHaveLength(0)
  })

  it('offers no change while only looking', async () => {
    show(empty([underlay()]), { resolve: async () => PICTURE, add: vi.fn() }, true)
    openPanel()
    expect(host.querySelectorAll('[data-underlay] button, [data-underlay] input, [data-underlay] select')).toHaveLength(0)
    expect(host.textContent).not.toContain('Put in a picture')
  })
})
