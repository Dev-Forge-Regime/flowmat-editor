import { describe, expect, it } from 'vitest'
import { createLeaderElement } from '../elements/LeaderElement'
import { getLeaderGeometry } from '../geometry/Leader'
import { toCanvasPoint } from '../geometry/Placement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { LeaderElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { toDxf } from './DxfExport'
import { fromDxf } from './DxfImport'

const make = (id: string, order: number, input: Partial<Parameters<typeof createLeaderElement>[0]>) =>
  createLeaderElement({ id: toElementId(id), order, points: [{ x: 0, y: 100 }, { x: 50, y: 50 }], style: { fontSize: 10 }, ...input })

const source: EditorDocument = {
  ...createEmptyEditorDocument(),
  units: 'mm',
  elements: [
    make('a', 1, { text: '용접 {A}\n전둘레', style: { fontSize: 10, color: '#ff0000' } }),
    make('b', 2, { points: [{ x: 300, y: 100 }, { x: 260, y: 60 }, { x: 250, y: 60 }], text: 'left' }),
    make('c', 3, { points: [{ x: 500, y: 0 }, { x: 540, y: 40 }], arrow: 'none' }),
    { ...make('d', 4, { points: [{ x: 600, y: 100 }, { x: 650, y: 100 }], text: 'turned' }), rotation: 30 },
  ],
}

const read = (dxf: string) => fromDxf(dxf)
const canvas = (element: LeaderElement) =>
  element.points.map(toCanvasPoint(element)).map(({ x, y }) => [Math.round(x * 100) / 100 + 0, Math.round(y * 100) / 100 + 0])

describe('leaders in DXF', () => {
  it('go out as LEADER and MTEXT and come back where they were', () => {
    const { dxf, notes, skipped } = toDxf(source)
    expect(notes).toEqual([])
    expect(skipped).toEqual({})
    expect(dxf.match(/\r\nLEADER\r\n/g)).toHaveLength(4)
    expect(dxf.match(/\r\nMTEXT\r\n/g)).toHaveLength(3)

    const back = read(dxf)
    expect(back.skipped).toEqual({})
    const leaders = back.document.elements as LeaderElement[]
    expect(leaders.map((element) => element.type)).toEqual(['leader', 'leader', 'leader', 'leader'])
    const before = source.elements as LeaderElement[]
    leaders.forEach((element, index) => {
      expect(canvas(element)).toEqual(canvas(before[index]))
      expect(element.text).toBe(before[index].text)
      expect(element.arrow).toBe(before[index].arrow)
      expect(element.rotation).toBeCloseTo(before[index].rotation, 6)
      expect(element.style.fontSize).toBeCloseTo(10, 6)
    })
    expect(leaders[0].style.color).toBe('#ff0000')
    expect(getLeaderGeometry(leaders[1]).anchor).toBe('end')
  })

  it('go out of R12 as lines, a solid and texts', () => {
    const { dxf } = toDxf({ ...source, elements: source.elements.slice(0, 1) }, { version: 'R12' })
    expect(dxf.match(/\r\nLINE\r\n/g)).toHaveLength(2)
    expect(dxf.match(/\r\nSOLID\r\n/g)).toHaveLength(1)
    expect(dxf.match(/\r\nTEXT\r\n/g)).toHaveLength(2)
    expect(dxf).not.toContain('\r\nLEADER\r\n')
  })

  it('reads a MULTILEADER as far as its lines, words and height, and says so', () => {
    const groups = [
      0, 'SECTION', 2, 'ENTITIES', 0, 'MULTILEADER',
      300, 'CONTEXT_DATA{', 40, 1, 10, 60, 20, 50, 41, 7.2, 304, 'Note\\Pbelow',
      302, 'LEADER{', 10, 50, 20, 40, 40, 8,
      304, 'LEADER_LINE{', 10, 0, 20, 0, 305, '}',
      304, 'LEADER_LINE{', 10, 0, 20, 80, 305, '}',
      303, '}', 301, '}',
      0, 'ENDSEC', 0, 'EOF',
    ]
    const { document, approximated } = read(groups.join('\n'))
    const [first, second] = document.elements as LeaderElement[]
    expect(canvas(first)).toEqual([[0, 0], [50, -40]])
    expect(first).toMatchObject({ text: 'Note\nbelow', style: { fontSize: 10 } })
    expect(canvas(second)).toEqual([[0, -80], [50, -40]])
    expect(second.text).toBeUndefined()
    expect(approximated).toEqual({ 'MULTILEADER (partial)': 1 })
  })

  it('reads a MULTILEADER note that ends in a brace as words, not as the start of a part', () => {
    const groups = [
      0, 'SECTION', 2, 'ENTITIES', 0, 'MULTILEADER',
      300, 'CONTEXT_DATA{', 41, 7.2, 304, 'see note \\{',
      302, 'LEADER{', 10, 50, 20, 40,
      304, 'LEADER_LINE{', 10, 0, 20, 0, 305, '}',
      303, '}', 301, '}',
      0, 'ENDSEC', 0, 'EOF',
    ]
    const { document, skipped } = read(groups.join('\n'))
    expect(skipped).toEqual({})
    expect(document.elements).toHaveLength(1)
    expect((document.elements[0] as LeaderElement).text).toBe('see note {')
  })
})
