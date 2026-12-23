import { getElementPath } from '../edit/Path'
import { toSvgFragment } from '../renderer/svg/SvgExport'
import { describe, expect, it } from 'vitest'
import { filletCorners } from '../edit/Fillet'
import { joinElements } from '../edit/Join'
import { offsetElement } from '../edit/Offset'
import { addVertex, dragGrip, getGrips, removeVertex, setSegmentBulge } from '../edit/Grips'
import { stretchElements } from '../edit/Stretch'
import { mirrorElements, rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { breakElement, trimElement } from '../edit/Trim'
import { toDxf } from '../dxf/DxfExport'
import { fromDxf } from '../dxf/DxfImport'
import { createLineElement } from '../elements/LineElement'
import { createSplineElement } from '../elements/PolylineElement'
import { toCanvasPoint } from '../geometry/Placement'
import { drawnPoints, getSpline, interpolateSpline, sampleSpline, splineHandles } from '../geometry/Spline'
import { resizeElementToBox } from '../geometry/Transform'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { findCommand } from '../tools/Commands'
import { drawAt, drawFinish, drawTyped, startDraw } from '../tools/DrawTool'
import { modifyAt, modifyTyped, startModify, type ModifyCommand } from '../tools/ModifyTool'
import { explodeInsert, makeBlock } from './Block'
import { copyElements, pasteClipboard, readClipboard, writeClipboard } from './Clipboard'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { EditorElement, PolylineElement } from './EditorElement'
import { toElementId } from './ElementId'

const id = toElementId
const fit = [{ x: 0, y: 0 }, { x: 40, y: 30 }, { x: 80, y: -10 }, { x: 120, y: 20 }]
const open = createSplineElement({ id: id('s'), spline: { degree: 3, fit } })
const closed = createSplineElement({ id: id('c'), closed: true, spline: { degree: 3, fit } })
const control = createSplineElement({
  id: id('k'),
  spline: { degree: 2, control: [{ x: 0, y: 0 }, { x: 50, y: 80 }, { x: 100, y: 0 }], knots: [0, 0, 0, 1, 1, 1] },
})
const holding = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements })
/** The defining points, on the canvas. */
const handles = (element: EditorElement) =>
  splineHandles(getSpline(element as PolylineElement)!)
    .points.map(toCanvasPoint(element))
    .map(({ x, y }) => [Math.round(x * 1e4) / 1e4 + 0, Math.round(y * 1e4) / 1e4 + 0])
const through = (element: EditorElement, x: number, y: number) =>
  (element as PolylineElement).points.map(toCanvasPoint(element)).some((point) => Math.hypot(point.x - x, point.y - y) < 1e-6)

