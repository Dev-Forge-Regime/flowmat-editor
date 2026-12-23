import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getDimensionGeometry } from '../geometry/Dimension'
import { getElementPath } from '../edit/Path'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement, createPolylineElement } from '../elements/PolylineElement'
import { createTextElement } from '../elements/TextElement'
import { getDrawnElements } from '../model/Block'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import type { EditorElement, InsertElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { toDxf } from './DxfExport'
import { decodeDxf, fromDxf } from './DxfImport'

const id = toElementId
const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0
const points = (element: EditorElement) => getElementPath(element)!.points.map((p) => [round(p.x), round(p.y)])

/** A DXF file from sections of `code value` pairs. */
function dxf(sections: Record<string, (string | number)[]>): string {
  const lines: (string | number)[] = []
  for (const [name, pairs] of Object.entries(sections)) lines.push(0, 'SECTION', 2, name, ...pairs, 0, 'ENDSEC')
  return [...lines, 0, 'EOF'].join('\n')
}

/** Reads, and checks that what was read is a valid document. */
function read(source: string, limits?: Parameters<typeof fromDxf>[1]) {
  const result = fromDxf(source, limits)
  expect(() => deserializeEditorDocument(serializeEditorDocument(result.document))).not.toThrow()
  return result
}

describe('fromDxf', () => {
  it('reads back what the export wrote', () => {
    const elements: EditorElement[] = [
      createLineElement({ id: id('l'), start: { x: 0, y: 10 }, end: { x: 100, y: 30 } }),
      createEllipseElement({ id: id('c'), x: 0, y: 0, width: 20, height: 20 }),
      createArcElement({ id: id('a'), start: { x: 0, y: 0 }, through: { x: 10, y: -10 }, end: { x: 20, y: 0 } }),
      createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0, bulge: 0.5 }, { x: 10, y: 0 }, { x: 10, y: 9 }], closed: true }),
      createTextElement({ id: id('t'), x: 5, y: 40, width: 30, height: 20, text: '공장 A' }),
    ]
    const source: EditorDocument = { ...createEmptyEditorDocument(), units: 'mm', elements }
    const { document, skipped } = read(toDxf(source).dxf)
    expect(skipped).toEqual({})
    expect(document.units).toBe('mm')
    const [line, circle, arc, polyline, text] = document.elements
    expect(points(line)).toEqual([[0, 10], [100, 30]])
    expect(circle).toMatchObject({ type: 'ellipse', x: 0, y: 0, width: 20, height: 20 })
    // DXF arcs run counterclockwise, so this one comes back from its other end.
    expect(points(arc)).toEqual([[20, 0], [10, -10], [0, 0]])
    expect(points(polyline)).toEqual([[0, 0], [10, 0], [10, 9]])
    expect((polyline as { points: readonly { bulge?: number }[] }).points[0].bulge).toBeCloseTo(0.5, 6)
    expect(text).toMatchObject({ type: 'text', text: '공장 A', x: 5 })
    // The baseline stays where it was.
    expect(round(text.y + (text as { style: { fontSize: number } }).style.fontSize)).toBe(54)
  })

  it('reads layers and gives entities their layer looks unless they have their own', () => {
    const { document } = read(dxf({
      TABLES: [0, 'TABLE', 2, 'LAYER', 0, 'LAYER', 2, 'WALLS', 70, 4, 62, -1, 6, 'CENTER', 370, 50, 0, 'ENDTAB'],
      ENTITIES: [0, 'LINE', 8, 'walls', 10, 0, 20, 0, 11, 1, 21, 1, 0, 'LINE', 8, 'WALLS', 62, 5, 6, 'DASHED', 10, 0, 20, 0, 11, 2, 21, 2],
    }))
    expect(document.layers).toEqual([
      { id: 'layer-1', name: 'WALLS', visible: false, locked: true, color: '#ff0000', lineType: 'dashdot', lineWeight: 0.5 },
    ])
    expect(document.elements[0]).toMatchObject({ layerId: 'layer-1', byLayer: { color: true, lineType: true, lineWeight: true } })
    expect(document.elements[1]).toMatchObject({ style: { stroke: '#0000ff', strokeStyle: 'dashed' } })
    expect(document.elements[1].byLayer).toEqual({ lineWeight: true })
  })

  it('reads blocks, placed, turned, scaled and tagged', () => {
    const { document, skipped } = read(dxf({
      BLOCKS: [0, 'BLOCK', 2, 'DESK', 10, 0, 20, 0, 0, 'LINE', 10, 0, 20, 0, 11, 10, 21, 0, 0, 'LINE', 10, 0, 20, 0, 11, 0, 21, 5, 0, 'ENDBLK'],
      ENTITIES: [
        0, 'INSERT', 2, 'desk', 10, 100, 20, 50, 41, 2, 42, 2, 50, 90, 66, 1,
        0, 'ATTRIB', 2, 'NUMBER', 1, 'D-7', 10, 100, 20, 50, 40, 2,
        0, 'SEQEND',
        0, 'INSERT', 2, 'DESK', 10, 0, 20, 0, 41, -1, 42, 2,
        0, 'INSERT', 2, 'NOPE', 10, 0, 20, 0,
      ],
    }))
    expect(skipped).toEqual({ 'INSERT (uneven scale)': 1, 'INSERT (no readable block)': 1 })
    expect(document.blocks).toHaveLength(1)
    const insert = document.elements[0] as InsertElement
    expect(insert).toMatchObject({ type: 'insert', scale: 2, attributes: { NUMBER: 'D-7' } })
    // A quarter turn counterclockwise about (100, -50): the long side points up.
    const [long, short] = getDrawnElements(document)
    expect(points(long)).toEqual([[100, -50], [100, -70]])
    expect(points(short)).toEqual([[100, -50], [90, -50]])
  })

  it('reads mirrored inserts, whichever axis or extrusion says so', () => {
    const desk = [0, 'BLOCK', 2, 'D', 10, 0, 20, 0, 0, 'LINE', 11, 10, 0, 'LINE', 11, 0, 21, 5, 0, 'ENDBLK']
    const ends = (...codes: (string | number)[]) => {
      const { document, blockBytes } = read(dxf({ BLOCKS: desk, ENTITIES: [0, 'INSERT', 2, 'D', 10, 100, 20, 0, ...codes] }))
      expect(blockBytes).toBeGreaterThan(100)
      const [long, short] = getDrawnElements(document)
      // The far end of each arm, from the insertion point at (100, 0).
      return [long, short].map((element) => points(element).find(([x, y]) => x !== 100 || y !== 0))
    }
    expect(ends()).toEqual([[110, 0], [100, -5]])
    expect(ends(41, -1)).toEqual([[90, 0], [100, -5]])
    expect(ends(42, -1)).toEqual([[110, 0], [100, 5]])
    expect(ends(41, -1, 42, -1)).toEqual([[90, 0], [100, 5]])
    // A quarter turn counterclockwise, after mirroring.
    expect(ends(41, -1, 50, 90)).toEqual([[100, 10], [95, 0]])
    // Drawn from below: x runs the other way, the insertion point with it.
    const below = read(dxf({ BLOCKS: desk, ENTITIES: [0, 'INSERT', 2, 'D', 10, -100, 20, 0, 230, -1] })).document
    expect(points(getDrawnElements(below)[0])).toEqual(expect.arrayContaining([[90, 0]]))
  })

  it('counts what it does not read', () => {
    const { skipped, document } = read(dxf({
      ENTITIES: [0, 'SPLINE', 0, 'SPLINE', 0, 'HATCH', 0, 'CIRCLE', 40, 0, 0, '3DFACE', 0, 'LEADER'],
    }))
    expect(document.elements).toEqual([])
    expect(skipped).toEqual({ SPLINE: 2, HATCH: 1, CIRCLE: 1, '3DFACE': 1, LEADER: 1 })
  })

  it('reads mirrored entities, ellipses, lightweight polylines and formatted text', () => {
    const { document } = read(dxf({
      ENTITIES: [
        0, 'ARC', 10, 5, 20, 0, 40, 5, 50, 0, 51, 90, 230, -1,
        0, 'ELLIPSE', 10, 0, 20, 0, 11, 0, 21, 10, 40, 0.5,
        0, 'LWPOLYLINE', 70, 1, 10, 0, 20, 0, 42, 1, 10, 10, 20, 0, 10, 10, 20, 10,
        0, 'MTEXT', 10, 0, 20, 0, 40, 7.2, 1, '{\\fArial|b0;Line %%c5}\\P\\H2x;two \\{ok\\}',
      ],
    }))
    const [arc, ellipse, polyline, ...texts] = document.elements
    expect(points(arc)[0]).toEqual([-10, 0])
    expect(points(arc)[2]).toEqual([-5, -5])
    expect(ellipse).toMatchObject({ width: 20, height: 10, rotation: 90 })
    expect(polyline).toMatchObject({ type: 'polyline', closed: true })
    expect(texts.map((t) => (t as { text: string }).text)).toEqual(['Line ⌀5', 'two {ok}'])
  })

  it.each([
    ['not a drawing', 'Not a DXF'],
    ['AutoCAD Binary DXF\r\n\x1a\0', 'Binary DXF'],
    [dxf({ ENTITIES: [] }).replace(/0\nEOF$/, ''), 'cut short'],
    ['0\nEOF', 'no sections'],
    [dxf({ ENTITIES: [0, 'LINE', 10, 'abc'] }), 'usable number'],
    [dxf({ ENTITIES: [0, 'CIRCLE', 40, '1e999'] }), 'usable number'],
    ['0\nSECTION\n0\nEOF', 'no name'],
    ['', 'cut short'],
  ])('refuses a broken file (%#)', (source, message) => {
    expect(() => fromDxf(source)).toThrow(message)
  })

  it('stops at its limits, blocks in blocks included', () => {
    const lines = Array.from({ length: 5 }, () => [0, 'LINE', 11, 1]).flat()
    expect(() => fromDxf(dxf({ ENTITIES: lines }), { entities: 4 })).toThrow('more than 4 entities')
    expect(() => fromDxf(dxf({ ENTITIES: lines }), { characters: 10 })).toThrow('too large')
    // Each level holds ten of the one below: a million lines from a few hundred bytes.
    const blocks: (string | number)[] = [0, 'BLOCK', 2, 'B0', 0, 'LINE', 11, 1, 0, 'ENDBLK']
    for (let level = 1; level <= 6; level += 1) {
      blocks.push(0, 'BLOCK', 2, `B${level}`)
      for (let copy = 0; copy < 10; copy += 1) blocks.push(0, 'INSERT', 2, `B${level - 1}`, 10, copy)
      blocks.push(0, 'ENDBLK')
    }
    expect(() => fromDxf(dxf({ BLOCKS: blocks, ENTITIES: [0, 'INSERT', 2, 'B6'] }))).toThrow('entities')
  })

  it('does not follow a block into itself', () => {
    const { document, skipped } = read(dxf({
      BLOCKS: [0, 'BLOCK', 2, 'A', 0, 'LINE', 11, 1, 0, 'INSERT', 2, 'A', 0, 'ENDBLK'],
      ENTITIES: [0, 'INSERT', 2, 'A'],
    }))
    expect(skipped).toEqual({ 'INSERT (no readable block)': 1 })
    expect(document.elements).toHaveLength(1)
  })
})

