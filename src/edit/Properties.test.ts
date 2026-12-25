import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { createInsertElement } from '../model/Block'
import { createSymbolBlock } from '../model/Symbols'
import { toElementId } from '../model/ElementId'
import type { EditorElement } from '../model/EditorElement'
import { propertiesOf, setProperty, type PropertyKey } from './Properties'

const id = toElementId('a')
const pump = createSymbolBlock('pump', 'mm')

const value = (element: EditorElement, key: PropertyKey) => {
  const found = propertiesOf(element, [pump]).get(key)
  return found && Math.round(found.value * 1e6) / 1e6 + 0
}
const set = (element: EditorElement, key: PropertyKey, to: number) => setProperty(element, key, to, [pump])!

describe('PROPERTIES', () => {
  const line = createLineElement({ id, start: { x: 0, y: 0 }, end: { x: 30, y: -40 } })

  it('says a line by its ends, length and angle, y going up', () => {
    expect((['x', 'y', 'x2', 'y2', 'length', 'angle'] as const).map((key) => value(line, key))).toEqual([0, 0, 30, 40, 50, 53.130102])
  })

  it('moves one end of a line and keeps the other; length and angle turn about the start', () => {
    expect(value(set(line, 'x', 10), 'x2')).toBe(30)
    expect(value(set(line, 'y2', 100), 'y')).toBe(0)
    const longer = set(line, 'length', 100)
    expect([value(longer, 'x2'), value(longer, 'y2')]).toEqual([60, 80])
    const flat = set(line, 'angle', 0)
    expect([value(flat, 'x2'), value(flat, 'y2'), value(flat, 'length')]).toEqual([50, 0, 50])
  })

  it('sizes a circle about its centre and an ellipse by its half axes', () => {
    const circle = createEllipseElement({ id, x: 10, y: 10, width: 20, height: 20 })
    expect([value(circle, 'x'), value(circle, 'y'), value(circle, 'radius'), value(circle, 'rotation')]).toEqual([20, -20, 10, undefined])
    const bigger = set(circle, 'radius', 30)
    expect([value(bigger, 'x'), value(bigger, 'y'), bigger.width]).toEqual([20, -20, 60])
    const wide = set(circle, 'x', 0)
    expect(value(wide, 'x')).toBe(0)
    const oval = createEllipseElement({ id, x: 0, y: 0, width: 40, height: 20, rotation: 30 })
    expect([value(set(oval, 'radius-y', 5), 'x'), value(set(oval, 'radius-y', 5), 'radius-y'), value(oval, 'rotation')]).toEqual([20, 5, 330])
  })

  it('keeps a turned rectangle’s lower left corner as it is sized or turned', () => {
    const box = createRectangleElement({ id, x: 0, y: 0, width: 40, height: 20, rotation: 90 })
    const at = [value(box, 'x'), value(box, 'y')]
    for (const next of [set(box, 'width', 80), set(box, 'height', 5), set(box, 'rotation', 45)]) {
      expect([value(next, 'x'), value(next, 'y')]).toEqual(at)
    }
    expect(value(set(box, 'rotation', 45), 'rotation')).toBe(45)
  })

  it('keeps a text’s baseline start and a block’s base point', () => {
    const text = createTextElement({ id, x: 5, y: 10, width: 40, height: 20, text: 'PUMP', style: { fontSize: 10 } })
    const taller = set(text, 'text-height', 20)
    expect([value(taller, 'x'), value(taller, 'y'), value(taller, 'text-height')]).toEqual([5, -20, 20])
    const insert = createInsertElement(pump, { id, at: { x: 100, y: 50 }, rotation: 90 })
    expect([value(insert, 'x'), value(insert, 'y')]).toEqual([100, -50])
    const doubled = set(insert, 'scale', 2)
    expect([value(doubled, 'x'), value(doubled, 'y'), value(doubled, 'scale'), doubled.width]).toEqual([100, -50, 2, insert.width * 2])
  })

  it('sizes an arc about its centre', () => {
    const arc = createArcElement({ id, start: { x: 10, y: 0 }, through: { x: 0, y: -10 }, end: { x: -10, y: 0 } })
    expect([value(arc, 'x'), value(arc, 'y'), value(arc, 'radius')]).toEqual([0, 0, 10])
    const bigger = set(arc, 'radius', 25)
    expect([value(bigger, 'x'), value(bigger, 'y'), value(bigger, 'radius')]).toEqual([0, 0, 25])
  })

  it('refuses sizes of nothing and what an element does not have', () => {
    expect(setProperty(line, 'length', 0)).toBeNull()
    expect(setProperty(line, 'radius', 5)).toBeNull()
    expect(setProperty(line, 'x', Number.NaN)).toBeNull()
    const dimension = createDimensionElement({ id, kind: 'aligned', from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, offset: 5 })
    expect([...propertiesOf(dimension).keys()]).toEqual(['text-height'])
  })
})
