import { describe, expect, it } from 'vitest'
import { toDxf } from '../dxf/DxfExport'
import { mirrorElements } from '../edit/Transforms'
import { createArcElement } from '../elements/PolylineElement'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { getElementPath } from '../edit/Path'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { createBlock, createInsertElement, explodeInsert, findBlockCycle, getDrawnElements, getInsertionPoint, MAX_BLOCK_DEPTH, pickElement, type BlockDefinition } from './Block'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { EditorElement, InsertElement } from './EditorElement'
import { toElementId } from './ElementId'

const id = toElementId
const at = (x: number, y: number) => ({ x, y })
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0
const outline = (elements: readonly EditorElement[]) =>
  elements
    .filter((element) => element.type !== 'text')
    .map((element) => getElementPath(element)!.points.map((p) => `${round(p.x)},${round(p.y)}${p.bulge ? `~${round(p.bulge)}` : ''}`).join(' '))

/** A door: a leaf up from the hinge at the left, swinging to the right, with a label beside it. */
const door = createBlock({
  id: 'door', name: 'Door', base: at(0, 0),
  elements: [
    createLineElement({ id: id('leaf'), start: at(0, 0), end: at(0, -90) }),
    createArcElement({ id: id('swing'), start: at(0, -90), through: at(63.64, -63.64), end: at(90, 0) }),
    createTextElement({ id: id('name'), x: 10, y: -30, width: 20, height: 14, text: 'D1' }),
  ],
})
const hinge = at(500, 300)
const plain = createInsertElement(door, { id: id('i'), at: hinge })
const flipped = createInsertElement(door, { id: id('i'), at: hinge, mirrored: true })
const documentWith = (...elements: InsertElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), blocks: [door], elements })
const drawn = (insert: InsertElement) => getDrawnElements(documentWith(insert))

describe('a mirrored insert', () => {
  it('flips the block left to right about its base', () => {
    const [leaf, swing] = drawn(flipped)
    expect(getElementPath(leaf)!.points.map((p) => [round(p.x), round(p.y)])).toEqual([[500, 300], [500, 210]])
    const ends = getElementPath(swing)!.points.map((p) => round(p.x))
    expect(Math.min(...ends)).toBe(410)
    const point = getInsertionPoint(flipped, door)
    expect([round(point.x), round(point.y)]).toEqual([500, 300])
  })

  it('keeps text readable, on the other side', () => {
    const [before, after] = [drawn(plain)[2], drawn(flipped)[2]]
    expect(after.rotation).toBe(0)
    expect(after.x + after.width / 2 - hinge.x).toBeCloseTo(-(before.x + before.width / 2 - hinge.x), 6)
  })

  it('flips before turning', () => {
    const turned = createInsertElement(door, { id: id('i'), at: hinge, mirrored: true, rotation: 90 })
    // Flipped the leaf still points up; a quarter turn clockwise lays it to the right.
    const [leaf] = drawn(turned)
    expect(getElementPath(leaf)!.points.map((p) => [round(p.x), round(p.y)])).toEqual([[500, 300], [590, 300]])
  })

  it('is what MIRROR makes, and mirroring twice comes back', () => {
    for (const axis of [[at(500, 0), at(500, 1)], [at(0, 0), at(1, 1)], [at(0, 7), at(9, 7)]] as const) {
      const [once] = mirrorElements([plain], ...axis) as InsertElement[]
      expect(once.mirrored).toBe(true)
      // The same as mirroring everything the plain insert draws.
      expect(outline(drawn(once)).sort()).toEqual(outline(mirrorElements(drawn(plain), ...axis)).sort())
      const [twice] = mirrorElements([once], ...axis) as InsertElement[]
      expect(twice).not.toHaveProperty('mirrored')
      expect(outline(drawn(twice))).toEqual(outline(drawn(plain)))
    }
  })

  it('works through a block inside a block', () => {
    const inner = createInsertElement(door, { id: id('a'), at: at(0, 0), mirrored: true, rotation: 30 })
    const room = createBlock({ id: 'room', name: 'Room', base: at(0, 0), elements: [inner] }, [door])
    const outer = createInsertElement(room, { id: id('o'), at: hinge, mirrored: true, rotation: 45 }, [door, room])
    const document = { ...documentWith(), blocks: [door, room], elements: [outer] }
    // Opening one level gives a door that is not mirrored, two flips undoing each other.
    const apart = explodeInsert(document, id('o'))!
    expect(apart.document.elements[0]).not.toHaveProperty('mirrored')
    expect(outline(getDrawnElements(apart.document))).toEqual(outline(getDrawnElements(document)))
  })

  it('is picked, snapped, exported and saved as it is drawn', () => {
    const document = documentWith(flipped)
    expect(pickElement(document, at(500, 250))?.id).toBe('i')
    expect(findObjectSnap(getDrawnElements(document), at(411, 300), { radius: 3, kinds: ['endpoint'] })?.point.x).toBeCloseTo(410, 6)
    expect(toSvgDocument(document)).not.toBe(toSvgDocument(documentWith(plain)))
    expect(toDxf(document).dxf).not.toBe(toDxf(documentWith(plain)).dxf)
    const written = serializeEditorDocument(document)
    expect(deserializeEditorDocument(written).elements[0]).toEqual(flipped)
    expect(serializeEditorDocument(documentWith({ ...plain, mirrored: false }))).not.toContain('mirrored')
    expect(deserializeEditorDocument(written.replace('"mirrored":true', '"mirrored":false')).elements[0]).not.toHaveProperty('mirrored')
    expect(() => deserializeEditorDocument(written.replace('"mirrored":true', '"mirrored":"yes"'))).toThrow('mirrored')
  })

  it('flips hatching with the symbol', () => {
    const hatched = createRectangleElement({ id: id('h'), x: 0, y: 0, width: 10, height: 10, style: { hatch: { pattern: 'lines', angle: 30, spacing: 2 } } })
    const block = createBlock({ id: 'h', name: 'H', base: at(0, 0), elements: [hatched] })
    const insert = createInsertElement(block, { id: id('i'), at: at(0, 0), mirrored: true })
    const [shown] = getDrawnElements({ ...createEmptyEditorDocument(), blocks: [block], elements: [insert] })
    // Drawn angle: the element's turn plus the pattern's.
    const style = (shown as typeof hatched).style
    expect((((shown.rotation + style.hatch!.angle) % 180) + 180) % 180).toBe(150)
  })
})

describe('block nesting depth', () => {
  /** A chain: block 0 holds nothing, each later one holds the one before. */
  const chain = (length: number): BlockDefinition[] =>
    Array.from({ length }, (_, index) => ({
      id: `b${index}`, name: `b${index}`, base: at(0, 0),
      elements: index === 0 ? [] : [{ ...plain, blockId: `b${index - 1}` }],
    }))

  it.each([[MAX_BLOCK_DEPTH, false], [MAX_BLOCK_DEPTH + 1, true], [4000, true]])(
    'a chain of %i is refused: %s, whichever order it is listed in',
    (length, refused) => {
      for (const blocks of [chain(length), chain(length).reverse()]) {
        expect(findBlockCycle(blocks) !== null).toBe(refused)
      }
    },
  )
})
