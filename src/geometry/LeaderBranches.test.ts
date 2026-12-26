import { describe, expect, it } from 'vitest'
import { toDxf } from '../dxf/DxfExport'
import { fromDxf } from '../dxf/DxfImport'
import { createLeaderElement } from '../elements/LeaderElement'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import type { LeaderElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { removeLeaderLine } from '../edit/Grips'
import { getLeaderGeometry, getLeaderExtent } from './Leader'

const plain = createLeaderElement({ id: toElementId('l'), points: [{ x: 0, y: 0 }, { x: 40, y: -40 }], text: '12', style: { fontSize: 10 } })
const branched: LeaderElement = { ...plain, branches: [[{ x: 80, y: 40 }], [{ x: 0, y: 40 }, { x: 20, y: 20 }]] }
const balloon: LeaderElement = { ...branched, frame: 'circle' }
const documentOf = (element: LeaderElement) => ({ ...createEmptyEditorDocument(), elements: [element] })

/** Every point of every line, on the canvas. */
const lines = (element: LeaderElement) =>
  [element.points, ...(element.branches ?? [])].map((line) => line.map((point) => [Math.round((point.x + element.x) * 1e4) / 1e4, Math.round((point.y + element.y) * 1e4) / 1e4]))

describe('a leader with further lines', () => {
  it('draws each to where the first ends, with its own arrowhead', () => {
    const geometry = getLeaderGeometry(branched)
    expect(geometry.branches.map((branch) => branch.path[branch.path.length - 1])).toEqual([branched.points[1], branched.points[1]])
    expect(geometry.branches.every((branch) => branch.arrow !== null)).toBe(true)
    expect(getLeaderGeometry({ ...branched, arrow: 'none' }).branches.every((branch) => branch.arrow === null)).toBe(true)
  })

  it('puts a balloon’s note in a circle that touches the end of the line', () => {
    const { balloon: circle, path, anchor, textAt } = getLeaderGeometry(balloon)
    const end = balloon.points[1]
    expect(path).toEqual(balloon.points)
    expect(anchor).toBe('middle')
    expect(Math.hypot(circle!.center.x - end.x, circle!.center.y - end.y)).toBeCloseTo(circle!.radius, 9)
    expect(textAt.x).toBeCloseTo(circle!.center.x, 9)
    // The capitals of a single line are centred.
    expect(textAt.y - circle!.center.y).toBeCloseTo(3.6, 9)
    const box = getLeaderExtent(balloon)
    expect(box.x + box.width).toBeGreaterThanOrEqual(circle!.center.x + circle!.radius)
    expect(toSvgDocument(documentOf(balloon))).toContain('<circle ')
  })

  it('has no balloon without words', () => {
    const { text: _, ...wordless } = balloon
    expect(getLeaderGeometry(wordless).balloon).toBeNull()
  })

  it('keeps its arrow, balloon and lines through saving', () => {
    const read = deserializeEditorDocument(serializeEditorDocument(documentOf({ ...balloon, arrow: 'none' })))
    expect(read.elements[0]).toMatchObject({ arrow: 'none', frame: 'circle', branches: balloon.branches })
  })
})

describe('a leader with further lines in DXF', () => {
  it('is written as leaders that are read back as one', () => {
    for (const element of [branched, balloon]) {
      const { dxf, notes } = toDxf(documentOf(element))
      expect(notes).toEqual([])
      const read = fromDxf(dxf)
      expect(read.skipped).toEqual({})
      expect(read.document.elements).toHaveLength(1)
      const back = read.document.elements[0] as LeaderElement
      expect(back.text).toBe('12')
      expect(back.frame).toBe(element.frame)
      expect(lines(back)).toEqual(lines(element))
    }
  })

  it('keeps its lines when the note is turned', () => {
    const turned = { ...balloon, rotation: 30 }
    const back = fromDxf(toDxf(documentOf(turned)).dxf).document.elements[0] as LeaderElement
    const { branches } = getLeaderGeometry(back)
    const radians = (back.rotation * Math.PI) / 180
    const centre = { x: back.x + back.width / 2, y: back.y + back.height / 2 }
    const onCanvas = (element: LeaderElement, point: { x: number; y: number }, middle: { x: number; y: number }, turn: number) => {
      const x = element.x + point.x - middle.x
      const y = element.y + point.y - middle.y
      return { x: middle.x + x * Math.cos(turn) - y * Math.sin(turn), y: middle.y + x * Math.sin(turn) + y * Math.cos(turn) }
    }
    const was = { x: turned.x + turned.width / 2, y: turned.y + turned.height / 2 }
    branches.forEach((branch, index) => {
      const read = onCanvas(back, branch.path[0], centre, radians)
      const given = onCanvas(turned, turned.branches![index][0], was, (30 * Math.PI) / 180)
      expect(read.x).toBeCloseTo(given.x, 3)
      expect(read.y).toBeCloseTo(given.y, 3)
    })
  })

  it('leaves the further lines on their own when the first one is gone', () => {
    const { dxf } = toDxf(documentOf(branched))
    // The first LEADER, up to the next entity.
    const first = / *0\r?\nLEADER\r?\n[\s\S]*?(?= *0\r?\nLEADER)/.exec(dxf)![0]
    const read = fromDxf(dxf.replace(first, ''))
    expect(read.document.elements.filter((element) => element.type === 'leader')).toHaveLength(2)
  })

  it('is written by R12 as its lines and circle', () => {
    const { dxf } = toDxf(documentOf(balloon), { version: 'R12' })
    expect(dxf.match(/\r?\nSOLID\r?\n/g)!.length).toBeGreaterThanOrEqual(3)
    expect(dxf).toMatch(/\r?\nCIRCLE\r?\n/)
  })
})

describe('a balloon’s further lines', () => {
  it('make for its middle and stop at the circle, wherever they come from', () => {
    const element: LeaderElement = { ...balloon, branches: [[{ x: 120, y: -80 }], [{ x: 40, y: -120 }], [{ x: 0, y: 40 }]] }
    const { balloon: circle, branches } = getLeaderGeometry(element)
    for (const [index, { path }] of branches.entries()) {
      const end = path[path.length - 1]
      expect(Math.hypot(end.x - circle!.center.x, end.y - circle!.center.y)).toBeCloseTo(circle!.radius, 6)
      const tip = element.branches![index][0]
      // Straight from the tip towards the middle: nothing of the line is inside.
      const cross = (end.x - tip.x) * (circle!.center.y - tip.y) - (end.y - tip.y) * (circle!.center.x - tip.x)
      expect(cross).toBeCloseTo(0, 4)
      expect(Math.hypot(tip.x - circle!.center.x, tip.y - circle!.center.y)).toBeGreaterThan(circle!.radius)
    }
    const back = fromDxf(toDxf(documentOf(element)).dxf).document.elements[0] as LeaderElement
    expect(lines(back)).toEqual(lines(element))
  })

  it('keep their way to the end of the line from a tip inside the circle', () => {
    const { balloon: circle } = getLeaderGeometry(balloon)
    const inside: LeaderElement = { ...balloon, branches: [[{ x: circle!.center.x, y: circle!.center.y }]] }
    expect(getLeaderGeometry(inside).branches[0].path).toEqual([circle!.center, inside.points[1]])
  })
})

describe('taking a leader’s first line away', () => {
  const onCanvas = (element: LeaderElement) => {
    const { textAt, anchor, balloon: circle } = getLeaderGeometry(element)
    const centre = { x: element.x + element.width / 2, y: element.y + element.height / 2 }
    const radians = (element.rotation * Math.PI) / 180
    const place = (point: { x: number; y: number }) => {
      const x = element.x + point.x - centre.x
      const y = element.y + point.y - centre.y
      return [centre.x + x * Math.cos(radians) - y * Math.sin(radians), centre.y + x * Math.sin(radians) + y * Math.cos(radians)].map((value) => Math.round(value * 1e6) / 1e6)
    }
    return { textAt: place(textAt), anchor, center: circle && place(circle.center) }
  }
  // The other line comes from the far side, which would turn the note round.
  const far = { ...plain, branches: [[{ x: 80, y: 20 }]] }

  it.each([
    ['words', far],
    ['a balloon', { ...far, frame: 'circle' as const }],
    ['turned words', { ...far, rotation: 30 }],
    ['a turned balloon', { ...far, frame: 'circle' as const, rotation: 200 }],
    ['a line from the same side', { ...plain, branches: [[{ x: -20, y: 0 }]] }],
  ])('leaves %s where it was', (_, element) => {
    const next = removeLeaderLine(element, 0)
    expect(next.branches).toBeUndefined()
    expect(onCanvas(next)).toEqual(onCanvas(element))
  })

  it('takes a balloon’s line as it is drawn, without turning back on itself', () => {
    // The first line comes from below on the left, the other from below on the right.
    const element: LeaderElement = { ...balloon, branches: [[{ x: 90, y: 0 }]] }
    const drawnPath = getLeaderGeometry(element).branches[0].path
    const next = removeLeaderLine(element, 0)
    expect(next.points).toHaveLength(2)
    next.points.forEach((point, index) => {
      expect(point.x + next.x).toBeCloseTo(drawnPath[index].x + element.x, 9)
      expect(point.y + next.y).toBeCloseTo(drawnPath[index].y + element.y, 9)
    })
    expect(onCanvas(next)).toEqual(onCanvas(element))
  })

  it('adds a last piece to a line whose tip is inside the balloon', () => {
    const { balloon: circle } = getLeaderGeometry(balloon)
    const element: LeaderElement = { ...balloon, branches: [[{ x: circle!.center.x, y: circle!.center.y + 1 }]] }
    const next = removeLeaderLine(element, 0)
    expect(next.points).toHaveLength(3)
    expect(onCanvas(next)).toEqual(onCanvas(element))
  })

  it('takes a line that already gets there the same way', () => {
    const element = { ...plain, branches: [[{ x: 80, y: 20 }], [{ x: -20, y: 0 }]] }
    const next = removeLeaderLine(element, 0)
    expect(next.points).toHaveLength(2)
    expect(next.branches).toHaveLength(1)
  })
})