/** An example drawing written by ezdxf: every dimension type, three hatches, two splines and half an ellipse. */
const example = () => read(decodeDxf(readFileSync(new URL('./fixtures/drafting.dxf', import.meta.url))))

describe('dimensions, hatches and splines', () => {
  it('reads each kind of dimension with what it measured', () => {
    const { document, skipped } = example()
    const dimensions = document.elements.flatMap((element) =>
      element.type === 'dimension'
        ? [[element.kind, element.axis ?? '', round(getDimensionGeometry(element).value), getDimensionGeometry(element).text]]
        : [],
    )
    expect(dimensions).toEqual([
      ['linear', 'horizontal', 5000, '5000'],
      ['linear', 'vertical', 3000, '3000'],
      ['aligned', '', 5000, '5000'],
      // Measured at 30° to the points.
      ['linear', 'horizontal', expect.closeTo(2598.0762, 3), '2598'],
      ['radius', '', 800, 'R800'],
      ['radius', '', 600, '⌀1200'],
      ['angular', '', 90, '90°'],
      ['angular', '', expect.closeTo(60, 3), '60°'],
      ['linear', 'horizontal', 5000, 'W 5000 mm'],
    ])
    expect(skipped).toEqual({})
    expect(document.elements[0]).toMatchObject({ layerId: expect.any(String), byLayer: { color: true } })
    const [first] = document.elements
    expect(first.type === 'dimension' && first.style.fontSize).toBeCloseTo(250, 6)
  })

  it('puts a turned linear dimension where the file has it', () => {
    const turned = example().document.elements.find((element) => element.type === 'dimension' && element.rotation !== 0)!
    expect(round(turned.rotation)).toBe(330)
  })

  it('reads hatches as outlines without a stroke, with their look', () => {
    const hatched = example().document.elements.filter((element) => element.type === 'polyline' && element.style.stroke === 'none')
    expect(hatched.map((element) => element.type === 'polyline' && [element.style.fill, element.style.hatch?.pattern, element.style.hatch?.angle])).toEqual([
      ['none', 'lines', -45],
      ['#0000ff', undefined, undefined],
      ['none', 'cross', -45],
    ])
    const [first, , third] = hatched
    expect(first.type === 'polyline' && first.style.hatch!.spacing).toBeCloseTo(3.175 * 50, 3)
    // The edge path with an arc reaches half a circle past its straight sides.
    expect(round(third.width)).toBe(1500)
  })

  it('draws splines and part ellipses as polylines, and says so', () => {
    const { document, approximated } = example()
    expect(approximated).toEqual({ SPLINE: 2, 'ELLIPSE (partial)': 1 })
    const curves = document.elements.filter((element) => element.type === 'polyline' && element.style.stroke !== 'none')
    expect(curves).toHaveLength(3)
    const [spline, fitted, half] = curves
    expect(points(spline)[0]).toEqual([0, -10000])
    expect(points(spline)[points(spline).length - 1]).toEqual([2000, -10000])
    expect(points(fitted)).toContainEqual([3500, -10500])
    expect(points(fitted).length).toBeGreaterThan(20)
    expect([round(half.width), round(half.height)]).toEqual([1600, 400])
  })

  it('leaves out an angle whose arc asks for the side over 180°', () => {
    // Three points: the arc point at 10/20 is outside the angle from (10, 0) to (0, 10).
    const { skipped } = read(dxf({ ENTITIES: [0, 'DIMENSION', 70, 5, 10, -5, 20, -5, 13, 10, 23, 0, 14, 0, 24, 10, 15, 0, 25, 0] }))
    expect(skipped).toEqual({ DIMENSION: 1 })
  })

  it('leaves out what a spline or boundary cannot say', () => {
    const { document, skipped } = read(dxf({
      ENTITIES: [
        0, 'SPLINE', 71, 3, 40, 0, 10, 0, 20, 0, 10, 1, 20, 1,
        0, 'HATCH', 91, 0,
        0, 'DIMENSION', 70, 6,
      ],
    }))
    expect(document.elements).toEqual([])
    expect(skipped).toEqual({ SPLINE: 1, HATCH: 1, DIMENSION: 1 })
    expect(() => fromDxf(dxf({ ENTITIES: [0, 'HATCH', 91, 1, 92, 2] }))).toThrow('broken')
  })
})

describe('decodeDxf', () => {
  it('takes the code page of older files and UTF-8 from 2007', () => {
    const head = (version: string) => `9\n$ACADVER\n1\n${version}\n9\n$DWGCODEPAGE\n3\nANSI_949\n`
    // 가 in EUC-KR is B0 A1.
    const older = new Uint8Array([...new TextEncoder().encode(head('AC1015')), 0xb0, 0xa1])
    expect(decodeDxf(older).endsWith('가')).toBe(true)
    expect(decodeDxf(new TextEncoder().encode(`${head('AC1027')}가`)).endsWith('가')).toBe(true)
  })
})