describe('a spline', () => {
  it('runs through its fit points, smoothly and, closed, all the way round', () => {
    for (const { x, y } of fit) expect(through(open, x, y) && through(closed, x, y)).toBe(true)
    expect(open.type).toBe('polyline')
    const curve = interpolateSpline(fit, true)!
    const [first, second] = [curve.points[0], curve.points[1]]
    const [before, last] = curve.points.slice(-2)
    // The same heading arriving at the start as leaving it.
    expect(Math.atan2(last.y - before.y, last.x - before.x)).toBeCloseTo(Math.atan2(second.y - first.y, second.x - first.x))
    expect(sampleSpline(interpolateSpline([{ x: 0, y: 0 }, { x: 10, y: 0 }], false)!)!.every((point) => point.y === 0)).toBe(true)
    expect(interpolateSpline([{ x: 1, y: 1 }, { x: 1, y: 1 }], false)).toBeNull()
  })

  it('is saved as a polyline of version 2 with what it is, which is dropped once the points stop following it', () => {
    const saved = serializeEditorDocument(holding(open, control))
    expect(JSON.parse(saved).schemaVersion).toBe(2)
    expect(deserializeEditorDocument(saved).elements).toEqual([open, control])
    // As after an editor that does not know of splines moved one of the points.
    const stale = { ...open, points: open.points.map((point, index) => (index === 3 ? { ...point, y: point.y + 5 } : point)) }
    expect(getSpline(stale)).toBeNull()
    expect(JSON.parse(serializeEditorDocument(holding(stale))).elements[0]).not.toHaveProperty('spline')
    const bad = (spline: object) => () =>
      deserializeEditorDocument(JSON.stringify({ ...JSON.parse(saved), elements: [{ ...control, spline }] }))
    expect(bad({ degree: 0, fit })).toThrow()
    expect(bad({ degree: 3 })).toThrow()
    expect(bad({ degree: 2, control: control.spline!.control, knots: [0, 1] })).toThrow()
    expect(bad({ ...control.spline, weights: [1, 0, 1] })).toThrow()
  })

  it('keeps being one when moved, turned, mirrored, scaled and stretched', () => {
    const moved = rotateElementsAbout([open], { x: 0, y: 0 }, 90)[0]
    expect(handles(moved)).toEqual(fit.map(({ x, y }) => [-y + 0, x]))
    expect(handles(mirrorElements([open], { x: 0, y: 0 }, { x: 0, y: 1 })[0])).toEqual(fit.map(({ x, y }) => [-x + 0, y]))
    expect(handles(scaleElementsAbout([control], { x: 0, y: 0 }, 2)[0])).toEqual([[0, 0], [100, 160], [200, 0]])
    const wide = resizeElementToBox(open, { x: open.x, y: open.y, width: open.width * 2, height: open.height })
    expect(getSpline(wide)).not.toBeNull()
    expect(handles(wide)[3][0] - handles(wide)[0][0]).toBeCloseTo(240)
    const stretched = stretchElements([open], { x: 110, y: 10, width: 20, height: 20 }, { x: 10, y: 0 })[0]
    expect(handles(stretched)).toEqual([[0, 0], [40, 30], [80, -10], [130, 20]])
    expect(through(stretched, 40, 30)).toBe(true)
  })

  it('is changed by its defining points, and gives up being one only when cut', () => {
    expect(getGrips(open).map((grip) => grip.id)).toEqual(['vertex-0', 'vertex-1', 'vertex-2', 'vertex-3'])
    const dragged = dragGrip(open, 'vertex-1', { x: 40, y: 60 }) as PolylineElement
    expect(handles(dragged)[1]).toEqual([40, 60])
    expect(through(dragged, 40, 60)).toBe(true)
    expect(handles(removeVertex(open, 1))).toHaveLength(3)
    expect(removeVertex(control, 1)).toBe(control)
    expect(addVertex(open, 0)).toBe(open)
    expect(setSegmentBulge(open, 0, 1)).toBe(open)
    const cutter = createLineElement({ id: id('l'), start: { x: 60, y: -100 }, end: { x: 60, y: 100 } })
    const [left] = trimElement(open, [cutter], { x: 120, y: 20 }, () => id('n'))!
    expect(getSpline(left as PolylineElement)).toBeNull()
  })

  it('is snapped to at its ends, not at the points that only draw it', () => {
    expect(findObjectSnap([open], { x: 1, y: 0 }, { radius: 3 })).toMatchObject({ kind: 'endpoint' })
    const along = toCanvasPoint(open)(open.points[5])
    expect(findObjectSnap([open], along, { radius: 0.5, kinds: ['endpoint', 'midpoint'] })).toBeNull()
  })

  it('goes to DXF as SPLINE and comes back, changed by the same points', () => {
    const weighted = createSplineElement({ id: id('w'), spline: { ...control.spline!, control: [{ x: 0, y: 200 }, { x: 50, y: 280 }, { x: 100, y: 200 }], weights: [1, 2, 1] } })
    const { dxf, notes } = toDxf(holding(open, closed, control, weighted))
    expect(notes).toEqual([])
    expect(dxf.match(/\r\nSPLINE\r\n/g)).toHaveLength(4)
    expect(dxf).not.toContain('LWPOLYLINE')
    const { document, approximated, skipped } = fromDxf(dxf)
    expect([approximated, skipped]).toEqual([{}, {}])
    const back = document.elements as PolylineElement[]
    expect(back.map((element) => element.closed)).toEqual([false, true, false, false])
    expect(back.map(handles)).toEqual([open, closed, control, weighted].map(handles))
    expect(Object.keys(back[0].spline!)).toEqual(['degree', 'fit'])
    expect(back[3].spline!.weights).toEqual([1, 2, 1])
    expect(toDxf(holding(open), { version: 'R12' }).dxf).toContain('POLYLINE')
  })

  it('reads fit points alone and says it had to choose its ends', () => {
    const groups = [0, 'SECTION', 2, 'ENTITIES', 0, 'SPLINE', 70, 8, 71, 3, 11, 0, 21, 0, 11, 10, 21, 10, 11, 20, 21, 0, 0, 'ENDSEC', 0, 'EOF']
    const { document, approximated } = fromDxf(groups.join('\n'))
    expect(approximated).toEqual({ SPLINE: 1 })
    expect(handles(document.elements[0])).toEqual([[0, 0], [10, -10], [20, 0]])
  })

  it('is drawn with SPLINE, fit point by fit point', () => {
    const options = { id: id('d') }
    let state = startDraw('spline')
    for (const point of fit.slice(0, 3)) state = drawAt(state, point, options).state
    expect(drawFinish(state, options).element).toMatchObject({ type: 'polyline', closed: false, spline: { degree: 3 } })
    expect(drawTyped(state, 'c', options)!.element).toMatchObject({ closed: true })
    expect(drawFinish(drawAt(startDraw('spline'), fit[0], options).state, options).element).toBeNull()
    expect([findCommand('spl'), findCommand('SPLINE')]).toEqual(['spline', 'spline'])
  })
})

