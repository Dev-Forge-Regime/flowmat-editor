import { describe, expect, it } from 'vitest'
import { filletLines } from '../edit/Fillet'
import { addVertex, dragGrip, removeVertex, type VertexElement } from '../edit/Grips'
import { joinElements } from '../edit/Join'
import { stretchElements } from '../edit/Stretch'
import { mirrorElements, rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { toCanvasPoint } from '../geometry/Placement'
import { translateElement } from '../geometry/Transform'
import { chainDimension } from '../tools/DimensionChain'
import { dimensionAt, startDimension } from '../tools/DimensionTool'
import { modifyAt, startModify, type ModifyCommand } from '../tools/ModifyTool'
import { makeBlock } from './Block'
import { copyElements, pasteClipboard, readClipboard, writeClipboard } from './Clipboard'
import { anchorAt, updateAnchoredDimensions } from './DimensionAnchors'
import { createEmptyEditorDocument, deleteElements, requiredSchemaVersion, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { DimensionElement, EditorElement } from './EditorElement'
import { toElementId, type ElementId } from './ElementId'
import { renameElement } from './ElementRefs'
import { assignHostIds } from './HostIds'

const id = toElementId
const rect = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 100, height: 60, order: 1 })
const width = createDimensionElement({
  id: id('d'),
  kind: 'linear',
  from: { x: 0, y: 60 },
  to: { x: 100, y: 60 },
  offset: -20,
  order: 2,
  anchors: { from: { elementId: id('r'), grip: 'corner-3' }, to: { elementId: id('r'), grip: 'corner-2' } },
})
const holding = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements, nextElementSeq: 10 })
const start = holding(rect, width)

/** The document after an edit, with what hangs on it measured again. */
const edit = (before: EditorDocument, elements: (all: readonly EditorElement[]) => readonly EditorElement[]) =>
  updateAnchoredDimensions(before, { ...before, elements: elements(before.elements) })
const change = (before: EditorDocument, target: string, make: (element: EditorElement) => EditorElement) =>
  edit(before, (all) => all.map((element) => (element.id === target ? make(element) : element)))
const dimension = (document: EditorDocument, name = 'd') => document.elements.find((element) => element.id === name) as DimensionElement
const measured = (document: EditorDocument, name = 'd') => {
  const element = dimension(document, name)
  const place = toCanvasPoint(element)
  return [element.from, element.to].map(place).map(({ x, y }) => [Math.round(x * 1e6) / 1e6 + 0, Math.round(y * 1e6) / 1e6 + 0])
}
const points = (command: ModifyCommand, document: EditorDocument, selection: ElementId[], ...at: [number, number][]) => {
  let state = startModify(command, selection)
  let result = document
  for (const [x, y] of at) ({ state, document: result } = modifyAt(state, result, { x, y }, { tolerance: 3 }))
  return result
}

