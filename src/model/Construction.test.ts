import { describe, expect, it } from 'vitest'
import { dragGrip, getGrips } from '../edit/Grips'
import { measureElement } from '../edit/Measure'
import { offsetElement } from '../edit/Offset'
import { stretchElements } from '../edit/Stretch'
import { mirrorElements, rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { breakElement, extendElement, trimElement } from '../edit/Trim'
import { createConstructionLine, createPointElement } from '../elements/ConstructionElements'
import { createLineElement } from '../elements/LineElement'
import { toDxf } from '../dxf/DxfExport'
import { fromDxf } from '../dxf/DxfImport'
import { clipConstruction } from '../geometry/Construction'
import { hitTestElement } from '../geometry/HitTest'
import { toCanvasPoint } from '../geometry/Placement'
import { toSvgDocument, toSvgFragment } from '../renderer/svg/SvgExport'
import { findElementsInBox, findElementsWithin } from '../selection/SelectionManager'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { findCommand } from '../tools/Commands'
import { drawAt, getDrawStep, startDraw } from '../tools/DrawTool'
import { makeBlock } from './Block'
import { createEmptyEditorDocument, requiredSchemaVersion, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { ConstructionLineElement, EditorElement } from './EditorElement'
import { toElementId } from './ElementId'

const id = toElementId
const xline = createConstructionLine({ id: id('x'), type: 'xline', base: { x: 50, y: 50 }, through: { x: 60, y: 60 }, order: 1 })
const ray = createConstructionLine({ id: id('y'), type: 'ray', base: { x: 100, y: 0 }, through: { x: 100, y: 10 }, order: 2 })
const mark = createPointElement({ id: id('p'), at: { x: 7, y: 9 }, order: 3 })
const line = createLineElement({ id: id('l'), start: { x: 0, y: 100 }, end: { x: 200, y: 100 }, order: 4 })
const holding = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), units: 'mm', elements })
const canvas = (element: EditorElement) =>
  (element as ConstructionLineElement).points
    .map(toCanvasPoint(element))
    .map(({ x, y }) => [Math.round(x * 1e6) / 1e6 + 0, Math.round(y * 1e6) / 1e6 + 0])

