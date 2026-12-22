import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import { toElementId } from '../model/ElementId'
import { findElementsInBox, findElementsWithin } from '../selection/SelectionManager'
import { measureDistance, measureElement } from './Measure'
import { bringToFront, sendToBack } from './Order'

const id = toElementId
const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 100, order: 1 })
const line = createLineElement({ id: id('l'), start: { x: 200, y: 0 }, end: { x: 300, y: 100 }, order: 2 })
const text = createTextElement({ id: id('t'), x: 0, y: 200, width: 50, height: 20, text: 'a', order: 3 })
const all = [rect, line, text]

describe('window and crossing selection', () => {
  it('takes only what is wholly inside a window', () => {
    expect(findElementsWithin(all, { x: -10, y: -10, width: 320, height: 150 })).toEqual([rect.id, line.id])
    expect(findElementsWithin(all, { x: -10, y: -10, width: 270, height: 150 })).toEqual([rect.id])
  })

  it('takes what a crossing box touches, by outline', () => {
    expect(findElementsInBox(all, { x: 90, y: 40, width: 30, height: 10 })).toEqual([rect.id])
    // Inside the rectangle without touching it, and beside the slanted line though within its box.
    expect(findElementsInBox(all, { x: 40, y: 40, width: 10, height: 10 })).toEqual([])
    expect(findElementsInBox(all, { x: 280, y: 5, width: 10, height: 10 })).toEqual([])
    expect(findElementsInBox(all, { x: 10, y: 205, width: 5, height: 5 })).toEqual([text.id])
  })
})

describe('measuring', () => {
  it('gives distance, offsets and the angle counterclockwise', () => {
    expect(measureDistance({ x: 0, y: 0 }, { x: 3, y: -4 })).toMatchObject({ distance: 5, dx: 3, dy: -4 })
    expect(measureDistance({ x: 0, y: 0 }, { x: 0, y: -1 }).angle).toBe(90)
    expect(measureDistance({ x: 0, y: 0 }, { x: 0, y: 1 }).angle).toBe(270)
  })

  it('measures outlines, arcs included, far from the origin too', () => {
    expect(measureElement(rect)).toEqual({ length: 400, area: 10000 })
    expect(measureElement({ ...rect, x: 1e9, y: 1e9 })).toEqual({ length: 400, area: 10000 })
    expect(measureElement(line)).toEqual({ length: Math.hypot(100, 100), area: null })
    const circle = createEllipseElement({ id: id('c'), x: 0, y: 0, width: 20, height: 20 })
    expect(measureElement(circle)!.area).toBeCloseTo(Math.PI * 100, 6)
    expect(measureElement(circle)!.length).toBeCloseTo(Math.PI * 20, 6)
    // A square with one side bulging out as a half circle.
    const bulged = createPolylineElement({
      id: id('p'), closed: true,
      points: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: -1 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
    })
    expect(measureElement(bulged)!.area).toBeCloseTo(100 + (Math.PI * 25) / 2, 6)
    expect(measureElement(text)).toBeNull()
  })
})

describe('draw order', () => {
  const doc: EditorDocument = { ...createEmptyEditorDocument(), elements: all }
  const ids = (document: EditorDocument) => document.elements.map((element) => element.id)

  it('brings to the front and sends to the back, keeping the rest', () => {
    expect(ids(bringToFront(doc, [rect.id]))).toEqual([line.id, text.id, rect.id])
    expect(ids(sendToBack(doc, [line.id, text.id]))).toEqual([line.id, text.id, rect.id])
    expect(bringToFront(doc, [])).toBe(doc)
    expect(bringToFront(doc, all.map((element) => element.id))).toBe(doc)
  })
})
