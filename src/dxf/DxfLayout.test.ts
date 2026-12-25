import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import { serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { createLayer } from '../model/EditorLayer'
import { toElementId } from '../model/ElementId'
import type { Layout } from '../model/Layout'
import { toDxf } from './DxfExport'
import { fromDxf } from './DxfImport'

const line = (name: string, to: number) => createLineElement({ id: toElementId(name), start: { x: 0, y: 0 }, end: { x: to, y: 0 } })
const sheet = (name: string, extra: Partial<Layout> = {}): Layout => ({ id: name, name, paper: 'A3', landscape: true, viewports: [], elements: [], ...extra })
const drawing: EditorDocument = {
  ...createEmptyEditorDocument(),
  units: 'mm',
  layers: [createLayer({ id: 'w', name: 'Pipes' })],
  elements: [line('a', 1000)],
  layouts: [
    sheet('First', {
      viewports: [{ id: 'v', x: 10, y: 10, width: 200, height: 150, center: { x: 500, y: 20 }, scale: 10, hiddenLayerIds: ['w', 'gone'], locked: true }],
      elements: [line('p', 100)],
    }),
    sheet('Second', { paper: { width: 297, height: 210 }, elements: [line('q', 50)] }),
  ],
}

/** The groups of the file, as records that start at a group 0. */
function records(dxf: string): [number, string][][] {
  const lines = dxf.split(/\r?\n/)
  const found: [number, string][][] = []
  for (let index = 0; index + 1 < lines.length; index += 2) {
    const group: [number, string] = [Number(lines[index]), lines[index + 1].trim()]
    if (group[0] === 0) found.push([])
    found[found.length - 1]?.push(group)
  }
  return found
}
const value = (record: [number, string][], code: number) => record.find((group) => group[0] === code)?.[1]

describe('layouts in DXF', () => {
  const { dxf, skipped } = toDxf(drawing)
  const all = records(dxf)
  const of = (type: string) => all.filter((record) => record[0][1] === type)

  it('writes a paper space for each, with its elements marked as on paper', () => {
    expect(skipped.layouts).toBeUndefined()
    expect(of('LAYOUT').map((record) => record.filter((group) => group[0] === 1).map((group) => group[1]))).toEqual([['', 'Model'], ['', 'First'], ['', 'Second']])
    expect(of('BLOCK').map((record) => value(record, 2)).filter((name) => name!.startsWith('*Paper'))).toEqual(['*Paper_Space', '*Paper_Space0'])
    const onPaper = of('LINE').filter((record) => value(record, 67) === '1')
    // Paper millimetres run down from the top; DXF's run up from the bottom.
    expect(onPaper.map((record) => [Number(value(record, 11)), Number(value(record, 21))])).toEqual([[50, 210], [100, 297]])
  })

  it('writes each viewport with what it shows of the model, its height at the scale and its frozen layers', () => {
    const viewports = of('VIEWPORT')
    // One for each paper as a whole, and the one asked for.
    expect(viewports.map((record) => value(record, 69))).toEqual(['1', '1', '2'].sort())
    const own = viewports.find((record) => value(record, 69) === '2')!
    expect([10, 20, 40, 41, 12, 22, 45].map((code) => Number(value(own, code)))).toEqual([110, 212, 200, 150, 500, -20, 1500])
    const pipes = of('LAYER').find((record) => value(record, 2) === 'Pipes')!
    expect(own.filter((group) => group[0] === 331).map((group) => group[1])).toEqual([value(pipes, 5)])
    expect(Number(value(own, 90))).toBe(0x4000)
    expect(of('LAYER').map((record) => value(record, 2))).toContain('VIEWPORTS')
  })

  it('is read back as the model alone, and left out of R12 with a word', () => {
    expect(fromDxf(dxf).document.elements).toHaveLength(1)
    expect(toDxf(drawing, { version: 'R12' }).skipped.layouts).toBe(2)
  })
})

describe('paper space on reading', () => {
  const entity = (paper: boolean, x: number) => ['0', 'LINE', ...(paper ? ['67', '1'] : []), '10', '0', '20', '0', '11', String(x), '21', '0']
  const file = (...entities: string[][]) => ['0', 'SECTION', '2', 'ENTITIES', ...entities.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\n')

  it('is left out, with a word, where the file has a model; a file drawn on paper alone is read', () => {
    const both = fromDxf(file(entity(false, 10), entity(true, 99)))
    expect([both.document.elements.length, both.skipped]).toEqual([1, { 'LINE (paper space)': 1 }])
    expect(fromDxf(file(entity(true, 99))).document.elements).toHaveLength(1)
  })
})

describe('reading layouts back', () => {
  // A drawing in metres with paper in millimetres, and two scales on one sheet.
  const metres: EditorDocument = {
    ...createEmptyEditorDocument(),
    units: 'm',
    layers: [createLayer({ id: 'w', name: 'Pipes' })],
    elements: [line('a', 20)],
    layouts: [
      sheet('평면', {
        viewports: [
          { id: 'one', x: 10, y: 10, width: 200, height: 150, center: { x: 10, y: -2 }, scale: 50, hiddenLayerIds: ['w'] },
          { id: 'two', x: 220, y: 20, width: 180, height: 120, center: { x: 1, y: 3 }, scale: 10, locked: true },
        ],
        elements: [line('p', 100)],
      }),
      sheet('세로', { paper: 'A4', landscape: false, viewports: [{ id: 'v', x: 5, y: 5, width: 100, height: 100, center: { x: 0, y: 0 }, scale: 100 }] }),
      sheet('자유', { paper: { width: 500, height: 100 }, elements: [line('q', 9)] }),
    ],
  }
  const { dxf } = toDxf(metres)

  it('gives the same sheets, windows and paper elements', () => {
    const { document, skipped } = fromDxf(dxf, { layouts: true })
    expect(skipped).toEqual({})
    expect(document.elements).toHaveLength(1)
    const strip = (layouts: readonly Layout[]) =>
      layouts.map(({ name, paper, landscape, viewports, elements }) => ({
        name,
        paper,
        landscape,
        viewports: viewports.map(({ x, y, width, height, center, scale, locked, hiddenLayerIds }) => ({
          numbers: [x, y, width, height, center.x, center.y, scale].map((value) => Number(value.toFixed(6))),
          locked: Boolean(locked),
          hidden: hiddenLayerIds?.length ?? 0,
        })),
        ends: elements.map((element) => [element.x, element.y, element.width].map((value) => Number(value.toFixed(6)))),
      }))
    expect(strip(document.layouts!)).toEqual(strip(metres.layouts!))
    expect(document.layouts![0].viewports[0].hiddenLayerIds).toEqual([document.layers![0].id])
    expect(() => serializeEditorDocument(document)).not.toThrow()
  })

  it('makes no layout of a sheet with nothing on it, whatever its name', () => {
    const empty = toDxf({ ...metres, layouts: [sheet('빈 장')] }).dxf
    expect(fromDxf(empty, { layouts: true }).document.layouts).toBeUndefined()
  })

  /** Our file with the pairs of every viewport put through `change`; null drops a pair. */
  const viewportsWith = (change: (code: string, value: string) => string | null) => {
    const lines = dxf.split(/\r?\n/)
    const out: string[] = []
    let inside = false
    for (let index = 0; index + 1 < lines.length; index += 2) {
      const [code, value] = [lines[index].trim(), lines[index + 1].trim()]
      if (code === '0') inside = value === 'VIEWPORT'
      const next = inside && code !== '0' ? change(code, value) : lines[index + 1]
      if (next !== null) out.push(lines[index], next)
    }
    return fromDxf(out.join('\n'), { layouts: true })
  }
  const counts = (result: ReturnType<typeof fromDxf>) => result.document.layouts!.map((layout) => layout.viewports.length)

  // As AutoCAD writes a layout it has not opened: numbers and statuses all 0.
  it('reads the windows of a layout whose viewports all say number and status 0', () => {
    const result = viewportsWith((code, value) => (code === '68' || code === '69' ? '0' : value))
    // The third sheet has no window of its own.
    expect(counts(result)).toEqual([2, 1, 0])
    expect(result.skipped).toEqual({})
  })

  it('asks the status only where a viewport has no flags', () => {
    const bare = viewportsWith((code, value) => (code === '90' ? null : code === '68' ? '0' : value))
    expect(bare.skipped['VIEWPORT (off)']).toBe(3)
  })

  it('does not count the paper’s own window where layouts are not asked for', () => {
    const entity = (...pairs: (string | number)[]) => pairs.map(String)
    const file = (...viewports: string[][]) =>
      [entity(0, 'SECTION', 2, 'ENTITIES'), entity(0, 'LINE', 10, 0, 20, 0, 11, 1, 21, 0), ...viewports, entity(0, 'ENDSEC', 0, 'EOF')].flat().join('\n')
    // As AutoCAD writes a layout it has not opened: every number 0.
    const paper = entity(0, 'VIEWPORT', 67, 1, 69, 0)
    expect(fromDxf(file(paper)).skipped).toEqual({})
    expect(fromDxf(file(paper, entity(0, 'VIEWPORT', 67, 1, 69, 0))).skipped).toEqual({ 'VIEWPORT (paper space)': 1 })
  })

  it('is only done where asked', () => {
    const { document, skipped } = fromDxf(dxf)
    expect(document.layouts).toBeUndefined()
    expect(skipped['VIEWPORT (paper space)']).toBeGreaterThan(0)
  })

  it('names the windows it cannot show as they are', () => {
    /** The file with one value of the first window asked for (number 2) changed. */
    const changed = (code: string, value: string) => {
      const lines = dxf.split(/\r?\n/)
      const at = lines.findIndex((entry, index) => entry.trim() === '69' && lines[index + 1].trim() === '2')
      // Its status (68) is written just before its number.
      let index = code === '68' ? at - 2 : at + 2
      while (lines[index].trim() !== code) index += 2
      lines[index + 1] = value
      return fromDxf(lines.join('\n'), { layouts: true })
    }
    for (const [code, value, what] of [['51', '30', 'rotated'], ['90', '65536', 'clipped'], ['90', '131072', 'off'], ['16', '1', '3D view']]) {
      const result = changed(code, value)
      expect(result.skipped[`VIEWPORT (${what})`]).toBe(1)
      // Three are asked for in all.
      expect(result.document.layouts!.flatMap((layout) => layout.viewports)).toHaveLength(2)
    }
  })
})

// Written by ezdxf 1.4.5 and cut down to what is read. The model is in metres; one sheet is in millimetres with margins
// of 5 at the left and 10 at the bottom, the other in inches.
describe('layouts another library wrote', () => {
  const { document, skipped, approximated } = fromDxf(readFileSync(new URL('./fixtures/layouts.dxf', import.meta.url), 'utf8'), { layouts: true })
  const windows = (at: number) =>
    document.layouts![at].viewports.map((view) => [view.x, view.y, view.width, view.height, view.center.x, view.center.y, view.scale].map((n) => Number(n.toFixed(4))))

  it('reads each window’s place, what it shows and its scale, and names the turned one', () => {
    expect(document.layouts!.map((layout) => [layout.name, layout.paper, layout.landscape])).toEqual([
      ['Layout1', 'A3', true],
      ['Inch', { width: 279.4, height: expect.closeTo(215.9, 6) }, true],
    ])
    expect(windows(0)).toEqual([[10, 122, 200, 150, 10, -2, 50], [225, 137, 180, 120, 1, 3, 10]])
    expect(windows(1)).toEqual([[38.1, 31.75, 203.2, 152.4, 0, 0, 20]])
    expect(document.layouts![0].viewports[0].hiddenLayerIds).toHaveLength(1)
    expect(skipped).toEqual({ 'VIEWPORT (rotated)': 1 })
  })

  it('puts what stands on an inch sheet in millimetres', () => {
    expect(approximated).toMatchObject({ 'LAYOUT (inch paper)': 1 })
    const [own] = document.layouts![1].elements
    expect([own.x, own.y, own.width].map((n) => Number(n.toFixed(4)))).toEqual([25.4, 190.5, 50.8])
  })
})

// Written by ezdxf 1.4.5: margins 10, 15, 20, 25 (top, right, bottom, left) and a plot origin of 3, 4; a plot at 1:2; a
// turned plot; and a frozen layer put under the old code 341.
describe('page setups of another library’s file', () => {
  const { document, approximated } = fromDxf(readFileSync(new URL('./fixtures/plot.dxf', import.meta.url), 'utf8'), { layouts: true })
  const sheetOf = (name: string) => document.layouts!.find((layout) => layout.name === name)!
  const window_ = (name: string) => {
    const [view] = sheetOf(name).viewports
    return [view.x, view.y, view.width, view.height, view.scale].map((value) => Number(value.toFixed(4)))
  }

  it('stands the paper space inside the margins, moved by the plot origin', () => {
    // Left 25 + 3 and bottom 20 + 4: the window's centre (50, 40) is at (78, 64) from the lower left.
    expect(window_('Layout1')).toEqual([38, 203, 80, 60, 10])
    expect(approximated).toMatchObject({ 'LAYOUT (plot origin)': 1 })
  })

  it('takes the plot scale into the size of what is on the paper', () => {
    // 80 by 60 units at 1:2 are 40 by 30 millimetres, showing 600 of the model: 1:20.
    expect(window_('Half')).toEqual([5, 262, 40, 30, 20])
    const [own] = sheetOf('Half').elements
    expect(own.width).toBeCloseTo(5)
    expect(approximated).toMatchObject({ 'LAYOUT (plot scale)': 1 })
  })

  it('turns the margins with the paper', () => {
    expect([sheetOf('Turned').paper, sheetOf('Turned').landscape]).toEqual(['A3', true])
    // Turned a quarter counter-clockwise, the layout's left is the paper's top margin (10) and its bottom the left (25).
    expect(window_('Turned')).toEqual([20, 297 - 25 - 40 - 30, 80, 60, 10])
  })

  it('reads frozen layers under the old code too', () => {
    expect(sheetOf('Old').viewports[0].hiddenLayerIds).toEqual([document.layers!.find((layer) => layer.name === 'PIPES')!.id])
  })
})

// Values as AutoCAD writes them for a turned Letter sheet measured in inches, put together by hand: margins a little
// apart at each side and limits that are the sheet as it lies.
describe('a turned sheet as AutoCAD writes it', () => {
  const pairs = (...values: (string | number)[]) => values.map(String)
  const file = (limits: boolean) => [
    pairs(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'BLOCK_RECORD', 0, 'BLOCK_RECORD', 5, '1F', 2, '*Paper_Space', 0, 'ENDTAB', 0, 'ENDSEC'),
    pairs(0, 'SECTION', 2, 'ENTITIES'),
    pairs(0, 'LINE', 67, 1, 10, 0, 20, 0, 11, 1, 21, 0),
    pairs(0, 'VIEWPORT', 67, 1, 10, 5, 20, 4, 40, 9, 41, 7, 68, 0, 69, 0, 90, 32800),
    pairs(0, 'VIEWPORT', 67, 1, 10, 5.25, 20, 4, 40, 2, 41, 2, 45, 100, 68, 0, 69, 0, 90, 32864),
    pairs(0, 'ENDSEC', 0, 'SECTION', 2, 'OBJECTS', 0, 'LAYOUT'),
    pairs(100, 'AcDbPlotSettings', 40, 6.35, 41, 6.35, 42, 6.350006, 43, 6.350006, 44, 215.9, 45, 279.4, 72, 0, 73, 1),
    pairs(100, 'AcDbLayout', 1, 'Turned'),
    limits ? pairs(10, -0.25000024, 20, -0.25, 11, 10.74999976, 21, 8.25) : [],
    pairs(71, 1, 330, '1F', 0, 'ENDSEC', 0, 'EOF'),
  ].flat().join('\n')

  it('stands by its limits, and by the turned margins without them', () => {
    for (const limits of [true, false]) {
      const [layout] = fromDxf(file(limits), { layouts: true }).document.layouts!
      const [view] = layout.viewports
      expect(layout.viewports).toHaveLength(1)
      expect([layout.paper, layout.landscape]).toEqual([{ width: 279.4, height: 215.9 }, true])
      // 5.25 inches from 0,0, which stands a quarter inch in: the middle of the sheet.
      expect([view.x + view.width / 2, view.y + view.height / 2].map((value) => Number(value.toFixed(2)))).toEqual([139.7, 107.95])
    }
  })

  it('counts an inch sheet only where it is kept', () => {
    const empty = file(true).replace(/0\nLINE[\s\S]*?(?=\n0\nENDSEC)/, '0\nVIEWPORT\n67\n1\n69\n1')
    expect(fromDxf(empty, { layouts: true }).approximated).toEqual({})
  })
})