describe('a spline through the commands', () => {
  const points = (command: ModifyCommand, ...at: [number, number][]) => {
    let state = startModify(command, [id('s')])
    let document = holding(open)
    for (const [x, y] of at) ({ state, document } = modifyAt(state, document, { x, y }, { tolerance: 3 }))
    return { state, document }
  }
  const stillOne = (elements: readonly EditorElement[]) => {
    for (const element of elements) expect(getSpline(element as PolylineElement)).not.toBeNull()
  }

  it.each([
    ['move', [[0, 0], [15, 25]]],
    ['copy', [[0, 0], [15, 25]]],
    ['rotate', [[0, 0], [0, 100]]],
    ['mirror', [[0, 0], [0, 100]]],
  ] as const)('stays one through %s', (type, at) => {
    const { document } = points({ type }, ...(at as unknown as [number, number][]))
    expect(document.elements[document.elements.length - 1]).not.toBe(open)
    stillOne(document.elements)
  })

  it('stays one through scale, align, stretch, array and a paste into other units', () => {
    stillOne(modifyTyped(points({ type: 'scale' }, [0, 0], [10, 0]).state, holding(open), '2.5')!.document.elements)
    const aligning = points({ type: 'align' }, [0, 0], [10, 10], [120, 20], [40, 200])
    stillOne(modifyTyped(aligning.state, aligning.document, 'y')!.document.elements)
    stillOne(points({ type: 'stretch' }, [110, 10], [130, 30], [0, 0], [10, 5]).document.elements)
    stillOne(points({ type: 'array-polar', count: 3 }, [300, 300]).document.elements)
    const source = { ...holding(open), units: 'cm' as const }
    const pasted = pasteClipboard(
      { ...holding(), units: 'mm' },
      readClipboard(writeClipboard(copyElements(source, [id('s')])!))!,
      { x: 5, y: 5 },
    ).document
    stillOne(pasted.elements)
    expect(pasted.elements[0].width).toBeCloseTo(open.width * 10)
    const block = makeBlock(holding(open), [id('s')], 'B', { x: 0, y: 0 })!
    const turned = { ...block.document, elements: block.document.elements.map((element) => ({ ...element, rotation: 33, mirrored: true })) }
    stillOne(explodeInsert(turned as EditorDocument, block.insertId)!.document.elements)
  })

  it('is still one after a store has rounded its numbers, and large and small curves are too', () => {
    for (const scale of [0.01, 1, 1000]) {
      const [curve] = scaleElementsAbout([rotateElementsAbout([closed], { x: 3, y: 7 }, 17)[0]], { x: 0, y: 0 }, scale)
      const rounded = JSON.parse(JSON.stringify(curve), (_, value) =>
        typeof value === 'number' ? Math.round(value * 1e4) / 1e4 : value,
      ) as PolylineElement
      expect(getSpline(rounded)).not.toBeNull()
    }
  })

  it('is saved with 16 chords a span and drawn with 64, within the points allowed', () => {
    expect(open.points).toHaveLength(3 * 16 + 1)
    expect(drawnPoints(open)).toHaveLength(3 * 64 + 1)
    expect(getElementPath(open)!.points).toHaveLength(3 * 64 + 1)
    expect((toSvgFragment([open]).content.match(/ L /g) ?? []).length).toBe(3 * 64)
    const many = Array.from({ length: 1000 }, (_, index) => ({ x: index * 10, y: index % 2 }))
    const long = createSplineElement({ id: id('m'), spline: { degree: 3, fit: many } })
    expect(long.points).toHaveLength(999 * 2 + 1)
    expect(drawnPoints(long)).toHaveLength(999 * 4 + 1)
  })

  it('is still read as a curve in the form it was first saved in', () => {
    // A document written in this form. Do not regenerate it: if this fails, saved drawings have lost their splines.
    const saved = `{"schemaVersion":2,"elements":[{"id":"saved","x":0,"y":0,"width":80,"height":30,"rotation":0,"opacity":1,"parentId":null,"locked":false,"hidden":false,"order":0,"type":"polyline","points":[{"x":0,"y":0},{"x":2.5,"y":2.808838},{"x":5,"y":5.595703},{"x":7.5,"y":8.338623},{"x":10,"y":11.015625},{"x":12.5,"y":13.604736},{"x":15,"y":16.083984},{"x":17.5,"y":18.431396},{"x":20,"y":20.625},{"x":22.5,"y":22.642822},{"x":25,"y":24.462891},{"x":27.5,"y":26.063232},{"x":30,"y":27.421875},{"x":32.5,"y":28.516846},{"x":35,"y":29.326172},{"x":37.5,"y":29.827881},{"x":40,"y":30},{"x":42.5,"y":29.827881},{"x":45,"y":29.326172},{"x":47.5,"y":28.516846},{"x":50,"y":27.421875},{"x":52.5,"y":26.063232},{"x":55,"y":24.462891},{"x":57.5,"y":22.642822},{"x":60,"y":20.625},{"x":62.5,"y":18.431396},{"x":65,"y":16.083984},{"x":67.5,"y":13.604736},{"x":70,"y":11.015625},{"x":72.5,"y":8.338623},{"x":75,"y":5.595703},{"x":77.5,"y":2.808838},{"x":80,"y":0}],"closed":false,"style":{"fill":"none","stroke":"#111827","strokeWidth":1,"strokeStyle":"solid","opacity":1},"spline":{"degree":3,"fit":[{"x":0,"y":0},{"x":40,"y":30},{"x":80,"y":0}]}}],"selectedIds":[],"camera":{"x":0,"y":0,"zoom":1},"nextElementSeq":1}`
    const [element] = deserializeEditorDocument(saved).elements
    expect(getSpline(element as PolylineElement)).not.toBeNull()
  })

  it('is left without its definition by what cannot keep it', () => {
    const cutter = createLineElement({ id: id('l'), start: { x: 60, y: -100 }, end: { x: 60, y: 100 } })
    const plain = (element: EditorElement | null) => expect(element).not.toHaveProperty('spline')
    trimElement(open, [cutter], { x: 120, y: 20 }, () => id('n'))!.forEach(plain)
    breakElement(open, { x: 40, y: 30 }, { x: 80, y: -10 }, () => id('n'))!.forEach(plain)
    plain(offsetElement(open, 5, { x: 0, y: 50 }, id('o')))
    plain(filletCorners(open, 0.5) ?? cutter)
    plain(joinElements([open, createLineElement({ id: id('j'), start: { x: 120, y: 20 }, end: { x: 150, y: 20 } })])!.element)
  })
})

