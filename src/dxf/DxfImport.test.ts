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
import { decodeDxf, fromDxf , type DxfError } from './DxfImport'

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
    const { document, skipped } = read(toDxf(source, { version: 'R12' }).dxf)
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
    // MTEXT's two paragraphs are one text of two lines.
    expect(texts.map((t) => (t as { text: string }).text)).toEqual(['Line ⌀5\ntwo {ok}'])
  })

  it.each([
    ['not a drawing', 'Not a DXF'],
    ['AutoCAD Binary DXF\r\n\x1a\0', 'Binary DXF'],
    [dxf({ ENTITIES: [] }).replace(/0\nEOF$/, ''), 'cut short'],
    ['0\nEOF', 'no sections'],
    // In a table there is no one entity to leave out.
    [dxf({ TABLES: [0, 'LAYER', 2, 'a', 62, '1e999'] }), 'usable number'],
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
      ['diameter', '', 1200, '⌀1200'],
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
    // ezdxf drew the two-line angle the long way, 270°, though its arc point is inside the 90° one.
    // The spline with control points is kept as it is; only the one of fit points alone leaves something to us.
    expect(approximated).toEqual({ SPLINE: 1, 'ELLIPSE (partial)': 1, 'DIMENSION (text differs from the file)': 1 })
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
  })
})

describe('hatch edges', () => {
  // A quadratic spline from (0, 0) to (10, 0) by (5, 5) and a line back, then a triangle: as release 2010 writes it,
  // where the spline edge counts its fit points with the code that also ends a boundary.
  const spline = (fit: (string | number)[]) => [
    0, 'HATCH', 70, 1, 91, 2,
    92, 1, 93, 2,
    72, 4, 94, 2, 73, 0, 74, 0, 95, 6, 96, 3, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 10, 0, 20, 0, 10, 5, 20, 5, 10, 10, 20, 0, ...fit,
    72, 1, 10, 10, 20, 0, 11, 0, 21, 0,
    97, 0,
    92, 2, 72, 0, 73, 1, 93, 3, 10, 20, 20, 0, 10, 30, 20, 0, 10, 30, 20, 9,
    97, 0,
    75, 1,
  ]
  const boxes = (elements: readonly EditorElement[]) =>
    elements.map((element) => [element.x, element.y, element.width, element.height].map(round))

  it.each([[[]], [[97, 0]]])('reads past a spline edge to the next boundary (%#)', (fit) => {
    const { document, approximated, skipped } = read(dxf({ ENTITIES: spline(fit) }))
    expect(skipped).toEqual({})
    expect(approximated).toEqual({ 'HATCH (curves as straight pieces)': 1, 'HATCH (holes filled)': 1 })
    expect(boxes(document.elements)).toEqual([[0, -2.5, 10, 2.5], [20, -9, 10, 9]])
  })

  it('reads a spline edge that ends its boundary', () => {
    const groups = [
      0, 'HATCH', 70, 1, 91, 1, 92, 1, 93, 2,
      72, 1, 10, 10, 20, 0, 11, 0, 21, 0,
      72, 4, 94, 2, 73, 0, 74, 0, 95, 6, 96, 3, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 10, 0, 20, 0, 10, 5, 20, 5, 10, 10, 20, 0,
    ]
    for (const fit of [[], [97, 0], [97, 2, 11, 0, 21, 0, 11, 10, 21, 0, 12, 1, 22, 1, 13, 1, 23, -1]]) {
      const { document, skipped } = read(dxf({ ENTITIES: [...groups, ...fit, 97, 0, 75, 1] }))
      expect(skipped).toEqual({})
      expect(boxes(document.elements)).toEqual([[0, -2.5, 10, 2.5]])
    }
  })

  it('follows elliptic edges, either way round', () => {
    const half = (way: number) => [
      0, 'HATCH', 70, 1, 91, 1, 92, 1, 93, 2,
      72, 3, 10, 50, 20, 0, 11, 10, 21, 0, 40, 0.5, 50, 0, 51, 180, 73, way,
      72, 1, 10, way ? 40 : 40, 20, 0, 11, 60, 21, 0,
      97, 0, 75, 1,
    ]
    // Counterclockwise it bulges up (canvas y below zero), clockwise down.
    expect(boxes(read(dxf({ ENTITIES: half(1) })).document.elements)).toEqual([[40, -5, 20, 5]])
    expect(boxes(read(dxf({ ENTITIES: half(0) })).document.elements)[0].slice(1)).toEqual([0, expect.any(Number), 5])
  })

  it('leaves a broken entity out and reads the rest', () => {
    const { document, skipped } = read(dxf({
      ENTITIES: [0, 'HATCH', 91, 1, 92, 2, 0, 'LINE', 11, 5, 0, 'CIRCLE', 40, '1e999', 0, 'LINE', 11, 7],
    }))
    expect(document.elements.map((element) => element.width)).toEqual([5, 7])
    expect(skipped).toEqual({ 'HATCH (broken)': 1, 'CIRCLE (broken)': 1 })
  })
})

