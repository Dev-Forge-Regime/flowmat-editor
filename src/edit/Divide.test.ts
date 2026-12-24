import { describe, expect, it } from 'vitest'
import { createConstructionLine } from '../elements/ConstructionElements'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement, createPolylineElement, createSplineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { toCanvasPoint } from '../geometry/Placement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import { serializeEditorDocument } from '../model/EditorDocumentSerializer'
import type { DimensionElement, EditorElement, PolylineElement } from '../model/EditorElement'
import { createLayer } from '../model/EditorLayer'
import { toElementId } from '../model/ElementId'
import { createSymbolBlock } from '../model/Symbols'
import { findCommand } from '../tools/Commands'
import { modifyAt, startModify, type ModifyCommand } from '../tools/ModifyTool'
import { dividePlaces, lengthenElement, measuredPath, measurePlaces } from './Divide'
import { getElementPath } from './Path'

const id = toElementId
const line = createLineElement({ id: id('l'), start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, order: 1 })
const holding = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements })
const at = (element: EditorElement) => measuredPath(element)!
const points = (places: ReturnType<typeof dividePlaces>) =>
  places!.map((place) => [Math.round(place.at.x * 1e6) / 1e6 + 0, Math.round(place.at.y * 1e6) / 1e6 + 0, Math.round(place.angle * 1e6) / 1e6 + 0])
const ends = (element: EditorElement) => {
  const path = getElementPath(element)!.points
  return [path[0], path[path.length - 1]].map(({ x, y }) => [Math.round(x * 1e6) / 1e6 + 0, Math.round(y * 1e6) / 1e6 + 0])
}
const click = (command: ModifyCommand, document: EditorDocument, x: number, y: number) =>
  modifyAt(startModify(command), document, { x, y }, { tolerance: 3 }).document

describe('DIVIDE and MEASURE', () => {
  it('cut a line into parts and step along it from the end nearer the click', () => {
    expect(points(dividePlaces(at(line), 4))).toEqual([[25, 0, 0], [50, 0, 0], [75, 0, 0]])
    expect(points(measurePlaces(at(line), 30))).toEqual([[30, 0, 0], [60, 0, 0], [90, 0, 0]])
    expect(points(measurePlaces(at(line), 30, true))).toEqual([[70, 0, 0], [40, 0, 0], [10, 0, 0]])
    // Rounding does not lose the last whole step.
    expect(measurePlaces(at(createLineElement({ id: id('m'), start: { x: 0, y: 0 }, end: { x: 0.3, y: 0 } })), 0.1)).toHaveLength(3)
    expect(dividePlaces(at(line), 1)).toBeNull()
    expect(measurePlaces(at(line), 0)).toBeNull()
    expect(measurePlaces(at(line), 1e-6)).toBeNull()
  })

  it('walk arcs, circles, closed outlines and splines by their length', () => {
    const circle = createEllipseElement({ id: id('c'), x: 0, y: 0, width: 100, height: 100 })
    expect(dividePlaces(at(circle), 4)).toHaveLength(4)
    expect(at(circle).length).toBeCloseTo(Math.PI * 100)
    const half = createArcElement({ id: id('a'), start: { x: 0, y: 0 }, through: { x: 50, y: -50 }, end: { x: 100, y: 0 } })
    expect(points(dividePlaces(at(half), 2))).toEqual([[50, -50, 0]])
    const box = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 40, height: 40 })
    expect(points(measurePlaces(at(box), 40))).toEqual([[40, 0, 0], [40, 40, 90], [0, 40, 180]])
    const spline = createSplineElement({ id: id('s'), spline: { degree: 3, fit: [{ x: 0, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 0 }] } })
    const [middle] = dividePlaces(at(spline), 2)!
    expect(middle.at.x).toBeCloseTo(50)
    expect(measuredPath(createConstructionLine({ id: id('x'), type: 'xline', base: { x: 0, y: 0 }, through: { x: 1, y: 0 } }))).toBeNull()
  })

  it('put points, or blocks turned with the path, on the current layer', () => {
    const made = click({ type: 'divide', count: 4, layerId: 'n' }, holding(line), 50, 0)
    expect(made.elements.slice(1).map((element) => [element.type, element.x, element.layerId])).toEqual([['point', 25, 'n'], ['point', 50, 'n'], ['point', 75, 'n']])
    expect(new Set(made.elements.map((element) => element.id)).size).toBe(4)

    const column = createSymbolBlock('column', 'mm')
    const upright = createLineElement({ id: id('v'), start: { x: 0, y: 0 }, end: { x: 0, y: 100 } })
    const placed = click({ type: 'measure-place', length: 40, blockId: column.id, align: true }, { ...holding(upright), blocks: [column] }, 0, 95)
    // From the clicked end: 40 and 80 up from the bottom.
    expect(placed.elements.slice(1).map((element) => [element.type, element.rotation])).toEqual([['insert', 90], ['insert', 90]])
    expect(click({ type: 'divide', count: 3, blockId: 'missing' }, holding(line), 50, 0).elements).toHaveLength(1)
    // Nothing new needs a newer form.
    expect(JSON.parse(serializeEditorDocument(holding(line))).schemaVersion).toBe(1)
  })
})

