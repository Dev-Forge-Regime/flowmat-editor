import { createBlock } from '../model/Block'
import { allWipeouts, withWipeoutFrames } from '../model/Layout'
import { describe, expect, it } from 'vitest'
import { toDxf } from '../dxf/DxfExport'
import { fromDxf } from '../dxf/DxfImport'
import { createWipeoutElement } from '../elements/WipeoutElement'
import { addVertex, dragGrip, getGrips, removeVertex, setSegmentBulge } from '../edit/Grips'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import type { WipeoutElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { drawAt, drawFinish, drawPreview, drawTyped, getDrawStep, startDraw, type DrawState } from './DrawTool'

const options = { id: toElementId('w') }
const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
const given = (count: number): DrawState => square.slice(0, count).reduce((state, point) => drawAt(state, point, options).state, startDraw('wipeout'))
const made = (frame?: boolean) => createWipeoutElement({ id: toElementId('w'), points: square, frame })

describe('the wipeout tool', () => {
  it('takes corners until it is told to finish, with Enter or c', () => {
    expect(getDrawStep(startDraw('wipeout'))).toBe('wipeout-first')
    expect(getDrawStep(given(4))).toBe('wipeout-next')
    for (const result of [drawFinish(given(3), { ...options, frame: true }), drawTyped(given(3), 'c', { ...options, frame: true })!]) {
      expect(result.element).toMatchObject({ type: 'wipeout', frame: true, x: 0, y: 0, width: 10, height: 10 })
      expect((result.element as WipeoutElement).points).toHaveLength(3)
      expect(result.state.points).toHaveLength(0)
    }
  })

  it('makes nothing that encloses no area', () => {
    expect(drawFinish(given(2), options).element).toBeNull()
    expect(drawTyped(given(2), 'c', options)).toBeNull()
    const inLine = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 9, y: 0 }].reduce((state, point) => drawAt(state, point, options).state, startDraw('wipeout'))
    expect(drawFinish(inLine, options).element).toBeNull()
  })

  it('shows the line so far and then the area', () => {
    expect(drawPreview(given(1), { x: 4, y: 4 }, options)?.type).toBe('polyline')
    expect(drawPreview(given(2), { x: 4, y: 4 }, options)?.type).toBe('wipeout')
  })
})

describe('a wipeout’s corners', () => {
  it('can be moved, added and taken out, with three left at least', () => {
    const element = made()
    expect(getGrips(element).map((grip) => grip.kind)).toEqual(['vertex', 'vertex', 'vertex', 'vertex', 'edge', 'edge', 'edge', 'edge'])
    const dragged = dragGrip(element, 'vertex-0', { x: -5, y: 0 }) as WipeoutElement
    expect(dragged).toMatchObject({ x: -5, width: 15 })
    expect((addVertex(element, 3) as WipeoutElement).points).toHaveLength(5)
    const three = removeVertex(element, 0) as WipeoutElement
    expect(three.points).toHaveLength(3)
    expect(removeVertex(three, 0)).toBe(three)
    expect(setSegmentBulge(element, 0, 1)).toBe(element)
  })
})

describe('a wipeout written out', () => {
  const svg = (frame: boolean, background?: string) =>
    toSvgDocument({ ...createEmptyEditorDocument(), elements: [made(frame)] }, background ? { background } : {})

  it('is filled with the background, white without one', () => {
    expect(svg(false)).toContain('fill="#ffffff"')
    expect(svg(false)).not.toContain('var(')
    expect(svg(false, '#123456')).toContain('<polygon points="0,0 10,0 10,10 0,10" stroke="none" fill="#123456"/>')
  })

  it('has an outline only when framed', () => {
    expect(svg(false)).toContain('stroke="none"')
    expect(svg(true)).not.toContain('stroke="none"')
  })

  it('keeps its frame through saving', () => {
    const document = { ...createEmptyEditorDocument(), elements: [made(true)] }
    expect(deserializeEditorDocument(serializeEditorDocument(document)).elements[0]).toMatchObject({ type: 'wipeout', frame: true })
  })
})

