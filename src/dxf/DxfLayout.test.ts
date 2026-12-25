import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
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
