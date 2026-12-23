import { describe, expect, it } from 'vitest'
import { toDxf } from '../dxf/DxfExport'
import { fromDxf } from '../dxf/DxfImport'
import { dragGrip, getGrips } from '../edit/Grips'
import { stretchElements } from '../edit/Stretch'
import { mirrorElements, rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { trimElement } from '../edit/Trim'
import { createLineElement } from '../elements/LineElement'
import { createTableElement, TABLE_LIMITS } from '../elements/TableElement'
import { getTableGeometry } from '../geometry/Table'
import { getPaintExtent } from '../geometry/Extent'
import { hitTestElement } from '../geometry/HitTest'
import { toCanvasPoint } from '../geometry/Placement'
import { resizeElementToBox } from '../geometry/Transform'
import { toSvgFragment } from '../renderer/svg/SvgExport'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { makeBlock, pickElement } from './Block'
import { createEmptyEditorDocument, requiredSchemaVersion, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { EditorElement, TableElement, TextElement } from './EditorElement'
import { applyLayers, createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { explodeTable, fitTableRows, insertInTable, mergeCells, parseCellText, pasteCells, removeFromTable, setCellText, splitCell, tableCellAt, tablePlaceAt, tableRange, tableText } from './Table'

const id = toElementId
const table = createTableElement({
  id: id('t'),
  at: { x: 100, y: 200 },
  columns: [60, 40, 40],
  rows: [20, 20, 20],
  cells: [
    { row: 0, col: 0, text: '설비 목록', colSpan: 3, align: 'center' },
    { row: 1, col: 0, text: 'P-101' },
    { row: 1, col: 2, text: '2', align: 'right', rowSpan: 2 },
  ],
  style: { fontSize: 10 },
})
const holding = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), units: 'mm', elements })
const corners = (element: EditorElement) =>
  [[0, 0], [element.width, element.height]]
    .map(([x, y]) => toCanvasPoint(element)({ x, y }))
    .map(({ x, y }) => [Math.round(x * 1e6) / 1e6 + 0, Math.round(y * 1e6) / 1e6 + 0])