describe('a spline changed out of shape', () => {
  // As read from a file that gave both.
  const both = createSplineElement({
    id: id('b'),
    spline: {
      degree: 2,
      control: [{ x: 0, y: 0 }, { x: 50, y: 80 }, { x: 100, y: 0 }],
      knots: [0, 0, 0, 1, 1, 1],
      fit: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
    },
  })

  it('lets fit points go that are no longer its own', () => {
    const [stretched] = stretchElements([both], { x: 90, y: -10, width: 20, height: 20 }, { x: 30, y: 0 })
    expect(handles(stretched)[2]).toEqual([130, 0])
    expect((stretched as PolylineElement).spline).not.toHaveProperty('fit')
    const taller = resizeElementToBox(both, { x: both.x, y: both.y, width: both.width, height: both.height * 2 })
    expect(taller.spline).not.toHaveProperty('fit')
    // Grown alike both ways, they still are.
    const larger = resizeElementToBox(both, { x: both.x, y: both.y, width: both.width * 2, height: both.height * 2 })
    expect(larger.spline!.fit).toHaveLength(2)
  })

  it('stays as it was where nothing would be left of it', () => {
    expect(resizeElementToBox(open, { x: 0, y: 0, width: 0, height: 0 })).toBe(open)
    const short = createSplineElement({ id: id('t'), spline: { degree: 3, fit: [{ x: 0, y: 0 }, { x: 10, y: 0 }] } })
    expect(stretchElements([short], { x: 9, y: -1, width: 2, height: 2 }, { x: -10, y: 0 })[0]).toBe(short)
  })
})
