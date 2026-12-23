import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { applyStep } from './DocumentSteps'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { createSymbolBlock } from './Symbols'
import { createInsertElement } from './Block'

const line = (id: string, y: number, layerId?: string) =>
  createLineElement({ id: toElementId(id), start: { x: 0, y }, end: { x: 10, y }, layerId })
const doc = (changes: Partial<EditorDocument> = {}): EditorDocument => ({ ...createEmptyEditorDocument(), ...changes })
const ys = (document: EditorDocument) => Object.fromEntries(document.elements.map((element) => [element.id, element.y]))
/** As another person's change arrives: read anew, so nothing is the same object. */
const theirs = (document: EditorDocument) => JSON.parse(JSON.stringify(document)) as EditorDocument

describe('a step on a document others have changed', () => {
  const before = doc({ elements: [line('a', 1), line('b', 2)] })
  const after = doc({ elements: [line('a', 100), line('b', 2), line('c', 3)], nextElementSeq: 4 })

  it('takes my change back and leaves theirs', () => {
    const now = theirs({ ...after, elements: [...after.elements.slice(0, 1), line('b', 222), after.elements[2], line('d', 4)], units: 'mm', nextElementSeq: 9 })
    const undone = applyStep(now, after, before)
    expect(ys(undone)).toEqual({ a: 1, b: 222, d: 4 })
    expect(undone).toMatchObject({ units: 'mm', nextElementSeq: 9 })
    expect(ys(applyStep(undone, before, after))).toEqual({ a: 100, b: 222, c: 3, d: 4 })
  })

  it('does not touch what they changed after me', () => {
    const now = theirs({ ...after, elements: [line('a', 500), line('b', 2), line('c', 33)] })
    expect(applyStep(now, after, before)).toBe(now)
    // What they removed does not come back changed, and what I removed does not come back over theirs of the same id.
    const removed = theirs({ ...after, elements: after.elements.slice(1) })
    expect(ys(applyStep(removed, after, before))).toEqual({ b: 2 })
    const reused = theirs({ ...before, elements: [line('a', 1), line('b', 9)] })
    expect(applyStep(reused, doc({ elements: [line('a', 1)] }), before)).toBe(reused)
  })

  it('keeps a layer or block that their work uses', () => {
    const layer = createLayer({ id: 'w', name: 'W' })
    const block = createSymbolBlock('pump')
    const mine = doc({ layers: [layer], blocks: [block] })
    const used = theirs({ ...mine, elements: [line('t', 0, 'w'), createInsertElement(block, { id: toElementId('i'), at: { x: 0, y: 0 } })] })
    expect(applyStep(used, mine, doc())).toBe(used)
    expect(applyStep(theirs(mine), mine, doc())).toMatchObject({ layers: [], blocks: [] })
  })

  it('brings back what is needed together, and nothing that cannot stand', () => {
    const block = createSymbolBlock('pump')
    const placed = createInsertElement(block, { id: toElementId('i'), at: { x: 0, y: 0 } })
    const full = doc({ blocks: [block], elements: [placed], drawingScale: 100 })
    const emptied = doc({ blocks: [], elements: [] })
    const back = applyStep(theirs({ ...emptied, elements: [line('d', 4)] }), emptied, full)
    expect([back.blocks!.length, back.elements.length, back.drawingScale]).toEqual([1, 2, 100])
    // Their removal of the block: my removed insert of it stays gone.
    const without = doc({ blocks: [block] })
    const gone = theirs(doc({ blocks: [] }))
    expect(applyStep(gone, without, doc({ blocks: [block], elements: [placed] })).elements).toEqual([])
  })
})
