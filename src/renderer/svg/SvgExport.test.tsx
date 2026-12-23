import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SaxesParser } from 'saxes'
import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../../elements/EllipseElement'
import { createFreehandElement } from '../../elements/FreehandElement'
import { createGroupElement } from '../../elements/GroupElement'
import { createLineElement } from '../../elements/LineElement'
import { createPolygonElement } from '../../elements/PolygonElement'
import { createRectangleElement } from '../../elements/RectangleElement'
import { createTextElement } from '../../elements/TextElement'
import { createEmptyEditorDocument } from '../../model/EditorDocument'
import type { EditorElement } from '../../model/EditorElement'
import { toElementId } from '../../model/ElementId'
import { SvgEditorReadOnlyLayer } from '../../react/SvgEditorReadOnlyLayer'
import { SvgEditorSurface } from '../../react/SvgEditorSurface'
import { toSvgDocument, toSvgFragment } from './SvgExport'

const id = toElementId
const noStroke = { stroke: 'none' }

const rectangle = createRectangleElement({ id: id('rect'), x: 10, y: 20, width: 100, height: 50, cornerRadius: 4, opacity: 0.5, order: 1 })
const ellipse = createEllipseElement({ id: id('ellipse'), x: 0, y: 0, width: 40, height: 20, order: 2, style: { strokeStyle: 'dashed' } })
const polygon = createPolygonElement({ id: id('polygon'), points: [{ x: 0, y: 30 }, { x: 20, y: 0 }, { x: 40, y: 30 }], order: 3, style: { strokeStyle: 'dotted' } })
const line = createLineElement({ id: id('line'), start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, order: 4, style: { startArrow: 'arrow', endArrow: 'arrow' } })
const freehand = createFreehandElement({ id: id('freehand'), points: [{ x: 0, y: 0 }, { x: 5, y: 9 }, { x: 12, y: 3 }], order: 5 })
const text = createTextElement({ id: id('text'), x: 5, y: 6, width: 80, height: 20, text: 'hello', rotation: 30, order: 6 })
const group = createGroupElement({ id: id('group'), x: -500, y: -500, width: 10, height: 10, childIds: [rectangle.id, ellipse.id], order: 7 })
const all: EditorElement[] = [rectangle, ellipse, polygon, line, freehand, text, group]

interface Tag {
  name: string
  attrs: Record<string, string>
}

/** Throws unless the source is well-formed, namespace-correct XML; returns its elements and text. */
function parse(source: string) {
  const parser = new SaxesParser({ xmlns: true })
  const tags: Tag[] = []
  let characters = ''
  parser.on('error', (error) => {
    throw error
  })
  parser.on('opentag', (tag) => {
    tags.push({ name: tag.name, attrs: Object.fromEntries(Object.values(tag.attributes).map((a) => [a.name, a.value])) })
  })
  parser.on('text', (value) => {
    characters += value
  })
  parser.write(source).close()
  return { tags, characters }
}

const documentOf = (...elements: EditorElement[]) => ({ ...createEmptyEditorDocument(), elements })
const exportOf = (...elements: EditorElement[]) => parse(toSvgDocument(documentOf(...elements)))
const tagsNamed = (tags: Tag[], name: string) => tags.filter((tag) => tag.name === name)
const viewBoxOf = (element: EditorElement, padding = 0) =>
  parse(toSvgDocument(documentOf(element), { padding })).tags[0].attrs.viewBox.split(' ').map(Number)

