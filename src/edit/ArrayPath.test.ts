import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement, createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { DimensionElement, EditorElement } from '../model/EditorElement'
import { createLayer } from '../model/EditorLayer'
import { toElementId } from '../model/ElementId'
import { findCommand } from '../tools/Commands'
import { getModifyStep, modifyAt, startModify, type ModifyCommand } from '../tools/ModifyTool'
import { measuredPath } from './Divide'
import { arrayPath } from './Transforms'

const id = toElementId
/** A square mark 10 wide, centred on the start of the paths. */
const mark = createRectangleElement({ id: id('m'), x: -5, y: -5, width: 10, height: 10, order: 1 })
const corner = createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], order: 2 })
let made = 0
const next = () => id(`n${(made += 1)}`)
const middles = (elements: readonly EditorElement[]) =>
  elements.map((element) => [
    Math.round((element.x + element.width / 2) * 1e6) / 1e6 + 0,
    Math.round((element.y + element.height / 2) * 1e6) / 1e6 + 0,
    Math.round(element.rotation * 1e6) / 1e6 + 0,
  ])

describe('ARRAYPATH', () => {
  const path = measuredPath(corner)!

  it('spreads a count over the path, turning with it or not', () => {
    expect(middles(arrayPath([mark], path, { count: 5 }, next)!)).toEqual([[50, 0, 0], [100, 0, 0], [100, 50, 90], [100, 100, 90]])
    expect(middles(arrayPath([mark], path, { count: 3, align: false }, next)!)).toEqual([[100, 0, 0], [100, 100, 0]])
  })

  it('steps a distance along it, from either end', () => {
    expect(middles(arrayPath([mark], path, { spacing: 80 }, next)!)).toEqual([[80, 0, 0], [100, 60, 90]])
    const atEnd = createRectangleElement({ id: id('e'), x: 95, y: 95, width: 10, height: 10 })
    // Turned by what the path turns between the end it starts at and each place.
    expect(middles(arrayPath([atEnd], path, { spacing: 150, fromEnd: true }, next)!)).toEqual([[50, 0, 270]])
    expect(arrayPath([mark], path, { spacing: 500 }, next)).toBeNull()
    expect(arrayPath([mark], path, { count: 1 }, next)).toBeNull()
    expect(arrayPath([mark], path, {}, next)).toBeNull()
  })

  it('walks arcs, closed paths and vertices on top of each other', () => {
    const half = createArcElement({ id: id('a'), start: { x: 0, y: 0 }, through: { x: 50, y: -50 }, end: { x: 100, y: 0 } })
    // The mark stands for the start, heading up; at the top of the arc the path heads right.
    expect(middles(arrayPath([mark], measuredPath(half)!, { count: 3 }, next)!)).toEqual([[50, -50, 90], [100, 0, 180]])

    const square = createRectangleElement({ id: id('s'), x: 0, y: 0, width: 100, height: 100 })
    // Closed: four places in all, none of them on the start again. On a corner the path runs the way it came in.
    expect(middles(arrayPath([mark], measuredPath(square)!, { count: 4 }, next)!)).toEqual([[100, 0, 0], [100, 100, 90], [0, 100, 180]])
    expect(arrayPath([mark], measuredPath(square)!, { spacing: 100 }, next)).toHaveLength(3)

    const doubled = createPolylineElement({
      id: id('q'), points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 100 }],
    })
    expect(middles(arrayPath([mark], measuredPath(doubled)!, { count: 3 }, next)!)).toEqual([[100, 0, 0], [100, 100, 90]])
    const document: EditorDocument = { ...createEmptyEditorDocument(), elements: [mark, { ...doubled, order: 2 }] }
    for (const [x, y] of [[0, 0], [100, 100]]) {
      const done = modifyAt(startModify({ type: 'array-path', count: 3 }, [id('m')]), document, { x, y }, { tolerance: 3 })
      const numbers = done.document.elements.flatMap((element) => [element.x, element.y, element.rotation])
      expect(done.document.elements).toHaveLength(4)
      expect(numbers.every(Number.isFinite)).toBe(true)
    }
  })

  it('is run by selecting, then clicking the path, and copies dimensions with their shapes', () => {
    const dimension = createDimensionElement({
      id: id('d'), from: { x: -5, y: -5 }, to: { x: 5, y: -5 }, offset: 5, order: 3,
      anchors: { from: { elementId: id('m'), grip: 'corner-0' }, to: { elementId: id('m'), grip: 'corner-1' } },
    })
    const document: EditorDocument = { ...createEmptyEditorDocument(), elements: [mark, corner, dimension] }
    const run = (command: ModifyCommand, selection: ReturnType<typeof id>[], x: number, y: number, on = document) =>
      modifyAt(startModify(command, selection), on, { x, y }, { tolerance: 3 })
    expect(getModifyStep(startModify({ type: 'array-path', count: 3 }, []))).toBe('select')
    const done = run({ type: 'array-path', count: 3 }, [id('m'), id('d')], 50, 0)
    expect(done.document.elements).toHaveLength(3 + 2 * 2)
    const copy = done.document.elements[4] as DimensionElement
    expect(copy.anchors!.from!.elementId).toBe(done.document.elements[3].id)
    expect(new Set(done.document.elements.map((element) => element.id)).size).toBe(7)

    expect(run({ type: 'array-path', count: 3 }, [id('p')], 50, 0).refused).toBe('object')
    expect(run({ type: 'array-path', count: 1 }, [id('m')], 50, 0).refused).toBe('count')
    expect(run({ type: 'array-path', spacing: 900 }, [id('m')], 50, 0).refused).toBe('length')
    // A locked copy source is left out, and a path on a locked layer is not picked.
    const line = createLineElement({ id: id('l'), start: { x: 0, y: 50 }, end: { x: 90, y: 50 }, order: 4 })
    const locked = { ...document, elements: [mark, { ...line, layerId: 'w' }], layers: [createLayer({ id: 'w', name: 'W', locked: true })] }
    expect(run({ type: 'array-path', count: 3 }, [id('m')], 45, 50, locked).document).toBe(locked)
    expect([findCommand('arraypath'), findCommand('arp')]).toEqual(['array-path', 'array-path'])
  })
})
