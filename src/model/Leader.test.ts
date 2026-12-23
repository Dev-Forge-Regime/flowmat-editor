import { describe, expect, it } from 'vitest'
import { dragGrip, getGrips } from '../edit/Grips'
import { stretchElements } from '../edit/Stretch'
import { mirrorElements, rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { createLeaderElement } from '../elements/LeaderElement'
import { hitTestElement } from '../geometry/HitTest'
import { getLeaderGeometry } from '../geometry/Leader'
import { toCanvasPoint } from '../geometry/Placement'
import { toSvgFragment } from '../renderer/svg/SvgExport'
import { findObjectSnap } from '../snapping/ObjectSnap'
import { findCommand } from '../tools/Commands'
import { drawAt, drawFinish, getDrawStep, startDraw } from '../tools/DrawTool'
import { createInsertElement, makeBlock } from './Block'
import { copyElements, pasteClipboard, readClipboard, writeClipboard } from './Clipboard'
import { createEmptyEditorDocument, requiredSchemaVersion, type EditorDocument } from './EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import type { LeaderElement } from './EditorElement'
import { applyLayers, createLayer } from './EditorLayer'
import { toElementId } from './ElementId'
import { setDimensionTextSize } from './PaperSize'

const leader = createLeaderElement({
  id: toElementId('a'),
  points: [{ x: 0, y: 100 }, { x: 50, y: 50 }],
  text: 'Weld\nall round',
  style: { fontSize: 10 },
})
const holding = (...elements: LeaderElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements })
const canvas = (element: LeaderElement) => element.points.map(toCanvasPoint(element))
const rounded = (points: readonly { x: number; y: number }[]) =>
  points.map(({ x, y }) => [Math.round(x * 1e6) / 1e6 + 0, Math.round(y * 1e6) / 1e6 + 0])