describe('toSvgFragment', () => {
  it.each([
    [rectangle, 'rect', { width: '100', height: '50', rx: '4', fill: '#ffffff', 'stroke-width': '1' }],
    [ellipse, 'ellipse', { cx: '20', cy: '10', rx: '20', ry: '10', 'stroke-dasharray': '8 6' }],
    [polygon, 'polygon', { points: '0,30 20,0 40,30', 'stroke-dasharray': '2 5' }],
    [line, 'line', { x1: '0', x2: '100', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' }],
    [freehand, 'path', { d: 'M 0 0 L 5 9 L 12 3', fill: 'none', 'stroke-linejoin': 'round' }],
    [text, 'text', { y: '14', 'font-size': '14', 'font-weight': '400', 'font-family': 'Inter, system-ui, sans-serif' }],
  ])('writes $type', (element, tag, attrs) => {
    expect(tagsNamed(exportOf(element).tags, tag)[0].attrs).toMatchObject(attrs)
  })

  it('keeps the element transform and opacity on the wrapping group', () => {
    const tags = exportOf(rectangle, text).tags
    expect(tags.filter((tag) => tag.name === 'g').map((tag) => tag.attrs).slice(1)).toEqual([
      { transform: 'translate(10 20)', opacity: '0.5' },
      { transform: 'translate(5 6) rotate(30 40 10)', opacity: '1' },
    ])
  })

  it('writes nothing for a group', () => {
    expect(toSvgFragment([group])).toEqual({ defs: '', content: '<g/>', bounds: null })
  })

  it('leaves out hidden elements and paints in order', () => {
    const hidden = { ...ellipse, hidden: true }
    const { content } = toSvgFragment([text, hidden, rectangle])
    expect(content).not.toContain('<ellipse')
    expect(content.indexOf('<rect')).toBeLessThan(content.indexOf('<text'))
  })

  it('draws the same shapes and attributes as the read-only layer', () => {
    // Markers are left out of this comparison: the screen uses one `context-stroke` marker, a file one per colour.
    const elements = all.map((element) =>
      element.type === 'line' ? { ...element, style: { ...element.style, startArrow: 'none' as const, endArrow: 'none' as const } } : element,
    )
    const screen = parse(renderToStaticMarkup(createElement(SvgEditorReadOnlyLayer, { document: documentOf(...elements) })))
    const exported = parse(toSvgFragment(elements).content)
    const drawn = (tags: Tag[]) =>
      tags
        .filter((tag) => tag.name !== 'svg' && tag.attrs.transform !== 'translate(0 0) scale(1)' && Object.keys(tag.attrs).length > 0)
        .map(({ name, attrs }) => {
          const { class: _class, 'data-element-id': _id, ...rest } = attrs
          // On screen ink and paper go through variables that fall back to the element's own colour.
          const plain = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, value.replace(/^var\(--flowmat-(?:ink|paper), (.*)\)$/, '$1')]))
          return { name, attrs: plain }
        })

    expect(drawn(exported.tags)).toEqual(drawn(screen.tags))
    expect(exported.characters).toBe(screen.characters)
  })
})

describe('layers', () => {
  it('look the same on screen and in the export', () => {
    const layers = [
      { id: 'red', name: 'Red', visible: true, locked: false, color: '#ff0000' },
      { id: 'off', name: 'Off', visible: false, locked: false },
    ]
    const elements: EditorElement[] = [{ ...rectangle, layerId: 'red', byLayer: { color: true } }, { ...ellipse, layerId: 'off' }]
    const document = { ...documentOf(...elements), layers }
    const screen = renderToStaticMarkup(createElement(SvgEditorReadOnlyLayer, { document }))
    const surface = renderToStaticMarkup(createElement(SvgEditorSurface, { document: { ...document, selectedIds: [ellipse.id] } }))
    for (const markup of [screen, surface, toSvgDocument(document)]) {
      expect(markup).toContain('stroke="#ff0000"')
      expect(markup).not.toContain('<ellipse')
    }
    expect(surface).not.toContain('flowmat-editor-selection')
  })
})

describe('arrow markers', () => {
  const red = { ...line, id: id('red'), style: { ...line.style, stroke: '#ff0000' } }

  it('defines one marker per colour, filled with it, and refers to it', () => {
    const { tags } = exportOf(line, red, { ...red, id: id('again') })
    const markers = tagsNamed(tags, 'marker')
    expect(markers).toHaveLength(2)
    expect(tagsNamed(tags, 'path').map((path) => path.attrs.fill)).toEqual(['#111827', '#ff0000'])
    for (const element of tagsNamed(tags, 'line')) {
      const marker = markers.find((item) => element.attrs['marker-end'] === `url(#${item.attrs.id})`)
      expect(marker).toBeDefined()
      expect(element.attrs['marker-start']).toBe(element.attrs['marker-end'])
    }
  })

  it('puts the prefix in front of the ids', () => {
    const markerId = (idPrefix: string) => tagsNamed(parse(`<svg>${toSvgFragment([line], { idPrefix }).defs}</svg>`).tags, 'marker')[0].attrs.id
    expect(markerId('a-')).toBe('a-flowmat-editor-arrow-_23_111827')
    expect(markerId('b-')).not.toBe(markerId('a-'))
    expect(markerId('1) "x')).toMatch(/^[A-Za-z_][A-Za-z0-9_-]*$/)
  })

  it('adds no defs without arrows', () => {
    expect(toSvgFragment([rectangle, freehand]).defs).toBe('')
  })
})