describe('a table', () => {
  it('is as large as its columns and rows, and draws no line inside a merged cell', () => {
    expect([table.width, table.height]).toEqual([140, 60])
    const { lines, texts } = getTableGeometry(table)
    const drawn = lines.map(([a, b]) => [a.x, a.y, b.x, b.y])
    // Across the top cell no line goes down, and the cell of two rows is not cut in two.
    expect(drawn).toContainEqual([60, 20, 60, 60])
    expect(drawn).toContainEqual([0, 40, 100, 40])
    expect(drawn).not.toContainEqual([60, 0, 60, 60])
    expect(texts.map((line) => [line.text, line.at.x, line.anchor])).toEqual([['설비 목록', 70, 'middle'], ['P-101', 3, 'start'], ['2', 137, 'end']])
  })

  it('is refused when its cells are not a table', () => {
    const make = (change: object) => () => createTableElement({ ...table, at: { x: 0, y: 0 }, ...change })
    expect(make({ columns: [] })).toThrow()
    expect(make({ rows: [0] })).toThrow()
    expect(make({ columns: Array(101).fill(1) })).toThrow()
    expect(make({ columns: Array(100).fill(1), rows: Array(51).fill(1), cells: [] })).toThrow()
    expect(make({ cells: [{ row: 0, col: 2, text: '', colSpan: 2 }] })).toThrow()
    expect(make({ cells: [{ row: 0, col: 0, text: 'a', colSpan: 2 }, { row: 0, col: 1, text: 'b' }] })).toThrow()
    expect(make({ cells: [{ row: 0, col: 0, text: 'x'.repeat(TABLE_LIMITS.text + 1) }] })).toThrow()
  })

  it('is saved as version 5, in the drawing or in a block', () => {
    const saved = serializeEditorDocument(holding(table))
    expect(JSON.parse(saved).schemaVersion).toBe(5)
    expect(deserializeEditorDocument(saved).elements).toEqual([table])
    expect(requiredSchemaVersion(makeBlock(holding(table), [table.id], 'B', { x: 0, y: 0 })!.document)).toBe(5)
    const bad = JSON.stringify({ ...JSON.parse(saved), elements: [{ ...table, cells: [{ row: 9, col: 0, text: '' }] }] })
    expect(() => deserializeEditorDocument(bad)).toThrow()
  })

  it('makes its rows higher for text that needs it, and never lower', () => {
    expect(fitTableRows(table)).toBe(table)
    const long = { ...table, cells: [{ row: 1, col: 1, text: 'one two three four\nfive' }] }
    const fitted = fitTableRows(long)
    expect(fitted.rows[1]).toBeGreaterThan(40)
    expect([fitted.rows[0], fitted.rows[2]]).toEqual([20, 20])
    expect(fitted.height).toBe(fitted.rows[0] + fitted.rows[1] + fitted.rows[2])
  })

  it('moves, turns, mirrors, scales, stretches and resizes as one', () => {
    expect(corners(rotateElementsAbout([table], { x: 100, y: 200 }, 90)[0])).toEqual([[100, 200], [40, 340]])
    const mirrored = mirrorElements([table], { x: 0, y: 0 }, { x: 0, y: 1 })[0] as TableElement
    // In the mirrored place and still read from the left.
    expect(corners(mirrored)).toEqual([[-240, 200], [-100, 260]])
    expect(mirrored.columns).toEqual(table.columns)
    const doubled = scaleElementsAbout([table], { x: 100, y: 200 }, 2)[0] as TableElement
    expect([doubled.columns, doubled.width, doubled.style.fontSize]).toEqual([[120, 80, 80], 280, 10])
    expect(stretchElements([table], { x: 150, y: 220, width: 50, height: 20 }, { x: 5, y: 5 })[0]).toMatchObject({ x: 105, y: 205 })
    const wider = resizeElementToBox(table, { x: 100, y: 200, width: 280, height: 60 })
    expect([wider.columns, wider.rows]).toEqual([[120, 80, 80], [20, 20, 20]])
    expect(resizeElementToBox(table, { x: 0, y: 0, width: 0, height: 0 })).toBe(table)
    expect(dragGrip(table, getGrips(table)[0].id, { x: 0, y: 0 })).toMatchObject({ x: 0, y: 0 })
  })

  it('is picked anywhere on it, snapped to at its corners and not trimmed', () => {
    expect(hitTestElement(table, { x: 170, y: 230 })).toBe(true)
    expect(hitTestElement(table, { x: 300, y: 230 })).toBe(false)
    expect(findObjectSnap([table], { x: 241, y: 201 }, { radius: 3 })).toMatchObject({ kind: 'endpoint', point: { x: 240, y: 200 } })
    const cutter = createLineElement({ id: id('c'), start: { x: 150, y: 0 }, end: { x: 150, y: 400 } })
    expect(trimElement(table, [cutter], { x: 200, y: 200 }, () => id('n'))).toBeNull()
  })

  it('paints its lines and text into SVG, and takes a layer’s colour', () => {
    const { content, bounds } = toSvgFragment([table])
    expect(content).toContain('설비 목록')
    expect(content).toContain('text-anchor="end"')
    expect(bounds!.width).toBeGreaterThanOrEqual(140)
    const layered = { ...table, layerId: 'n', byLayer: { color: true } }
    const [shown] = applyLayers([layered], [createLayer({ id: 'n', name: 'N', color: '#ff0000' })]) as TableElement[]
    expect(shown.style).toMatchObject({ stroke: '#ff0000', color: '#ff0000' })
  })

  it('comes apart into its lines and texts', () => {
    const parts = explodeTable(table)
    expect(parts.filter((part) => part.type === 'line').length).toBe(getTableGeometry(table).lines.length)
    expect(parts.filter((part): part is TextElement => part.type === 'text').map((part) => part.text)).toEqual(['설비 목록', 'P-101', '2'])
  })

  it('takes its box from its columns and rows when read, whatever the file says', () => {
    const saved = JSON.parse(serializeEditorDocument(holding(table)))
    saved.elements[0].width = 999
    saved.elements[0].height = 1
    expect(deserializeEditorDocument(JSON.stringify(saved)).elements[0]).toMatchObject({ width: 140, height: 60 })
  })

  it('says that DXF leaves the fill out', () => {
    const filled = { ...table, style: { ...table.style, fill: '#eef2ff' } }
    for (const version of ['2007', 'R12'] as const) {
      const notes = toDxf(holding(filled), version === 'R12' ? { version } : {}).notes.map((note) => note.reason)
      expect(notes).toEqual(['table-as-block', 'table-fill-left-out'])
    }
  })

  it('works through a table near the limits', () => {
    const cells = Array.from({ length: 5000 }, (_, index) => ({ row: Math.floor(index / 10), col: index % 10, text: 'P-101' }))
    const large = createTableElement({ id: id('big'), at: { x: 0, y: 0 }, columns: Array(10).fill(60), rows: Array(500).fill(20), cells, style: { fontSize: 10 } })
    const { lines, texts } = getTableGeometry(large)
    expect([lines.length, texts.length]).toEqual([501 + 11, 5000])
    expect(texts[4999].at.x).toBeCloseTo(540 + 3)
    expect(fitTableRows(large)).toBe(large)
    expect(getPaintExtent(large).height).toBeGreaterThanOrEqual(10000)
    expect(toSvgFragment([large]).bounds!.height).toBeCloseTo(10001)
    expect(toDxf(holding(large)).dxf).toContain('FLOWMAT_TABLE_1')
  })

  it('goes to DXF as a block of lines and texts, its definition with it', () => {
    const turned = { ...table, rotation: 30 }
    const { dxf, notes } = toDxf(holding(turned))
    expect(notes).toEqual([{ id: 't', reason: 'table-as-block' }])
    expect(dxf).not.toContain('ACAD_TABLE')
    expect(dxf).toContain('FLOWMAT_TABLE_1')
    const xdata = dxf.split('\r\n1001\r\nFLOWMAT\r\n1000\r\nTABLE\r\n')[1].split('\r\n0\r\n')[0].split('\r\n')
    expect(JSON.parse(xdata.filter((_, index) => index % 2 === 1).join('')).cells).toEqual(table.cells)

    const old = toDxf(holding(turned), { version: 'R12' })
    expect(old.notes).toEqual([{ id: 't', reason: 'table-as-block' }])
    expect(old.dxf).toContain('\r\nLINE\r\n')
    expect(old.dxf).toContain('\r\nTEXT\r\n')
  })

  it('leaves the definition out of DXF when it is too long for extended data', () => {
    const cells = Array.from({ length: 20 }, (_, row) => ({ row, col: 0, text: '가'.repeat(400) }))
    const long = createTableElement({ id: id('l'), at: { x: 0, y: 0 }, columns: [1000], rows: Array(20).fill(20), cells })
    expect(toDxf(holding(long)).dxf).not.toContain('\r\nTABLE\r\n1000')
  })
})