describe('construction lines and points', () => {
  it('are saved as version 4, in the drawing or in a block', () => {
    for (const element of [xline, ray, mark]) {
      const saved = serializeEditorDocument(holding(element))
      expect(JSON.parse(saved).schemaVersion).toBe(4)
      expect(deserializeEditorDocument(saved).elements).toEqual([element])
    }
    expect(requiredSchemaVersion(makeBlock(holding(mark), [mark.id], 'B', { x: 0, y: 0 })!.document)).toBe(4)
    const broken = JSON.stringify({ ...holding(xline), schemaVersion: 4, elements: [{ ...xline, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] }] })
    expect(() => deserializeEditorDocument(broken)).toThrow()
    expect(() => createConstructionLine({ id: id('z'), type: 'ray', base: { x: 1, y: 1 }, through: { x: 1, y: 1 } })).toThrow()
  })

  it('are hit and crossed anywhere along them, and never wholly inside a window', () => {
    expect(hitTestElement(xline, { x: 1000, y: 1000 }, { tolerance: 1 })).toBe(true)
    expect(hitTestElement(xline, { x: -1000, y: -1000 }, { tolerance: 1 })).toBe(true)
    expect(hitTestElement(ray, { x: 100, y: 5000 }, { tolerance: 1 })).toBe(true)
    expect(hitTestElement(ray, { x: 100, y: -5 }, { tolerance: 1 })).toBe(false)
    expect(hitTestElement(mark, { x: 8, y: 9 }, { tolerance: 2 })).toBe(true)
    const everything = { x: -1e4, y: -1e4, width: 2e4, height: 2e4 }
    expect(findElementsWithin([xline, ray, mark], everything)).toEqual(['p'])
    expect(findElementsInBox([xline, ray, mark], { x: 290, y: 290, width: 20, height: 20 })).toEqual(['x'])
    expect(measureElement(xline)).toBeNull()
  })

  it('are snapped to at crossings, bases and feet of perpendiculars', () => {
    const at = (x: number, y: number, from?: { x: number; y: number }) => findObjectSnap([xline, ray, mark, line], { x, y }, { radius: 3, from })
    expect(at(101, 99)!.kind).toBe('intersection')
    expect(at(101, 99)!.point.x).toBeCloseTo(100, 6)
    expect(at(101, 99)!.point.y).toBeCloseTo(100, 6)
    expect(at(51, 49)).toMatchObject({ point: { x: 50, y: 50 } })
    expect(at(100, 1)).toMatchObject({ kind: 'endpoint', point: { x: 100, y: 0 } })
    expect(at(7, 10)).toMatchObject({ kind: 'endpoint', point: { x: 7, y: 9 } })
    const foot = findObjectSnap([xline], { x: 500, y: 500 }, { radius: 3, from: { x: 600, y: 400 }, kinds: ['perpendicular'] })!
    expect(foot.point.x).toBeCloseTo(500)
    expect(foot.point.y).toBeCloseTo(500)
  })

  it('bound TRIM and EXTEND, and are not trimmed themselves', () => {
    const pieces = trimElement(line, [ray], { x: 150, y: 100 }, () => id('n'))!
    expect(pieces).toHaveLength(1)
    expect(pieces[0]).toMatchObject({ width: 100 })
    const short = createLineElement({ id: id('s'), start: { x: 0, y: 200 }, end: { x: 50, y: 200 } })
    // A boundary followed far out: exact to well within a millionth.
    expect(extendElement(short, [xline], { x: 40, y: 200 })!.width).toBeCloseTo(200, 6)
    expect(trimElement(xline, [line], { x: 0, y: 0 }, () => id('n'))).toBeNull()
    expect(breakElement(ray, { x: 100, y: 5 }, { x: 100, y: 9 }, () => id('n'))).toBeNull()
  })

  it('move, turn, mirror, scale, stretch and offset by their two points', () => {
    expect(canvas(rotateElementsAbout([xline], { x: 50, y: 50 }, 90)[0])).toEqual([[50, 50], [40, 60]])
    expect(canvas(mirrorElements([xline], { x: 0, y: 0 }, { x: 0, y: 1 })[0])).toEqual([[-50, 50], [-60, 60]])
    expect(canvas(scaleElementsAbout([xline], { x: 0, y: 0 }, 2)[0])).toEqual([[100, 100], [120, 120]])
    expect(canvas(stretchElements([xline], { x: 55, y: 55, width: 10, height: 10 }, { x: 5, y: 0 })[0])).toEqual([[50, 50], [65, 60]])
    expect(stretchElements([mark], { x: 0, y: 0, width: 10, height: 10 }, { x: 1, y: 1 })[0]).toMatchObject({ x: 8, y: 10 })
    expect(getGrips(xline).map((grip) => grip.id)).toEqual(['move-0', 'vertex-1'])
    expect(canvas(dragGrip(xline, 'vertex-1', { x: 70, y: 50 }))).toEqual([[50, 50], [70, 50]])
    expect(canvas(dragGrip(xline, 'move-0', { x: 0, y: 0 }))).toEqual([[0, 0], [10, 10]])
    const beside = offsetElement(ray, 10, { x: 0, y: 0 }, id('o'))!
    expect(canvas(beside)).toEqual([[90, 0], [90, 10]])
  })

  it('reach across what is drawn in SVG and add nothing to its bounds', () => {
    const alone = toSvgFragment([line]).bounds
    const { content, bounds } = toSvgFragment([line, xline, ray])
    expect(bounds).toEqual(alone)
    expect(content.match(/<line /g)).toHaveLength(3)
    expect(toSvgDocument(holding(line, xline))).toContain('viewBox')
    // Across the one other thing drawn, with room to spare.
    expect(clipConstruction(xline, { x: -100, y: -100, width: 200, height: 200 })).not.toBeNull()
    expect(clipConstruction({ type: 'ray', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, { x: -20, y: -5, width: 10, height: 10 })).toBeNull()
    // Alone, the lines are the drawing: the points that give them are inside what is shown.
    expect(toSvgFragment([xline]).bounds).toEqual({ x: 50, y: 50, width: 10, height: 10 })
    const level = createConstructionLine({ id: id('h'), type: 'xline', base: { x: 0, y: 50 }, through: { x: 10, y: 50 } })
    const alone_ = toSvgDocument(holding(level))
    expect(alone_).toContain('viewBox="-16 34 42 32"')
    expect(alone_).toContain('x1="-16" y1="0" x2="26" y2="0"')
  })

  it('go to DXF as POINT, XLINE and RAY and come back', () => {
    const { dxf, notes } = toDxf(holding(xline, ray, mark))
    expect(notes).toEqual([])
    const back = fromDxf(dxf)
    expect(back.skipped).toEqual({})
    const [first, second, third] = back.document.elements
    expect(first.type).toBe('xline')
    expect(second.type).toBe('ray')
    expect(third).toMatchObject({ type: 'point', x: 7, y: 9 })
    const way = (element: EditorElement) => {
      const [[ax, ay], [bx, by]] = canvas(element)
      return [ax, ay, Math.atan2(by - ay, bx - ax).toFixed(6)]
    }
    expect([first, second].map(way)).toEqual([xline, ray].map(way))
    const old = toDxf(holding(xline, ray, mark), { version: 'R12' })
    expect(old.notes.map((note) => note.reason)).toEqual(['left-out', 'left-out'])
    expect(old.dxf).toContain('\r\nPOINT\r\n')
  })

  it('are drawn with XLINE, RAY and POINT', () => {
    let made = startDraw('xline')
    expect(getDrawStep(made)).toBe('xline-base')
    made = drawAt(made, { x: 0, y: 0 }, { id: id('a') }).state
    const first = drawAt(made, { x: 5, y: 0 }, { id: id('a') })
    // The base stays for the next one.
    expect(first.element).toMatchObject({ type: 'xline' })
    expect(drawAt(first.state, { x: 0, y: 5 }, { id: id('b') }).element).toMatchObject({ type: 'xline', height: 5 })
    expect(drawAt(startDraw('point'), { x: 3, y: 4 }, { id: id('c') }).element).toMatchObject({ type: 'point', x: 3, y: 4 })
    expect([findCommand('xl'), findCommand('RAY'), findCommand('po')]).toEqual(['xline', 'ray', 'point'])
  })
})