describe('a dimension with settings of its own', () => {
  const dimension = (extra: (string | number)[], block: string) =>
    read(dxf({
      TABLES: [0, 'TABLE', 2, 'DIMSTYLE', 0, 'DIMSTYLE', 2, 'S', 40, 2, 140, 2.5, 144, 1, 271, 0, 0, 'ENDTAB'],
      BLOCKS: [0, 'BLOCK', 2, '*D1', 0, 'MTEXT', 1, block, 0, 'ENDBLK'],
      ENTITIES: [0, 'DIMENSION', 2, '*D1', 3, 'S', 70, 1, 10, 0, 20, 20, 13, 0, 23, 0, 14, 100, 24, 0, ...extra],
    }))
  const own = [
    1001, 'ACAD', 1000, 'DSTYLE', 1002, '{', 1070, 144, 1040, 0.1, 1070, 271, 1070, 1, 1070, 140, 1040, 5, 1070, 40, 1040, 3, 1002, '}',
  ]

  it('takes them over its style', () => {
    const { document, approximated } = dimension(own, '\\A1;10,0')
    const [element] = document.elements
    // The length factor is kept, so that the number follows the dimension when it is changed.
    expect(element).toMatchObject({ type: 'dimension', precision: 1, style: { factor: 0.1 } })
    expect(element.type === 'dimension' && element.text).toBeUndefined()
    expect(element.type === 'dimension' && getDimensionGeometry(element).text).toBe('10')
    expect(element.type === 'dimension' && element.style.fontSize).toBeCloseTo(15 / 0.72, 6)
    expect(approximated).toEqual({})
  })

  it('reports a number that the file wrote otherwise', () => {
    expect(dimension([], '100').approximated).toEqual({})
    expect(dimension([], '100 mm').approximated).toEqual({ 'DIMENSION (text differs from the file)': 1 })
    expect(dimension([], '10').approximated).toEqual({ 'DIMENSION (text differs from the file)': 1 })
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

describe('import errors', () => {
  it('carry a code and what fills their message', () => {
    const thrown = (run: () => unknown) => {
      try {
        run()
      } catch (error) {
        return error as DxfError
      }
      throw new Error('nothing was thrown')
    }
    expect(thrown(() => fromDxf('x\ny'))).toMatchObject({ name: 'DxfError', code: 'not-dxf', params: { line: 1 } })
    expect(thrown(() => fromDxf('AutoCAD Binary DXF'))).toMatchObject({ code: 'binary' })
    expect(thrown(() => fromDxf('0\nEOF'))).toMatchObject({ code: 'no-sections' })
    expect(thrown(() => fromDxf('0\nSECTION', { characters: 2 }))).toMatchObject({ code: 'too-large', params: { limit: 2 } })
  })
})
