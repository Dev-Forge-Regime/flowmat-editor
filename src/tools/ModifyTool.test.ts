import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import type { Vec2 } from '../geometry/Vec2'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { toElementId } from '../model/ElementId'
import { getModifyStep, modifyAt, modifyTyped, startModify, type ModifyCommand, type ModifyState } from './ModifyTool'

const id = toElementId
const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 10, height: 10 })
const line = (name: string, x1: number, y1: number, x2: number, y2: number) =>
  createLineElement({ id: id(name), start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })
const doc = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements })

function run(command: ModifyCommand, document: EditorDocument, clicks: Vec2[], selection = [rect.id]) {
  let state: ModifyState = startModify(command, selection)
  for (const point of clicks) ({ state, document } = modifyAt(state, document, point))
  // Whatever a command leaves must still be a valid document.
  expect(() => deserializeEditorDocument(serializeEditorDocument(document))).not.toThrow()
  return { state, document }
}

const at = (x: number, y: number) => ({ x, y })
const xs = (document: EditorDocument) => document.elements.map((element) => [Math.round(element.x), Math.round(element.y)])

describe('modify tool', () => {
  it('asks for a selection, then points', () => {
    expect(getModifyStep(startModify({ type: 'move' }))).toBe('select')
    expect(getModifyStep(startModify({ type: 'move' }, [rect.id]))).toBe('base-point')
    expect(getModifyStep(startModify({ type: 'trim' }))).toBe('object')
  })

  it('moves once and copies repeatedly', () => {
    const moved = run({ type: 'move' }, doc(rect), [at(0, 0), at(30, 5)])
    expect(xs(moved.document)).toEqual([[30, 5]])
    expect(getModifyStep(moved.state)).toBe('base-point')
    const copied = run({ type: 'copy' }, doc(rect), [at(0, 0), at(20, 0), at(40, 0)])
    expect(xs(copied.document)).toEqual([[0, 0], [20, 0], [40, 0]])
    expect(new Set(copied.document.elements.map((element) => element.id)).size).toBe(3)
  })

  it('rotates by a click or by typed degrees, counterclockwise', () => {
    const clicked = run({ type: 'rotate' }, doc(rect), [at(0, 0), at(0, 5)])
    expect(clicked.document.elements[0].rotation).toBe(90)
    const based = modifyAt(startModify({ type: 'rotate' }, [rect.id]), doc(rect), at(0, 0))
    const typed = modifyTyped(based.state, based.document, '90')!
    expect(typed.document.elements[0].rotation).toBe(270)
    expect(xs(typed.document)).toEqual([[0, -10]])
  })

  it('scales by a reference length or a typed factor', () => {
    const clicked = run({ type: 'scale' }, doc(rect), [at(0, 0), at(10, 0), at(30, 0)])
    expect(clicked.document.elements[0].width).toBe(30)
    const referenced = run({ type: 'scale' }, doc(rect), [at(0, 0), at(10, 0)])
    expect(modifyTyped(referenced.state, referenced.document, '0.5')!.document.elements[0].width).toBe(5)
    expect(modifyTyped(referenced.state, referenced.document, '-2')).toBeNull()
  })

  it('mirrors into a copy, or in place when the source is erased', () => {
    const points = [at(20, 0), at(20, 10)]
    expect(xs(run({ type: 'mirror' }, doc(rect), points).document)).toEqual([[0, 0], [30, 0]])
    expect(xs(run({ type: 'mirror', eraseSource: true }, doc(rect), points).document)).toEqual([[30, 0]])
  })

  it('takes typed points', () => {
    const based = modifyTyped(startModify({ type: 'move' }, [rect.id]), doc(rect), '0,0')!
    expect(xs(modifyTyped(based.state, based.document, '@5,5')!.document)).toEqual([[5, -5]])
    expect(modifyTyped(based.state, based.document, 'what')).toBeNull()
  })

  it('leaves locked elements and hidden layers alone', () => {
    for (const document of [
      doc({ ...rect, locked: true }),
      { ...doc({ ...rect, layerId: 'a' }), layers: [{ id: 'a', name: 'A', visible: false, locked: false }] },
    ]) {
      expect(run({ type: 'move' }, document, [at(0, 0), at(9, 9)]).document).toBe(document)
      expect(run({ type: 'fillet', radius: 2 }, document, [at(5, 0)], []).document).toBe(document)
    }
  })

  it('lets a bound line follow a moved shape', () => {
    const bound = createLineElement({
      id: id('b'), start: at(10, 5), end: at(50, 5), startBinding: { elementId: rect.id, anchor: 'right' },
    })
    const moved = run({ type: 'move' }, doc(rect, bound), [at(0, 0), at(0, 20)])
    expect(moved.document.elements[1]).toMatchObject({ y: 5, startBinding: bound.startBinding, height: 20 })
  })

  it('offsets the picked object to the clicked side', () => {
    const result = run({ type: 'offset', distance: 5 }, doc(rect), [at(5, 0), at(5, -30)], [])
    expect(result.document.elements[1]).toMatchObject({ x: -5, y: -5, width: 20 })
    expect(getModifyStep(result.state)).toBe('object')
  })

  it('trims and extends what is clicked', () => {
    const target = line('t', 0, 50, 100, 50)
    const cutters = [line('a', 30, 0, 30, 100), line('b', 70, 0, 70, 100)]
    const trimmed = run({ type: 'trim' }, doc(target, ...cutters), [at(50, 50)], [])
    expect(trimmed.document.elements).toHaveLength(4)
    expect(trimmed.document.elements.map((element) => element.width)).toEqual([30, 30, 0, 0])
    const short = line('s', 0, 80, 20, 80)
    const extended = run({ type: 'extend' }, doc(short, ...cutters), [at(19, 80)], [])
    expect(extended.document.elements[0].width).toBe(30)
    const nothing = doc(target)
    expect(run({ type: 'trim' }, nothing, [at(50, 50)], []).document).toBe(nothing)
  })

  it('fillets two lines, or every corner of a shape', () => {
    const lines = doc(line('a', 0, 0, 80, 0), line('b', 100, 20, 100, 100))
    const joined = run({ type: 'fillet', radius: 10 }, lines, [at(20, 0), at(100, 60)], [])
    expect(joined.document.elements).toHaveLength(3)
    expect(joined.document.elements[0].width).toBe(90)
    const chamfered = run({ type: 'chamfer', firstDistance: 5, secondDistance: 5 }, lines, [at(20, 0), at(100, 60)], [])
    expect(chamfered.document.elements[0].width).toBe(95)
    const rounded = run({ type: 'fillet', radius: 2 }, doc(rect), [at(5, 0)], [])
    expect(rounded.document.elements[0]).toMatchObject({ cornerRadius: 2 })
  })
})