describe('LENGTHEN', () => {
  it('lengthens or shortens a line at the end nearer the click', () => {
    expect(ends(lengthenElement(line, { x: 90, y: 0 }, { type: 'delta', value: 20 })!)).toEqual([[0, 0], [120, 0]])
    expect(ends(lengthenElement(line, { x: 10, y: 0 }, { type: 'delta', value: 20 })!)).toEqual([[-20, 0], [100, 0]])
    expect(ends(lengthenElement(line, { x: 90, y: 0 }, { type: 'percent', value: 50 })!)).toEqual([[0, 0], [50, 0]])
    expect(ends(lengthenElement(line, { x: 10, y: 0 }, { type: 'total', value: 30 })!)).toEqual([[70, 0], [100, 0]])
    expect(lengthenElement(line, { x: 90, y: 0 }, { type: 'delta', value: -100 })).toBeNull()
    expect(lengthenElement(createRectangleElement({ id: id('r'), x: 0, y: 0, width: 4, height: 4 }), { x: 0, y: 0 }, { type: 'delta', value: 1 })).toBeNull()
  })

  it('goes on round an arc’s circle, drops whole pieces of a polyline and keeps a spline from growing', () => {
    const quarter = createArcElement({ id: id('a'), start: { x: 10, y: 0 }, through: { x: Math.SQRT1_2 * 10, y: Math.SQRT1_2 * 10 }, end: { x: 0, y: 10 } })
    const longer = lengthenElement(quarter, { x: 0, y: 10 }, { type: 'percent', value: 200 })!
    expect(ends(longer)).toEqual([[10, 0], [-10, 0]])
    expect(lengthenElement(quarter, { x: 0, y: 10 }, { type: 'percent', value: 400 })).toBeNull()
    const bent = createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] })
    expect(ends(lengthenElement(bent, { x: 10, y: 10 }, { type: 'total', value: 5 })!)).toEqual([[0, 0], [5, 0]])
    expect(ends(lengthenElement(bent, { x: 0, y: 0 }, { type: 'delta', value: -15 })!)).toEqual([[10, 5], [10, 10]])
    const spline = createSplineElement({ id: id('s'), spline: { degree: 3, fit: [{ x: 0, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 0 }] } })
    expect(lengthenElement(spline, { x: 100, y: 0 }, { type: 'delta', value: 5 })).toBeNull()
    expect((lengthenElement(spline, { x: 100, y: 0 }, { type: 'delta', value: -5 }) as PolylineElement).spline).toBeUndefined()
  })

  it('is not led astray by vertices on top of each other, at either end, several of them or after an arc', () => {
    const cases = [
      [[0, 0], [10, 0], [10, 0]],
      [[0, 0], [0, 0], [10, 0]],
      [[0, 0], [0, 0], [0, 0], [10, 0], [10, 0], [10, 0]],
    ].map((list) => createPolylineElement({ id: id('p'), points: list.map(([x, y]) => ({ x, y })) }))
    const arced = createPolylineElement({ id: id('q'), points: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }, { x: 10, y: 0 }] })
    for (const element of [...cases, arced]) {
      for (const end of [0, 10]) {
        for (const value of [5, -5]) {
          const made = lengthenElement(element, { x: end, y: 0 }, { type: 'delta', value }) as PolylineElement
          expect(made).not.toBeNull()
          const numbers = [made.x, made.y, made.width, made.height, ...made.points.flatMap((point) => [point.x, point.y, point.bulge ?? 0])]
          expect(numbers.every(Number.isFinite)).toBe(true)
          expect(measuredPath(made)!.length).toBeCloseTo(measuredPath(element)!.length + value)
        }
      }
    }
    const nothing = createPolylineElement({ id: id('z'), points: [{ x: 1, y: 1 }, { x: 1, y: 1 }] })
    expect(lengthenElement(nothing, { x: 1, y: 1 }, { type: 'delta', value: 5 })).toBeNull()
  })

  it('says why it did nothing', () => {
    const refused = (command: ModifyCommand, element: EditorElement, x = 50, y = 0) =>
      modifyAt(startModify(command), holding(element), { x, y }, { tolerance: 3 }).refused
    expect(refused({ type: 'lengthen', change: { type: 'delta', value: Number.NaN } }, line)).toBe('value')
    expect(refused({ type: 'lengthen', change: { type: 'delta', value: -9999 } }, line)).toBe('length')
    expect(refused({ type: 'divide', count: 1 }, line)).toBe('count')
    expect(refused({ type: 'divide', count: 6000 }, line)).toBe('count')
    expect(refused({ type: 'measure-place', length: 500 }, line)).toBe('length')
    const spline = createSplineElement({ id: id('s'), spline: { degree: 3, fit: [{ x: 0, y: 0 }, { x: 100, y: 0 }] } })
    expect(refused({ type: 'lengthen', change: { type: 'delta', value: 5 } }, spline)).toBe('spline')
    const oval = createEllipseElement({ id: id('e'), x: 0, y: 0, width: 100, height: 40 })
    expect(refused({ type: 'divide', count: 4 }, oval, 100, 20)).toBe('object')
    expect(refused({ type: 'divide', count: 4 }, line)).toBeUndefined()
  })

  it('takes its dimensions with it and leaves a locked layer alone', () => {
    const dimension = createDimensionElement({
      id: id('d'), from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 10, order: 2,
      anchors: { from: { elementId: id('l'), grip: 'vertex-0' }, to: { elementId: id('l'), grip: 'vertex-1' } },
    })
    const made = click({ type: 'lengthen', change: { type: 'delta', value: 20 } }, holding(line, dimension), 90, 0)
    const measured = made.elements[1] as DimensionElement
    expect(toCanvasPoint(measured)(measured.to).x).toBeCloseTo(120)
    const locked = { ...holding({ ...line, layerId: 'w' }), layers: [createLayer({ id: 'w', name: 'W', locked: true })] }
    expect(click({ type: 'lengthen', change: { type: 'delta', value: 20 } }, locked, 90, 0)).toBe(locked)
    expect(click({ type: 'divide', count: 3 }, locked, 50, 0)).toBe(locked)
  })

  it('is called as in AutoCAD', () => {
    expect(['div', 'me', 'measure', 'len', 'dist'].map(findCommand)).toEqual(['divide', 'measure-place', 'measure-place', 'lengthen', 'measure'])
  })
})