describe('cells typed and pasted', () => {
  it('reads what a spreadsheet copies, quoted cells and Windows line breaks too', () => {
    expect(parseCellText('a\tb\r\n"two\r\nlines"\t"say ""hi"""\r\n')).toEqual([['a', 'b'], ['two\nlines', 'say "hi"']])
    expect(parseCellText('"open\tc')).toEqual([['"open', 'c']])
    expect(parseCellText('12"\t"x" y')).toEqual([['12"', '"x" y']])
    expect(parseCellText('a\t\n\tb')).toEqual([['a', ''], ['', 'b']])
    expect(parseCellText(tableText(table))[0]).toEqual(['설비 목록', '', ''])
    const odd = setCellText(table, { row: 1, col: 1 }, 'x\ty\n"z"')!
    expect(parseCellText(tableText(odd))[1][1]).toBe('x\ty\n"z"')
  })

  it('puts new words in a cell, the one that spans it for a covered place', () => {
    const changed = setCellText(table, { row: 2, col: 2 }, '3')!
    expect(changed.cells.filter((cell) => cell.col === 2)).toEqual([{ row: 1, col: 2, text: '3', align: 'right', rowSpan: 2 }])
    expect(setCellText(table, { row: 1, col: 0 }, 'P-101')).toBe(table)
    expect(setCellText(table, { row: 1, col: 0 }, '')!.cells).toHaveLength(2)
    expect(tableCellAt(setCellText(table, { row: 2, col: 1 }, 'a\r\nb')!, { row: 2, col: 1 })!.text).toBe('a\nb')
    expect(setCellText(table, { row: 1, col: 1 }, 'x'.repeat(TABLE_LIMITS.text + 1))).toBeNull()
  })

  it('pastes a block of cells, growing the table, and refuses what it cannot hold whole', () => {
    const grown = pasteCells(table, { row: 2, col: 1 }, [['a', '', 'c'], ['d']])!
    expect([grown.rows.length, grown.columns]).toEqual([4, [60, 40, 40, 40]])
    expect(tableCellAt(grown, { row: 2, col: 3 })!.text).toBe('c')
    // Words for a covered place would be lost.
    expect(pasteCells(table, { row: 0, col: 0 }, [['a', 'b']])).toBeNull()
    expect(pasteCells(table, { row: 0, col: 0 }, [['a', '']])).not.toBeNull()
    expect(pasteCells(table, { row: 499, col: 0 }, [['a'], ['b']])).toBeNull()
  })

  it('stores nothing of the place it was given but the row and column', () => {
    const given = { row: 2, col: 1, focus: 3, id: 'x' }
    expect(tableCellAt(setCellText(table, given, 'n')!, given)).toEqual({ row: 2, col: 1, text: 'n' })
  })

  it('tells which cell a point is in', () => {
    expect(tablePlaceAt(table, { x: 130, y: 50 })).toEqual({ row: 1, col: 2 })
    expect(tablePlaceAt(table, { x: 70, y: 10 })).toEqual({ row: 0, col: 0 })
    expect(tablePlaceAt(table, { x: 150, y: 10 })).toBeNull()
  })
})