describe('untrusted values', () => {
  const hostile = `"/><script>alert('&')</script><x y="`

  it('escapes text', () => {
    const { tags, characters } = exportOf({ ...text, text: hostile })
    expect(tagsNamed(tags, 'script')).toHaveLength(0)
    expect(characters).toBe(hostile)
  })

  it('escapes style values, the background and the id prefix', () => {
    const elements: EditorElement[] = [
      { ...rectangle, style: { ...rectangle.style, fill: hostile, stroke: hostile } },
      { ...line, style: { ...line.style, stroke: hostile } },
      { ...text, style: { ...text.style, color: hostile, fontFamily: hostile } },
    ]
    const { tags } = parse(toSvgDocument(documentOf(...elements), { background: hostile, idPrefix: hostile }))
    expect(tagsNamed(tags, 'script')).toHaveLength(0)
    expect(tagsNamed(tags, 'x')).toHaveLength(0)
    expect(tagsNamed(tags, 'text')[0].attrs['font-family']).toBe(hostile)
  })

  it('drops characters XML cannot hold', () => {
    const { characters } = exportOf({ ...text, text: 'a\u0000\u0008\u000B\uD800\uFFFEb 😀\tc' })
    expect(characters).toBe('ab 😀\tc')
  })

  it('writes a valid file for numbers that are not finite or out of range', () => {
    const broken = all.map((element) => ({
      ...element,
      x: Number.NaN,
      y: Number.POSITIVE_INFINITY,
      width: -1,
      height: Number.NaN,
      rotation: Number.NEGATIVE_INFINITY,
      opacity: Number.NaN,
    })) as EditorElement[]
    const points = [{ x: Number.NaN, y: 1e308 }, { x: -1e308, y: 0 }, { x: 1, y: 1 }]
    broken.push({ ...polygon, id: id('p2'), points }, { ...line, id: id('l2'), start: points[0], end: points[1] })
    const source = toSvgDocument(documentOf(...broken), { padding: Number.NaN })
    parse(source)
    expect(source).not.toMatch(/NaN|Infinity|="-\d*\.?\d+" (width|height)/)
  })
})

describe('toSvgDocument', () => {
  it('opens on its own', () => {
    const root = exportOf(rectangle).tags[0]
    expect(root.name).toBe('svg')
    expect(root.attrs.xmlns).toBe('http://www.w3.org/2000/svg')
  })

  it('writes a valid file for an empty document', () => {
    const { tags } = parse(toSvgDocument(createEmptyEditorDocument()))
    expect(tags[0].attrs).toMatchObject({ viewBox: '-16 -16 32 32', width: '32', height: '32' })
    expect(viewBoxOf({ ...rectangle, hidden: true })).toEqual([0, 0, 1, 1])
  })

  it('keeps an area when elements have no size', () => {
    const flat = createRectangleElement({ id: id('flat'), x: 3, y: 4, width: 0, height: 0 })
    expect(viewBoxOf(flat)).toEqual([0, 0, 1, 1])
    for (const element of all) exportOf({ ...element, width: 0, height: 0 })
  })

  it('fits the viewBox to the drawing, padding and stroke included', () => {
    expect(viewBoxOf(rectangle)).toEqual([9.5, 19.5, 101, 51])
    expect(viewBoxOf(rectangle, 10)).toEqual([-0.5, 9.5, 121, 71])
  })

  it('fits rotated elements', () => {
    const turned = createRectangleElement({ id: id('turned'), x: 0, y: 0, width: 100, height: 20, rotation: 90, style: noStroke })
    expect(viewBoxOf(turned)).toEqual([40, -40, 20, 100])
    const round = createEllipseElement({ id: id('round'), x: 0, y: 0, width: 100, height: 100, rotation: 45, style: noStroke })
    expect(viewBoxOf(round)).toEqual([0, 0, 100, 100])
    const slanted = createLineElement({ id: id('slanted'), start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, rotation: 90, style: noStroke })
    expect(viewBoxOf(slanted)).toEqual([50, -50, 1, 100])
  })

  it('makes room for arrowheads', () => {
    const [x, y, width, height] = viewBoxOf({ ...line, style: { ...line.style, strokeWidth: 2 } })
    expect([x, width]).toEqual([-1.2, 102.4])
    expect([y, height]).toEqual([-6, 12])
  })

  it('paints the background behind the drawing over the whole viewBox', () => {
    const source = toSvgDocument(documentOf(rectangle), { background: '#000000', padding: 0 })
    const background = tagsNamed(parse(source).tags, 'rect')[0].attrs
    expect(background).toEqual({ x: '9.5', y: '19.5', width: '101', height: '51', fill: '#000000' })
  })

  it('does not apply the camera', () => {
    const moved = { ...documentOf(rectangle), camera: { x: 999, y: 999, zoom: 3 } }
    expect(toSvgDocument(moved)).toBe(toSvgDocument(documentOf(rectangle)))
  })
})