describe('a leader', () => {
  it('draws a landing and its note on the side the last segment heads', () => {
    const right = getLeaderGeometry(leader)
    expect(right.path).toHaveLength(3)
    expect(right.path[2]).toEqual({ x: 60, y: 0 })
    expect(right).toMatchObject({ anchor: 'start', textAngle: 0, lines: ['Weld', 'all round'], textAt: { x: 62.5 } })
    expect(right.arrow![0]).toEqual({ x: 0, y: 50 })

    const left = getLeaderGeometry(createLeaderElement({ ...leader, points: [{ x: 50, y: 100 }, { x: 0, y: 50 }] }))
    expect(left.anchor).toBe('end')
    expect(left.path[2].x).toBe(-10)
  })

  it('has no landing without a note and no arrow when told', () => {
    const bare = createLeaderElement({ id: toElementId('b'), points: leader.points, text: '  ', arrow: 'none' })
    expect(bare.text).toBeUndefined()
    expect(getLeaderGeometry(bare)).toMatchObject({ arrow: null, textCorners: null, lines: [] })
    expect(getLeaderGeometry(bare).path).toHaveLength(2)
    expect(() => createLeaderElement({ id: toElementId('c'), points: [{ x: 0, y: 0 }] })).toThrow()
  })

  it('keeps its note readable when turned upside down', () => {
    const turned = getLeaderGeometry({ ...leader, rotation: 180 })
    expect(turned).toMatchObject({ textAngle: 180, anchor: 'end' })
    // Still beyond the landing, and its lines go down the screen: up in the element's own coordinates.
    const [, far] = turned.textCorners!
    expect(far.x).toBeGreaterThan(turned.path[2].x)
    expect(Math.min(...turned.textCorners!.map((corner) => corner.y))).toBeLessThan(-10)
  })

  it('is saved as version 3, in the drawing or in a block; without one the version is as before', () => {
    const saved = serializeEditorDocument(holding(leader))
    expect(JSON.parse(saved).schemaVersion).toBe(3)
    expect(deserializeEditorDocument(saved).elements).toEqual([leader])
    expect(requiredSchemaVersion(holding())).toBe(1)

    const made = makeBlock(holding(leader), [leader.id], 'Note', { x: 0, y: 0 })!.document
    expect(requiredSchemaVersion(made)).toBe(3)
    expect(JSON.parse(serializeEditorDocument(made)).schemaVersion).toBe(3)
  })

  it('is refused when it is not whole', () => {
    const bad = (change: object) => () =>
      deserializeEditorDocument(JSON.stringify({ ...holding(leader), schemaVersion: 3, elements: [{ ...leader, ...change }] }))
    expect(bad({ points: [{ x: 0, y: 0 }] })).toThrow()
    expect(bad({ arrow: 'dot' })).toThrow()
    expect(bad({ text: 3 })).toThrow()
  })

  it('moves its points when turned, mirrored, scaled and stretched; scaling leaves the lettering', () => {
    expect(rounded(canvas(rotateElementsAbout([leader], { x: 0, y: 100 }, 90)[0] as LeaderElement))).toEqual([[0, 100], [50, 150]])
    expect(rounded(canvas(mirrorElements([leader], { x: 0, y: 0 }, { x: 0, y: 1 })[0] as LeaderElement))).toEqual([[0, 100], [-50, 50]])
    const scaled = scaleElementsAbout([leader], { x: 0, y: 100 }, 2)[0] as LeaderElement
    expect(rounded(canvas(scaled))).toEqual([[0, 100], [100, 0]])
    expect(scaled.style.fontSize).toBe(10)
    const stretched = stretchElements([leader], { x: -5, y: 95, width: 10, height: 10 }, { x: -10, y: 0 })[0] as LeaderElement
    expect(rounded(canvas(stretched))).toEqual([[-10, 100], [50, 50]])
  })

  it('is mirrored into a readable note on the other side', () => {
    const mirrored = mirrorElements([leader], { x: 0, y: 0 }, { x: 0, y: 1 })[0] as LeaderElement
    const geometry = getLeaderGeometry(mirrored)
    const place = toCanvasPoint(mirrored)
    const [near, far] = geometry.textCorners!.map(place)
    // Left of the landing on the canvas, reading away from it.
    expect(far.x).toBeLessThan(near.x)
    expect(near.x).toBeLessThan(-60)
  })

  it('has a grip on each point, is hit on its line and note, and snaps at its points', () => {
    expect(getGrips(leader).map((grip) => grip.id)).toEqual(['vertex-0', 'vertex-1'])
    const dragged = dragGrip(leader, 'vertex-0', { x: 10, y: 120 }) as LeaderElement
    expect(rounded(canvas(dragged))).toEqual([[10, 120], [50, 50]])
    expect(hitTestElement(leader, { x: 25, y: 75 }, { tolerance: 2 })).toBe(true)
    expect(hitTestElement(leader, { x: 75, y: 55 }, { tolerance: 2 })).toBe(true)
    expect(hitTestElement(leader, { x: 25, y: 30 }, { tolerance: 2 })).toBe(false)
    expect(findObjectSnap([leader], { x: 1, y: 99 }, { radius: 5 })).toMatchObject({ kind: 'endpoint', point: { x: 0, y: 100 } })
  })

  it('paints its line, arrow and note into SVG, within the bounds given', () => {
    const { content, bounds } = toSvgFragment([leader])
    expect(content).toContain('<polyline')
    expect(content).toContain('<polygon')
    expect(content).toContain('>all round</text>')
    expect(bounds!.x + bounds!.width).toBeGreaterThan(100)
    expect(bounds!.y + bounds!.height).toBeGreaterThanOrEqual(100)
  })

  it('takes its colour from its layer and its lettering size like a dimension', () => {
    const layered = { ...leader, layerId: 'n', byLayer: { color: true } }
    const [shown] = applyLayers([layered], [createLayer({ id: 'n', name: 'Notes', color: '#ff0000' })]) as LeaderElement[]
    expect(shown.style).toMatchObject({ stroke: '#ff0000', color: '#ff0000' })
    const sized = setDimensionTextSize(holding(leader), [leader.id], 20).elements[0] as LeaderElement
    expect(sized.style.fontSize).toBe(20)
  })

  it('is copied and pasted', () => {
    const content = readClipboard(writeClipboard(copyElements(holding(leader), [leader.id])!))!
    const pasted = pasteClipboard(holding(leader), content, { x: 200, y: 100 })
    const copy = pasted.document.elements[1] as LeaderElement
    expect(copy).toMatchObject({ type: 'leader', text: 'Weld\nall round' })
    expect(copy.points).toEqual(leader.points)
  })

  it('is placed with a block', () => {
    const made = makeBlock(holding(leader), [leader.id], 'Note', { x: 0, y: 100 })!.document
    const insert = createInsertElement(made.blocks![0], { id: toElementId('j'), at: { x: 500, y: 500 } })
    expect(toSvgFragment([insert], { blocks: made.blocks }).content).toContain('>Weld</text>')
  })

  it('is drawn point by point until it is ended', () => {
    const options = { id: toElementId('d'), fontSize: 12 }
    let state = startDraw('leader')
    expect(getDrawStep(state)).toBe('arrow-tip')
    for (const point of [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 30, y: 10 }]) state = drawAt(state, point, options).state
    expect(getDrawStep(state)).toBe('leader-next')
    const { element } = drawFinish(state, options)
    expect(element).toMatchObject({ type: 'leader', style: { fontSize: 12 }, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 30, y: 10 }] })
    expect(drawFinish(drawAt(startDraw('leader'), { x: 0, y: 0 }, options).state, options).element).toBeNull()
    expect(findCommand('LE')).toBe('leader')
    expect(findCommand('leader')).toBe('leader')
  })
})