describe('rows, columns and merged cells', () => {
  const spans = (element: TableElement) => element.cells.map((cell) => [cell.row, cell.col, cell.rowSpan ?? 1, cell.colSpan ?? 1, cell.text])

  it('puts a row or column in, growing what runs across it', () => {
    const taller = insertInTable(table, 'row', 2)!
    expect(taller.rows).toEqual([20, 20, 20, 20])
    expect(spans(taller)).toContainEqual([1, 2, 3, 1, '2'])
    const wider = insertInTable(table, 'column', 0)!
    expect(wider.columns).toEqual([60, 60, 40, 40])
    expect(spans(wider)).toContainEqual([0, 1, 1, 3, '설비 목록'])
    expect(insertInTable(table, 'row', 3)!.rows).toHaveLength(4)
    expect(insertInTable({ ...table, rows: Array(500).fill(20), cells: [] }, 'row', 0)).toBeNull()
  })

  it('takes one out, a merged cell only getting smaller', () => {
    const shorter = removeFromTable(table, 'row', 1)!
    expect(shorter.rows).toEqual([20, 20])
    // 'P-101' went with its row; the cell that reached below stays with its words.
    expect(spans(shorter)).toEqual([[0, 0, 1, 3, '설비 목록'], [1, 2, 1, 1, '2']])
    expect(spans(removeFromTable(table, 'column', 0)!)).toContainEqual([0, 0, 1, 2, '설비 목록'])
    expect(removeFromTable({ ...table, rows: [20], cells: [] }, 'row', 0)).toBeNull()
  })

  it('merges a range with all the merged cells it touches, and takes it apart', () => {
    expect(tableRange(table, { row: 2, col: 1 }, { row: 2, col: 2 })).toEqual({ row: 1, col: 1, rowSpan: 2, colSpan: 2 })
    const merged = mergeCells(table, { row: 1, col: 0 }, { row: 2, col: 1 })
    expect(spans(merged)).toEqual([[0, 0, 1, 3, '설비 목록'], [1, 2, 2, 1, '2'], [1, 0, 2, 2, 'P-101']])
    expect(spans(splitCell(merged, { row: 2, col: 1 }))).toContainEqual([1, 0, 1, 1, 'P-101'])
    expect(mergeCells(table, { row: 0, col: 1 }, { row: 0, col: 2 })).toBe(table)
    expect(splitCell(table, { row: 1, col: 0 })).toBe(table)
  })
})

