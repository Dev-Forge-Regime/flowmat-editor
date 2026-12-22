import { describe, expect, it } from 'vitest'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement, createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import type { Vec2 } from '../geometry/Vec2'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { toElementId } from '../model/ElementId'
import { getElementPath } from './Path'
import { extendElement, trimElement } from './Trim'

const id = toElementId
const next = () => id('second')
const line = (name: string, x1: number, y1: number, x2: number, y2: number) =>
  createLineElement({ id: id(name), start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })
const vertical = (x: number) => line(`v${x}`, x, -100, x, 100)
const target = line('t', 0, 0, 100, 0)

const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0
const points = (element: EditorElement) => getElementPath(element)!.points.map((p) => [round(p.x), round(p.y)])

function valid(elements: EditorElement[]) {
  const doc = { ...createEmptyEditorDocument(), elements: elements.map((element, i) => ({ ...element, id: id(`e${i}`) })) }
  expect(() => deserializeEditorDocument(serializeEditorDocument(doc))).not.toThrow()
}

describe('trimElement', () => {
  it('removes the piece between the two nearest crossings', () => {
    const result = trimElement(target, [vertical(30), vertical(70)], { x: 50, y: 1 }, next)!
    expect(result.map(points)).toEqual([[[0, 0], [30, 0]], [[70, 0], [100, 0]]])
    expect(result.map((element) => element.id)).toEqual([target.id, id('second')])
    valid(result)
  })

  it('removes an end when there is a crossing on one side only', () => {
    expect(trimElement(target, [vertical(30)], { x: 10, y: 0 }, next)!.map(points)).toEqual([[[30, 0], [100, 0]]])
    expect(trimElement(target, [vertical(30)], { x: 90, y: 0 }, next)!.map(points)).toEqual([[[0, 0], [30, 0]]])
  })

  it('does nothing without a crossing inside the target', () => {
    expect(trimElement(target, [vertical(0), vertical(200), target], { x: 50, y: 0 }, next)).toBeNull()
    expect(trimElement(target, [{ ...vertical(30), hidden: true }], { x: 50, y: 0 }, next)).toBeNull()
  })

  it('keeps arrowheads and bindings only on the ends that stay', () => {
    const arrow = {
      ...target,
      style: { ...target.style, startArrow: 'arrow' as const, endArrow: 'arrow' as const },
      endBinding: { elementId: id('x'), anchor: 'left' as const },
    }
    const [first, second] = trimElement(arrow, [vertical(30), vertical(70)], { x: 50, y: 0 }, next)!
    expect(first).toMatchObject({ style: { startArrow: 'arrow', endArrow: 'none' }, endBinding: null })
    expect(second).toMatchObject({ style: { startArrow: 'none', endArrow: 'arrow' }, endBinding: arrow.endBinding })
  })

  it('opens a rectangle and turns a circle into an arc', () => {
    const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 100 })
    const [opened] = trimElement(rect, [vertical(30), vertical(70)], { x: 50, y: 0 }, next)!
    expect(opened).toMatchObject({ type: 'polyline', closed: false, style: { fill: 'none' } })
    expect(opened).not.toHaveProperty('cornerRadius')
    // Both cutters cross the bottom edge too, which stays because only the picked piece goes.
    expect(points(opened)).toEqual([[70, 0], [100, 0], [100, 100], [0, 100], [0, 0], [30, 0]])
    valid([opened])

    const circle = createEllipseElement({ id: id('c'), x: 0, y: 0, width: 100, height: 100 })
    const [arc] = trimElement(circle, [line('h', -10, 50, 110, 50)], { x: 50, y: 0 }, next)!
    expect(points(arc)).toEqual([[100, 50], [0, 50]])
    expect(arc.type === 'polyline' && arc.points[0].bulge).toBeCloseTo(-1, 9)
    expect(round(arc.height)).toBe(50)
    valid([arc])
  })

  it('needs two crossings on a closed shape', () => {
    const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 100 })
    expect(trimElement(rect, [line('s', 50, -10, 50, 10)], { x: 10, y: 0 }, next)).toBeNull()
  })

  it('cuts an arc at a crossing', () => {
    const arc = createArcElement({ id: id('a'), start: { x: 0, y: 0 }, through: { x: 50, y: 50 }, end: { x: 100, y: 0 } })
    const [kept] = trimElement(arc, [vertical(50)], { x: 90, y: 20 }, next)!
    expect(points(kept)).toEqual([[0, 0], [50, 50]])
  })
})

describe('extendElement', () => {
  const at = (x: number, y = 0): Vec2 => ({ x, y })

  it('lengthens the picked end to the first boundary', () => {
    const boundaries = [vertical(150), vertical(130), vertical(-20), vertical(50)]
    expect(points(extendElement(target, boundaries, at(95))!)).toEqual([[0, 0], [130, 0]])
    expect(points(extendElement(target, boundaries, at(5))!)).toEqual([[-20, 0], [100, 0]])
  })

  it('gives nothing when no boundary lies ahead', () => {
    expect(extendElement(target, [vertical(50)], at(95))).toBeNull()
    expect(extendElement(target, [line('far', 130, 10, 130, 90)], at(95))).toBeNull()
  })

  it('follows an arc round', () => {
    const quarter = createArcElement({
      id: id('a'), start: { x: 100, y: 0 }, through: { x: 100 * Math.SQRT1_2, y: 100 * Math.SQRT1_2 }, end: { x: 0, y: 100 },
    })
    const longer = extendElement(quarter, [line('h', -200, 0, -50, 0)], at(0, 100))!
    expect(points(longer)).toEqual([[100, 0], [-100, 0]])
    expect(longer.type === 'polyline' && longer.points[0].bulge).toBeCloseTo(-1, 9)
    const back = extendElement(quarter, [vertical(0)], at(100, 0))!
    expect(points(back)).toEqual([[0, -100], [0, 100]])
  })

  it('extends the end segment of a polyline', () => {
    const bent = createPolylineElement({ id: id('p'), points: [at(0, 50), at(0), at(100)] })
    expect(points(extendElement(bent, [vertical(120)], at(100))!)).toEqual([[0, 50], [0, 0], [120, 0]])
  })
})
