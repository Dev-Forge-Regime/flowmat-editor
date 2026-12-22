import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement, createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { getDimensionGeometry } from '../geometry/Dimension'
import type { Vec2 } from '../geometry/Vec2'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { toElementId } from '../model/ElementId'
import { modifyAt, startModify, type ModifyCommand, type ModifyState } from '../tools/ModifyTool'
import { joinElements } from './Join'
import { getElementPath } from './Path'
import { stretchElements } from './Stretch'
import { breakElement } from './Trim'

const id = toElementId
const at = (x: number, y: number) => ({ x, y })
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0
const points = (element: EditorElement) => getElementPath(element)!.points.map((p) => [round(p.x), round(p.y)])
const next = () => id('second')
const line = (name: string, a: Vec2, b: Vec2) => createLineElement({ id: id(name), start: a, end: b })

const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 50 })
const rightSide = { x: 90, y: -10, width: 20, height: 70 }

describe('stretchElements', () => {
  it('moves only the points in the box', () => {
    const [moved] = stretchElements([line('l', at(0, 0), at(100, 0))], rightSide, at(20, 10))
    expect(points(moved)).toEqual([[0, 0], [120, 10]])
  })

  it('widens a rectangle, or makes a polygon when it leaves the axes', () => {
    expect(stretchElements([rect], rightSide, at(30, 0))[0]).toMatchObject({ type: 'rectangle', width: 130, height: 50 })
    const [skewed] = stretchElements([rect], rightSide, at(30, 10))
    expect(skewed).toMatchObject({ type: 'polygon' })
    expect(skewed).not.toHaveProperty('cornerRadius')
    expect(points(skewed)).toEqual([[0, 0], [130, 10], [130, 60], [0, 50]])
    const doc: EditorDocument = { ...createEmptyEditorDocument(), elements: [skewed] }
    expect(() => deserializeEditorDocument(serializeEditorDocument(doc))).not.toThrow()
  })

  it('moves circles whole, by their centre, and leaves the rest', () => {
    const circle = createEllipseElement({ id: id('c'), x: 80, y: 0, width: 40, height: 40 })
    expect(stretchElements([circle], rightSide, at(10, 0))[0].x).toBe(90)
    const far = line('f', at(500, 500), at(600, 600))
    expect(stretchElements([far], rightSide, at(10, 0))[0]).toBe(far)
  })

  it('lets a dimension follow its measured points', () => {
    const dimension = createDimensionElement({ id: id('d'), from: at(0, 0), to: at(100, 0), offset: 20, kind: 'linear' })
    const [moved] = stretchElements([dimension], rightSide, at(30, 0))
    expect(moved.type === 'dimension' && getDimensionGeometry(moved).value).toBe(130)
  })
})

describe('breakElement', () => {
  const base = line('l', at(0, 0), at(100, 0))

  it('opens a gap, splits at one point, or cuts an end off', () => {
    expect(breakElement(base, at(30, 1), at(60, -1), next)!.map(points)).toEqual([[[0, 0], [30, 0]], [[60, 0], [100, 0]]])
    expect(breakElement(base, at(40, 0), at(40, 0), next)!.map(points)).toEqual([[[0, 0], [40, 0]], [[40, 0], [100, 0]]])
    expect(breakElement(base, at(70, 0), at(200, 0), next)!.map(points)).toEqual([[[0, 0], [70, 0]]])
    expect(breakElement(base, at(0, 0), at(0, 0), next)).toBeNull()
  })

  it('removes from a closed shape the run from the first point to the second', () => {
    const [opened] = breakElement(rect, at(30, 0), at(70, 0), next)!
    expect(points(opened)).toEqual([[70, 0], [100, 0], [100, 50], [0, 50], [0, 0], [30, 0]])
    expect(breakElement(rect, at(30, 0), at(30, 0), next)).toBeNull()
  })
})

describe('joinElements', () => {
  it('chains lines whichever way they run and closes a loop', () => {
    const parts = [
      line('a', at(0, 0), at(10, 0)),
      line('c', at(0, 10), at(10, 10)),
      line('b', at(10, 10), at(10, 0)),
      line('d', at(0, 10), at(0, 0)),
    ]
    const joined = joinElements(parts)!
    expect(joined.used).toHaveLength(4)
    expect(joined.element).toMatchObject({ id: id('a'), type: 'polyline', closed: true })
    // Round the square in order, from whichever corner the chain ended up starting at.
    const loop = points(joined.element).map(String)
    const start = loop.indexOf('0,0')
    expect([...loop.slice(start), ...loop.slice(0, start)]).toEqual(['0,0', '10,0', '10,10', '0,10'])
  })

  it('turns an arc round with the run it is on', () => {
    const arc = createArcElement({ id: id('arc'), start: at(20, 0), through: at(15, -5), end: at(10, 0) })
    const joined = joinElements([line('a', at(0, 0), at(10, 0)), arc])!
    const path = getElementPath(joined.element)!.points
    expect(path.map((p) => [round(p.x), round(p.y)])).toEqual([[0, 0], [10, 0], [20, 0]])
    // Still above the chord.
    expect(path[1].bulge).toBeCloseTo(-1, 9)
  })

  it('gives nothing when no ends meet', () => {
    expect(joinElements([line('a', at(0, 0), at(1, 0)), line('b', at(5, 5), at(9, 9))])).toBeNull()
    expect(joinElements([rect])).toBeNull()
    expect(joinElements([createPolylineElement({ id: id('p'), points: [at(0, 0), at(1, 1)] })])).toBeNull()
  })
})

describe('the new edit commands', () => {
  function run(command: ModifyCommand, elements: EditorElement[], clicks: Vec2[], selection: string[] = []) {
    let state: ModifyState = startModify(command, selection.map(id))
    let document: EditorDocument = { ...createEmptyEditorDocument(), elements }
    for (const point of clicks) ({ state, document } = modifyAt(state, document, point))
    return document
  }

  it('stretches by a box, a base and a destination', () => {
    const document = run({ type: 'stretch' }, [rect], [at(90, -10), at(110, 60), at(100, 0), at(140, 0)])
    expect(document.elements[0]).toMatchObject({ width: 140 })
  })

  it('breaks what is clicked between two points', () => {
    const document = run({ type: 'break' }, [line('l', at(0, 0), at(100, 0))], [at(30, 0), at(60, 0)])
    expect(document.elements).toHaveLength(2)
  })

  it('copies round a centre', () => {
    const document = run({ type: 'array-polar', count: 4 }, [rect], [at(0, 0)], ['r'])
    expect(document.elements).toHaveLength(4)
    expect(new Set(document.elements.map((element) => element.id)).size).toBe(4)
  })
})