describe('a wipeout in DXF', () => {
  const written = (...frames: boolean[]) =>
    toDxf({
      ...createEmptyEditorDocument(),
      elements: frames.map((frame, index) => createWipeoutElement({ id: toElementId(`w${index}`), points: [{ x: 10, y: -20 }, { x: 110, y: -20 }, { x: 110, y: -70 }, { x: 60, y: -90 }], frame, order: index + 1 })),
    })
  const corners = (element: WipeoutElement) => element.points.map((point) => [point.x + element.x, point.y + element.y])

  it('comes back with its corners and its frame', () => {
    for (const frame of [true, false]) {
      const { dxf, notes } = written(frame)
      expect(notes).toEqual([])
      const read = fromDxf(dxf)
      expect(read.skipped).toEqual({})
      const [element] = read.document.elements as WipeoutElement[]
      expect(element.type).toBe('wipeout')
      expect(element.frame).toBe(frame)
      const back = corners(element)
      ;[[10, -20], [110, -20], [110, -70], [60, -90]].forEach(([x, y], index) => {
        expect(back[index][0]).toBeCloseTo(x, 5)
        expect(back[index][1]).toBeCloseTo(y, 5)
      })
      expect(back).toHaveLength(4)
    }
  })

  it('is laid out as other programs lay it out', () => {
    // ezdxf 1.4.5 writes this outline as a picture from (10, 20), 100 along and 70 up.
    const { dxf } = written(true)
    const pairs = dxf.split(/\r?\n/).map((line) => line.trim())
    const after = pairs.slice(pairs.lastIndexOf('AcDbWipeout') + 1)
    const value = (code: string) => Number(after[after.findIndex((line, index) => index % 2 === 0 && line === code) + 1])
    expect([value('10'), value('20'), value('11'), value('22'), value('71'), value('91'), value('14'), value('24')]).toEqual([10, 20, 100, 70, 2, 5, -0.5, 0.5])
    expect(dxf).toContain('ACAD_WIPEOUT_VARS')
  })

  it('reads a rectangle given by two corners, and a picture without an outline', () => {
    const { dxf } = written(true)
    const rectangle = dxf.replace(/ *71\r\n2\r\n *91\r\n5\r\n[\s\S]*?(?= *290\r\n)/, '71\r\n1\r\n91\r\n2\r\n14\r\n-0.5\r\n24\r\n-0.5\r\n14\r\n0.5\r\n24\r\n0.5\r\n')
    const whole = dxf.replace(/(\r\n *280\r\n)1\r\n/, '$10\r\n')
    for (const source of [rectangle, whole]) {
      expect(source).not.toBe(dxf)
      const [element] = fromDxf(source).document.elements as WipeoutElement[]
      expect([element.x, element.y, element.width, element.height, element.points.length]).toEqual([10, -90, 100, 70, 4])
    }
  })

  it('leaves out one that hides everything else', () => {
    const inverted = written(true).dxf.replace(/(\r\n *290\r\n)0\r\n/, '$11\r\n')
    expect(fromDxf(inverted).skipped['WIPEOUT (inverted)']).toBe(1)
  })
})

describe('the outlines of all wipeouts', () => {
  it('are shown or hidden in the model, in blocks and on layouts', () => {
    const wipeout = (id: string) => createWipeoutElement({ id: toElementId(id), points: square, frame: true })
    const document = {
      ...createEmptyEditorDocument(),
      elements: [wipeout('a')],
      blocks: [createBlock({ id: 'b', name: 'Mask', base: { x: 0, y: 0 }, elements: [wipeout('c')] }, [])],
      layouts: [{ id: 'l', name: 'Sheet', paper: 'A4' as const, landscape: true, viewports: [], elements: [wipeout('d')] }],
    }
    const hidden = withWipeoutFrames(document, false)
    expect(allWipeouts(hidden).map((element) => (element as WipeoutElement).frame)).toEqual([false, false, false])
    expect(withWipeoutFrames(hidden, false).blocks![0]).toBe(hidden.blocks![0])
  })
})