describe('a dimension that hangs on a shape', () => {
  it('is measured again when the shape is moved or resized, its line as far off as before', () => {
    const moved = change(start, 'r', (element) => translateElement(element, { x: 10, y: 5 }))
    expect(measured(moved)).toEqual([[10, 65], [110, 65]])
    expect(dimension(moved).offset).toBe(-20)
    const wider = change(start, 'r', (element) => dragGrip(element, 'side-1', { x: 160, y: 30 }))
    expect(measured(wider)).toEqual([[0, 60], [160, 60]])
    expect(dimension(wider).anchors).toEqual(width.anchors)
  })

  it('leaves a document alone that nothing it hangs on changed in', () => {
    // Saved by a program that moved the shape and did not know of anchors: opening it changes nothing.
    const stale = holding(translateElement(rect, { x: 500, y: 0 }), width)
    expect(deserializeEditorDocument(serializeEditorDocument(stale)).elements).toEqual(stale.elements)
    const other = createLineElement({ id: id('l'), start: { x: 0, y: 200 }, end: { x: 9, y: 200 }, order: 3 })
    const after = edit(stale, (all) => [...all, other])
    expect(after.elements[1]).toBe(width)
    const recoloured = change(start, 'r', (element) => ({ ...element, opacity: 0.5 }))
    expect(recoloured.elements[1]).toBe(width)
  })

  it('goes with a shape that is moved, turned, mirrored or scaled together with it', () => {
    for (const make of [
      (all: EditorElement[]) => all.map((element) => translateElement(element, { x: 7, y: 7 })),
      (all: EditorElement[]) => rotateElementsAbout(all, { x: 0, y: 0 }, 90),
      (all: EditorElement[]) => mirrorElements(all, { x: 200, y: 0 }, { x: 200, y: 1 }),
      (all: EditorElement[]) => scaleElementsAbout(all, { x: 0, y: 0 }, 2),
    ]) {
      const [, expected] = make([rect, width])
      const after = edit(start, (all) => make([...all]))
      expect(measured(after)).toEqual(measured(holding(expected)))
      expect(Object.keys(dimension(after).anchors!)).toEqual(['from', 'to'])
    }
  })

  it('is let go when it is moved away by itself, and keeps hold when only its line is moved', () => {
    const away = change(start, 'd', (element) => translateElement(element, { x: 0, y: 50 }))
    expect(dimension(away).anchors).toBeUndefined()
    const further = change(start, 'd', (element) => dragGrip(element, 'offset-0', { x: 50, y: 120 }))
    expect(dimension(further).anchors).toEqual(width.anchors)
  })

  it('stays where it is when the shape is deleted', () => {
    const gone = updateAnchoredDimensions(start, deleteElements(start, [id('r')]))
    expect(measured(gone)).toEqual([[0, 60], [100, 60]])
    expect(dimension(gone)).not.toHaveProperty('anchors')
    expect(deleteElements(start, [id('r')]).elements[0]).not.toHaveProperty('anchors')
  })

  it('follows the copies when copied with its shape, and nothing when copied alone', () => {
    const both = points({ type: 'copy' }, start, [id('r'), id('d')], [0, 0], [0, 200])
    const [, , copiedRect, copied] = both.elements as [unknown, unknown, EditorElement, DimensionElement]
    expect(copied.anchors!.from).toEqual({ elementId: copiedRect.id, grip: 'corner-3' })
    expect(measured(both)).toEqual([[0, 60], [100, 60]])
    const alone = points({ type: 'copy' }, start, [id('d')], [0, 0], [0, 200])
    expect(alone.elements[2]).not.toHaveProperty('anchors')
    const array = points({ type: 'array-polar', count: 2 }, start, [id('r'), id('d')], [300, 0])
    expect((array.elements[3] as DimensionElement).anchors!.to!.elementId).toBe(array.elements[2].id)

    const paste = (ids: ElementId[]) =>
      pasteClipboard(start, readClipboard(writeClipboard(copyElements(start, ids)!))!, { x: 300, y: 0 })
    const together = paste([id('r'), id('d')])
    const pasted = updateAnchoredDimensions(start, together.document)
    expect((pasted.elements[3] as DimensionElement).anchors!.from!.elementId).toBe(together.ids[0])
    expect(paste([id('d')]).document.elements[2]).not.toHaveProperty('anchors')
  })

  it('keeps to its corners when vertices are added or taken out', () => {
    const shape = createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }], order: 1 })
    const along = createDimensionElement({
      id: id('d'), from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20,
      anchors: { from: { elementId: id('p'), grip: 'vertex-0' }, to: { elementId: id('p'), grip: 'vertex-2' } },
    })
    const fewer = change(holding(shape, along), 'p', (element) => removeVertex(element as VertexElement, 1))
    expect(dimension(fewer).anchors!.to).toEqual({ elementId: 'p', grip: 'vertex-1' })
    const more = change(fewer, 'p', (element) => addVertex(element as VertexElement, 0))
    expect(dimension(more).anchors!.to).toEqual({ elementId: 'p', grip: 'vertex-2' })
    const without = change(fewer, 'p', (element) => removeVertex(element as VertexElement, 1))
    expect(dimension(without).anchors).toEqual({ from: { elementId: 'p', grip: 'vertex-0' } })
    expect(measured(without)).toEqual([[0, 0], [100, 0]])
  })

  it('follows a corner of a rectangle stretched out of square', () => {
    const [polygon] = stretchElements([rect], { x: 90, y: 50, width: 20, height: 20 }, { x: 30, y: 0 })
    const after = change(start, 'r', () => polygon)
    expect(measured(after)).toEqual([[0, 60], [130, 60]])
    expect(dimension(after).anchors!.to).toEqual({ elementId: 'r', grip: 'vertex-2' })
  })

  const line = createLineElement({ id: id('l'), start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, order: 1 })
  const onLine = createDimensionElement({
    id: id('d'), from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20,
    anchors: { from: { elementId: id('l'), grip: 'vertex-0' }, to: { elementId: id('l'), grip: 'vertex-1' } },
  })
  const cutters = [40, 60].map((x, index) =>
    createLineElement({ id: id(`c${index}`), start: { x, y: -20 }, end: { x, y: 20 }, order: index + 2 }),
  )

  it('follows the end of a line that is trimmed or extended', () => {
    const trimmed = points({ type: 'trim' }, holding(line, cutters[0], onLine), [], [90, 0])
    expect(measured(trimmed)).toEqual([[0, 0], [40, 0]])
    const wall = createLineElement({ id: id('w'), start: { x: 150, y: -20 }, end: { x: 150, y: 20 }, order: 2 })
    const extended = points({ type: 'extend' }, holding(line, wall, onLine), [], [90, 0])
    expect(measured(extended)).toEqual([[0, 0], [150, 0]])
  })

  it('stays on the piece that keeps the point when a line is cut in two', () => {
    const cut = points({ type: 'trim' }, holding(line, ...cutters, onLine), [], [50, 0])
    expect(measured(cut)).toEqual([[0, 0], [100, 0]])
    const to = dimension(cut).anchors!.to!
    expect(to.elementId).not.toBe('l')
    expect(cut.elements.find((element) => element.id === to.elementId)).toMatchObject({ type: 'line' })
    expect(dimension(cut).anchors!.from).toEqual({ elementId: 'l', grip: 'vertex-0' })
  })

  it('follows a corner that is filleted away from it and a line joined into another', () => {
    const upright = createLineElement({ id: id('u'), start: { x: 100, y: 0 }, end: { x: 100, y: 80 }, order: 3 })
    const corner = filletLines({ line, pick: { x: 10, y: 0 } }, { line: upright, pick: { x: 100, y: 70 } }, 20, id('f'))!
    const filleted = edit(holding(line, upright, onLine), (all) =>
      all.flatMap((element) => [corner.first, corner.second].find((made) => made?.id === element.id) ?? element),
    )
    expect(measured(filleted)).toEqual([[0, 0], [80, 0]])

    const joined = joinElements([line, upright])!
    const whole = edit(holding(line, upright, onLine), (all) =>
      all.flatMap((element) => (element.id === joined.element.id ? [joined.element] : element.id === 'd' ? [element] : [])),
    )
    expect(measured(whole)).toEqual([[0, 0], [100, 0]])
    expect(dimension(whole).anchors!.to).toEqual({ elementId: joined.element.id, grip: 'vertex-1' })
  })

  it('keeps a radius on its circle, in the direction it had', () => {
    const circle = createEllipseElement({ id: id('o'), x: 0, y: 0, width: 100, height: 100, order: 1 })
    const picked = dimensionAt(startDimension('radius'), [circle], { x: 100, y: 50 }, { id: id('d') }).dimension!
    expect(picked.anchors).toEqual({ from: { elementId: 'o', grip: 'move-0' } })
    const made = updateAnchoredDimensions(holding(circle), holding(circle, picked))
    expect(dimension(made).anchors).toEqual(picked.anchors)
    const bigger = change(made, 'o', (element) => ({ ...element, x: 200, width: 200, height: 200 }))
    expect(measured(bigger)).toEqual([[300, 100], [400, 100]])
    const squashed = change(made, 'o', (element) => ({ ...element, height: 50 }))
    expect(dimension(squashed)).not.toHaveProperty('anchors')
  })

  it('is made by the dimension tool where a grip was snapped to, and gone on from', () => {
    const document = holding(rect)
    const clicked = [{ x: 0, y: 60 }, { x: 100, y: 60 }, { x: 50, y: 90 }]
    let state = startDimension('linear')
    let made: DimensionElement | null = null
    for (const point of clicked) {
      ;({ state, dimension: made } = dimensionAt(state, document.elements, point, { id: id('d'), anchor: anchorAt(document, id('r'), point) }))
    }
    expect(made!.anchors).toEqual(width.anchors)
    expect(anchorAt(document, id('r'), { x: 33, y: 60 })).toBeNull()
    const next = chainDimension(made!, { x: 130, y: 60 }, 'continue', { id: id('e'), anchor: { elementId: id('x'), grip: 'vertex-0' } })!
    expect(next.anchors).toEqual({ from: width.anchors!.to, to: { elementId: 'x', grip: 'vertex-0' } })
  })

  it('does not go into a block', () => {
    const made = makeBlock(start, [id('r'), id('d')], 'B', { x: 0, y: 0 })!.document
    expect(made.blocks![0].elements[1]).not.toHaveProperty('anchors')
    // The dimension left outside does not follow what is now inside.
    const outside = updateAnchoredDimensions(start, makeBlock(start, [id('r')], 'B', { x: 500, y: 500 })!.document)
    expect(dimension(outside)).not.toHaveProperty('anchors')
    expect(measured(outside)).toEqual([[0, 60], [100, 60]])
  })

  it('is saved in version 2 with fields it does not know', () => {
    const extra = { ...width, anchors: { ...width.anchors, from: { ...width.anchors!.from!, note: 'host' } }, later: true }
    const saved = serializeEditorDocument(holding(rect, extra as DimensionElement))
    expect(JSON.parse(saved).schemaVersion).toBe(2)
    expect(requiredSchemaVersion(start)).toBe(2)
    expect(deserializeEditorDocument(saved).elements[1]).toEqual(extra)
    const broken = JSON.stringify({ ...JSON.parse(saved), elements: [{ ...width, anchors: { from: { elementId: 'r' } } }] })
    expect(() => deserializeEditorDocument(broken)).toThrow()
  })

  it('keeps hold when ids change', () => {
    const renamed = renameElement(start, id('r'), id('mine'))
    expect(dimension(renamed).anchors!.from!.elementId).toBe('mine')
    expect(renamed.elements[0].id).toBe('mine')
    const hosted = assignHostIds(holding(), start, (kind) => `host-${kind}`).document
    expect((hosted.elements[1] as DimensionElement).anchors!.to!.elementId).toBe(hosted.elements[0].id)
  })
})
