import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../elements/EllipseElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createBlock, createInsertElement, pickElement } from '../model/Block'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { toElementId } from '../model/ElementId'
import { findTopmostElementAtPoint, hitTestElement } from './HitTest'

const id = toElementId
const none = { fill: 'none' }
const wall = createRectangleElement({ id: id('wall'), x: 0, y: 0, width: 1000, height: 600, style: none, order: 1 })
const machine = createRectangleElement({ id: id('machine'), x: 200, y: 200, width: 100, height: 80, order: 1 })

describe('picking hollow shapes', () => {
  it('lets what is inside a wall be picked, even when it is drawn under it', () => {
    expect(findTopmostElementAtPoint([machine, wall], { x: 220, y: 230 })?.id).toBe('machine')
    expect(findTopmostElementAtPoint([wall], { x: 220, y: 230 })).toBeNull()
    expect(findTopmostElementAtPoint([wall], { x: 3, y: 230 })?.id).toBe('wall')
  })

  it.each([
    ['rectangle', createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 100, cornerRadius: 20, rotation: 45, style: none })],
    ['circle', createEllipseElement({ id: id('c'), x: 0, y: 0, width: 100, height: 100, style: none })],
    ['ellipse', createEllipseElement({ id: id('e'), x: 0, y: 25, width: 100, height: 50, style: none })],
    ['polygon', createPolygonElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 100 }], style: none })],
  ])('hits a hollow %s near its outline only, unless it is filled or hatched', (_, element) => {
    const middle = { x: 50, y: 45 }
    expect(hitTestElement(element, middle)).toBe(false)
    expect(hitTestElement({ ...element, style: { ...element.style, fill: '#fff' } }, middle)).toBe(true)
    const hatch = { pattern: 'lines' as const, angle: 0, spacing: 5 }
    expect(hitTestElement({ ...element, style: { ...element.style, hatch } }, middle)).toBe(true)
  })

  it('finds the outline, closing side and turned corners included', () => {
    const triangle = createPolygonElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 100 }], style: none })
    expect(hitTestElement(triangle, { x: 25, y: 50 })).toBe(true)
    const turned = { ...wall, rotation: 90 }
    // Turned about (500, 300), its top edge now runs down the right side at x = 800.
    expect(hitTestElement(turned, { x: 800, y: 300 })).toBe(true)
  })

  it('picks the one drawn on top when the order is the same', () => {
    const under = { ...machine, id: id('under') }
    const over = { ...machine, id: id('over') }
    expect(findTopmostElementAtPoint([under, over], { x: 250, y: 240 })?.id).toBe('over')
  })

  it('picks a block by what it draws, not by its box', () => {
    const block = createBlock({ id: 'walls', name: 'Walls', base: { x: 0, y: 0 }, elements: [wall] })
    const insert = createInsertElement(block, { id: id('i'), at: { x: 0, y: 0 }, order: 2 })
    const document = { ...createEmptyEditorDocument(), blocks: [block], elements: [machine, insert] }
    expect(pickElement(document, { x: 250, y: 240 })?.id).toBe('machine')
    expect(pickElement(document, { x: 2, y: 240 })?.id).toBe('i')
    expect(pickElement(document, { x: 600, y: 400 })).toBeNull()
  })
})
