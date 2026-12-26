import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { applyStep, stepLostItsLayout } from './DocumentSteps'
import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'
import type { EditorElement } from './EditorElement'
import { createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import type { Layout } from './Layout'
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

describe('a step with dimension styles and layouts', () => {
  const style = (id: string) => ({ id, name: id, textHeight: 2.5 })
  const layout = (id: string, elements: EditorElement[] = []): Layout => ({ id, name: id, paper: 'A4', landscape: true, viewports: [], elements })
  const before = doc({ elements: [line('a', 1), line('b', 2)], dimensionStyles: [style('s1')] })
  const after = doc({ ...before, dimensionStyles: [style('s1'), style('s2')], layouts: [layout('l1')] })

  it('takes them back after another’s change, and brings them again', () => {
    const now = theirs({ ...after, elements: [line('a', 1)] })
    const undone = applyStep(now, after, before)
    expect(undone.dimensionStyles).toEqual([style('s1')])
    expect('layouts' in undone).toBe(false)
    expect(ys(undone)).toEqual({ a: 1 })
    expect(applyStep(undone, before, after)).toMatchObject({ dimensionStyles: [style('s1'), style('s2')], layouts: [layout('l1')] })
  })

  it('tells no layouts from an empty list after taking a step back', () => {
    const none = doc({ elements: [line('a', 1)] })
    const emptied = doc({ elements: [line('a', 1)], layouts: [] })
    const moved = (document: EditorDocument) => theirs({ ...document, elements: [line('a', 9)] })
    expect('layouts' in applyStep(moved(emptied), emptied, none)).toBe(false)
    expect(applyStep(moved(none), none, emptied).layouts).toEqual([])
    const one = doc({ elements: [line('a', 1)], layouts: [layout('l1')] })
    // Removing the last layout leaves an empty list; taking that back restores it, and doing it again empties.
    const back = applyStep(moved(emptied), emptied, one)
    expect(back.layouts).toEqual([layout('l1')])
    expect(applyStep(back, one, emptied).layouts).toEqual([])
  })

  it('keeps what is still used: a style of a dimension, a layer and block used on a layout alone', () => {
    const pump = createSymbolBlock('pump')
    const mine = doc({
      layers: [createLayer({ id: 'w', name: 'W' })],
      blocks: [pump],
      dimensionStyles: [style('s1')],
    })
    const none = doc({ layers: [], blocks: [], dimensionStyles: [] })
    const placed = createInsertElement(pump, { id: toElementId('p'), at: { x: 0, y: 0 } })
    const dimension = { ...createDimensionElement({ id: toElementId('d'), from: { x: 0, y: 0 }, to: { x: 9, y: 0 }, offset: 1 }), styleId: 's1' }
    // Another put them to use on a layout of their own.
    const now = theirs({ ...mine, layouts: [layout('theirs', [line('x', 0, 'w'), placed, dimension])] })
    const undone = applyStep(now, mine, none)
    expect([undone.layers!.length, undone.blocks!.length, undone.dimensionStyles!.length]).toEqual([1, 1, 1])
    expect(undone.layouts).toHaveLength(1)
  })

  it('leaves a layout another has changed since', () => {
    const now = theirs({ ...after, layouts: [{ ...layout('l1'), name: 'renamed' }] })
    expect(applyStep(now, after, before).layouts![0].name).toBe('renamed')
  })
})

describe('a step on a layout others work on too', () => {
  const view = { id: 'v', x: 10, y: 10, width: 100, height: 100, center: { x: 0, y: 0 }, scale: 1 }
  const sheet: Layout = { id: 'l', name: 'A', paper: 'A4', landscape: true, viewports: [view], elements: [line('t', 1)] }
  const before = doc({ layouts: [sheet] })
  // Mine: a line drawn on the paper.
  const after = doc({ layouts: [{ ...sheet, elements: [...sheet.elements, line('mine', 2)] }] })
  const ids = (document: EditorDocument) => document.layouts![0].elements.map((element) => element.id)

  it('takes back what I drew and leaves what another drew on the same layout', () => {
    const now = theirs({ ...after, layouts: [{ ...after.layouts![0], elements: [...after.layouts![0].elements, line('other', 3)] }] })
    const undone = applyStep(now, after, before)
    expect(ids(undone)).toEqual(['t', 'other'])
    expect(ids(applyStep(undone, before, after))).toEqual(['t', 'other', 'mine'])
  })

  it('takes it back where another has renamed the layout or set a viewport’s scale', () => {
    const now = theirs({ ...after, layouts: [{ ...after.layouts![0], name: 'B', viewports: [{ ...view, scale: 50 }] }] })
    const undone = applyStep(now, after, before)
    expect(ids(undone)).toEqual(['t'])
    expect([undone.layouts![0].name, undone.layouts![0].viewports[0].scale]).toEqual(['B', 50])
  })

  it('takes back a viewport and a field one by one', () => {
    const second = { ...view, id: 'w', x: 150 }
    const mine = doc({ layouts: [{ ...sheet, name: 'Mine', viewports: [{ ...view, scale: 5 }, second] }] })
    const now = theirs({ ...mine, layouts: [{ ...mine.layouts![0], landscape: false, viewports: [{ ...view, scale: 5 }, second, { ...view, id: 'x' }] }] })
    const undone = applyStep(now, mine, before).layouts![0]
    expect([undone.name, undone.landscape, undone.viewports.map((entry) => [entry.id, entry.scale])]).toEqual(['A', false, [['v', 1], ['x', 1]]])
  })

  it('knows a step whose layout another has taken out, and does nothing for it', () => {
    const now = theirs({ ...after, layouts: [] })
    expect(applyStep(now, after, before)).toBe(now)
    expect(stepLostItsLayout(now, after, before)).toBe(true)
    expect(stepLostItsLayout(theirs(after), after, before)).toBe(false)
    // A step that did nothing to the layout is not one of those.
    expect(stepLostItsLayout(now, doc({ layouts: [sheet], units: 'mm' }), before)).toBe(false)
  })
})

describe('a layer used inside a block', () => {
  it('is kept while the block stays, and goes with the block when both are taken back', () => {
    const block = { id: 'k', name: 'K', base: { x: 0, y: 0 }, elements: [line('i', 0, 'w')] }
    const none = doc({ layers: [], blocks: [] })
    const layered = doc({ layers: [createLayer({ id: 'w', name: 'W' })], blocks: [] })
    // Another made a block that draws on it.
    expect(applyStep(theirs({ ...layered, blocks: [block] }), layered, none).layers).toHaveLength(1)
    const both = doc({ layers: layered.layers, blocks: [block] })
    const undone = applyStep(theirs({ ...both, units: 'mm' }), both, none)
    expect([undone.layers, undone.blocks]).toEqual([[], []])
  })
})