describe('a table read back from DXF', () => {
  const layers = [createLayer({ id: 'n', name: 'Notes', color: '#ff0000' })]
  const own = { ...table, rotation: 30, layerId: 'n', byLayer: { color: true } }
  const written = () => toDxf({ ...holding(own), layers }).dxf

  it('comes back as the table, from the definition that goes with its block', () => {
    const { document, approximated } = fromDxf(written())
    expect(approximated).toEqual({})
    const [back] = document.elements as TableElement[]
    expect(back.type).toBe('table')
    expect([back.columns, back.rows, back.cells, back.rotation]).toEqual([own.columns, own.rows, own.cells, 30])
    expect(corners(back)).toEqual(corners(own))
    expect(back.byLayer).toEqual({ color: true })
    expect(document.blocks ?? []).toEqual([])
  })

  it('is read as its block, not as the old words, once another program has changed them', () => {
    for (const changed of [written().replace('\r\n1\r\nP-101\r\n', '\r\n1\r\nP-999\r\n'), written().replace(/(\r\n0\r\nLINE\r\n[^]*?\r\n11\r\n)/, '$19')]) {
      const { document, approximated } = fromDxf(changed)
      expect(approximated).toEqual({ 'TABLE (text)': 1 })
      expect(document.elements[0].type).toBe('insert')
    }
  })

  /** The file with its definition changed. */
  const redefined = (change: (definition: Record<string, any>) => void) => {
    const dxf = written()
    const [before, rest] = dxf.split('\r\n1000\r\nTABLE\r\n')
    const lines = rest.split('\r\n')
    let end = 0
    while (lines[end] === '1000') end += 2
    const definition = JSON.parse(lines.slice(0, end).filter((_, index) => index % 2 === 1).join(''))
    change(definition)
    return [before, '1000', 'TABLE', '1000', JSON.stringify(definition), ...lines.slice(end)].join('\r\n')
  }

  it('is read as its block when the definition could not be saved and opened again', () => {
    for (const change of [
      (d: any) => (d.style.strokeWidth = 'x'),
      (d: any) => (d.style.opacity = 'y'),
      (d: any) => (d.style.fill = { a: 1 }),
      (d: any) => (d.byLayer = 7),
      (d: any) => (d.byLayer = { color: 'yes' }),
    ]) {
      const { document } = fromDxf(redefined(change))
      expect(document.elements[0].type).toBe('insert')
      expect(() => deserializeEditorDocument(serializeEditorDocument(document))).not.toThrow()
    }
    const extra = fromDxf(redefined((d) => (d.style.zz = 1))).document.elements[0] as TableElement
    expect(extra.type).toBe('table')
    expect(extra.style).not.toHaveProperty('zz')
  })

  it('is read as its block once another program has changed a colour, width or layer in it', () => {
    const dxf = written()
    const from = dxf.indexOf('\r\n0\r\nLINE\r\n')
    const inBlock = (pattern: RegExp, to: string) => dxf.slice(0, from) + dxf.slice(from).replace(pattern, to)
    for (const changed of [
      inBlock(/\r\n8\r\n[^\r]*/, '\r\n8\r\nOTHER'),
      inBlock(/\r\n370\r\n[^\r]*/, '\r\n370\r\n50'),
      inBlock(/\r\n62\r\n[^\r]*/, '\r\n62\r\n256\r\n420\r\n255'),
    ]) {
      expect(fromDxf(changed).document.elements[0].type).toBe('insert')
    }
  })

  it('reads an ACAD_TABLE’s sizes, words and merged cells', () => {
    const cell = (text: string, extra: (string | number)[] = []) => [171, 1, ...extra, 1, text]
    const groups = [
      0, 'SECTION', 2, 'ENTITIES', 0, 'ACAD_TABLE', 100, 'AcDbEntity', 100, 'AcDbBlockReference', 2, '*T1', 10, 5, 20, -5,
      100, 'AcDbTable', 11, 1, 21, 0, 91, 2, 92, 2, 141, 16, 141, 16, 142, 80, 142, 40,
      ...cell('Title', [175, 2, 176, 1]), ...cell('', [173, 1]), ...cell('A\\Pb'), ...cell('2'),
      0, 'ENDSEC', 0, 'EOF',
    ]
    const { document, approximated } = fromDxf(groups.join('\n'))
    const [read] = document.elements as TableElement[]
    expect(read).toMatchObject({ type: 'table', x: 5, y: 5, columns: [80, 40], rows: [16, 16] })
    expect(read.cells).toEqual([
      { row: 0, col: 0, text: 'Title', colSpan: 2 },
      { row: 1, col: 0, text: 'A\nb' },
      { row: 1, col: 1, text: '2' },
    ])
    expect(approximated).toEqual({ 'ACAD_TABLE (styles)': 1 })
  })

  it('takes an ACAD_TABLE it cannot follow as nothing without its block', () => {
    const groups = [0, 'SECTION', 2, 'ENTITIES', 0, 'ACAD_TABLE', 100, 'AcDbTable', 91, 3, 92, 1, 0, 'ENDSEC', 0, 'EOF']
    expect(fromDxf(groups.join('\n')).skipped).toEqual({ ACAD_TABLE: 1 })
  })

  it('lets an empty place of a table show what lies under it', () => {
    const under = createLineElement({ id: id('u'), start: { x: 100, y: 250 }, end: { x: 240, y: 250 }, order: 0 })
    const stack = holding(under, { ...table, order: 1 })
    // An empty cell over the line, and one with nothing under it.
    expect(pickElement(stack, { x: 170, y: 250 })!.id).toBe('u')
    expect(pickElement(stack, { x: 170, y: 232 })!.id).toBe('t')
    expect(pickElement(stack, { x: 103, y: 230 })!.id).toBe('t')
  })
})
