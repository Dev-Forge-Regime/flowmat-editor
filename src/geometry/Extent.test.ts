import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { getDrawnElements } from '../model/Block'
import { toElementId } from '../model/ElementId'
import { SvgEditorSurface } from '../react/SvgEditorSurface'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { boxesMeet, getPaintExtent, getSnapExtent } from './Extent'

const id = toElementId
const at = (x: number, y: number) => ({ x, y })
const contains = (box: ReturnType<typeof getPaintExtent>, x: number, y: number) => boxesMeet(box, { x, y, width: 0, height: 0 }, 1e-6)

describe('paint extent', () => {
  it('holds turned shapes and arcs', () => {
    const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 20, rotation: 90 })
    expect(contains(getPaintExtent(rect), 50, -40)).toBe(true)
    expect(contains(getPaintExtent(rect), 5, 10)).toBe(false)
    for (const rotation of [0, 30]) {
      // A half circle that bulges well past its chord.
      const arc = { ...createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0, bulge: 1 }, at(100, 0)] }), rotation }
      const middle = -(rotation * Math.PI) / 180
      expect(contains(getPaintExtent(arc), 50 + 50 * Math.sin(middle), 25 + 25 * Math.cos(middle))).toBe(true)
    }
  })

  it('reaches a flat arc’s centre for snapping only', () => {
    const flat = createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0, bulge: 0.05 }, at(100, 0)] })
    const center = findObjectSnap([flat], at(50, -498.75), { radius: 2, kinds: ['center'] })
    expect(center?.kind).toBe('center')
    expect(contains(getSnapExtent(flat), center!.point.x, center!.point.y)).toBe(true)
    expect(contains(getPaintExtent(flat), center!.point.x, center!.point.y)).toBe(false)
  })

  it('is generous with text and dimensions', () => {
    const text = createTextElement({ id: id('t'), x: 0, y: 0, width: 10, height: 10, text: '가나다라마바사' })
    expect(getPaintExtent(text).width).toBeGreaterThan(90)
    const dimension = createDimensionElement({ id: id('d'), from: at(0, 0), to: at(10, 0), offset: 30, kind: 'linear' })
    expect(contains(getPaintExtent(dimension), 5, -45)).toBe(true)
  })
})

describe('large drawings', () => {
  const near = createLineElement({ id: id('near'), start: at(0, 0), end: at(100, 100) })
  const far = createLineElement({ id: id('far'), start: at(90000, 0), end: at(90100, 100) })
  const document = { ...createEmptyEditorDocument(), elements: [near, far] }

  it('leaves out of the page what is far from the view, only when asked', () => {
    const markup = (cull: boolean, camera = document.camera) =>
      renderToStaticMarkup(createElement(SvgEditorSurface, { document: { ...document, camera }, cull }))
    expect(markup(true)).toContain('data-element-id="near"')
    expect(markup(true)).not.toContain('data-element-id="far"')
    expect(markup(true, { x: -89000, y: 0, zoom: 1 })).toContain('data-element-id="far"')
    expect(markup(false)).toContain('data-element-id="far"')
  })

  it('still exports all of it', () => {
    expect(toSvgDocument(document).match(/<line /g)).toHaveLength(2)
  })

  it('opens the drawing once for the same document', () => {
    expect(getDrawnElements(document)).toBe(getDrawnElements({ ...document, camera: { x: 5, y: 5, zoom: 2 } }))
    expect(getDrawnElements({ ...document, elements: [near] })).toHaveLength(1)
  })
})
