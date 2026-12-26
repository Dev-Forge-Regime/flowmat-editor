import { describe, expect, it } from 'vitest'
import { mirrorElements } from '../edit/Transforms'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { cloneEditorElement } from '../model/EditorElementClone'
import { applyLayers } from '../model/EditorLayer'
import { toElementId } from '../model/ElementId'
import { toSvgDocument } from '../renderer/svg/SvgExport'
import { getElementBounds } from './Bounds'
import { formatDimensionValue, getDimensionGeometry } from './Dimension'
import { hitTestElement } from './HitTest'
import { resizeElementToBox } from './Transform'

const id = toElementId('d')
const aligned = createDimensionElement({ id, from: { x: 0, y: 0 }, to: { x: 300, y: 400 }, offset: 50 })
const horizontal = createDimensionElement({ id, from: { x: 0, y: 0 }, to: { x: 300, y: 40 }, offset: 30, kind: 'linear' })
const vertical = createDimensionElement({
  id, from: { x: 0, y: 0 }, to: { x: 300, y: 40 }, offset: 30, kind: 'linear', axis: 'vertical',
})

describe('dimension geometry', () => {
  it('measures along the points or along one axis', () => {
    expect(getDimensionGeometry(aligned).value).toBeCloseTo(500, 9)
    expect(getDimensionGeometry(horizontal)).toMatchObject({ value: 300, text: '300', textAngle: 0 })
    expect(getDimensionGeometry(vertical)).toMatchObject({ value: 40, textAngle: -90 })
  })

  it('puts the line at the offset, above a measurement running right', () => {
    const flat = createDimensionElement({ id, from: { x: 0, y: 100 }, to: { x: 200, y: 100 }, offset: 30 })
    const { line } = getDimensionGeometry(flat)
    expect(line!.map((point) => flat.y + point.y)).toEqual([70, 70])
    expect(flat).toMatchObject({ x: 0, y: 70, width: 200, height: 30 })
  })

  it('keeps the text upright whichever way it is measured', () => {
    const leftward = createDimensionElement({ id, from: { x: 200, y: 0 }, to: { x: 0, y: 0 }, offset: 30 })
    expect(getDimensionGeometry(leftward).textAngle).toBe(0)
  })

  it('copes with coincident points and very large or small values', () => {
    const none = createDimensionElement({ id, from: { x: 5, y: 5 }, to: { x: 5, y: 5 }, offset: 0 })
    expect(getDimensionGeometry(none)).toMatchObject({ value: 0, text: '0', arrows: [], extensions: [] })
    const far = createDimensionElement({ id, from: { x: 1e9, y: 1e9 }, to: { x: 1e9 + 0.25, y: 1e9 }, offset: 10 })
    expect(getDimensionGeometry(far).text).toBe('0.25')
    const tiny = createDimensionElement({ id, from: { x: 0, y: 0 }, to: { x: 1e-6, y: 0 }, offset: 1, precision: 8 })
    expect(getDimensionGeometry(tiny).value).toBeCloseTo(1e-6, 12)
  })

  it('formats values and takes a given text', () => {
    expect(formatDimensionValue(1234.5)).toBe('1234.5')
    expect(formatDimensionValue(2 / 3, 3)).toBe('0.667')
    expect(getDimensionGeometry({ ...horizontal, text: 'W = 3 m' }).text).toBe('W = 3 m')
  })
})

describe('dimension elements', () => {
  const doc = { ...createEmptyEditorDocument(), elements: [horizontal] }

  it('round-trips through the document format', () => {
    for (const element of [aligned, horizontal, vertical, { ...aligned, text: 'x', precision: 0 }]) {
      const read = deserializeEditorDocument(serializeEditorDocument({ ...doc, elements: [element] }))
      expect(read.elements[0]).toEqual(element)
    }
    const source = serializeEditorDocument(doc).replace('"linear"', '"arc-length"')
    expect(() => deserializeEditorDocument(source)).toThrow('Unsupported dimension kind')
  })

  it('is exported with escaped text, and its bounds hold the text', () => {
    const svg = toSvgDocument({ ...doc, elements: [{ ...horizontal, text: '<b>' }] }, { padding: 0 })
    expect(svg).toContain('text-anchor="middle"')
    expect(svg).toContain('&lt;b&gt;')
    expect(svg.match(/<line /g)).toHaveLength(3)
    expect(svg.match(/<polygon /g)).toHaveLength(2)
    expect(Number(svg.match(/viewBox="\S+ (\S+)/)![1])).toBeLessThan(-30 - 14)
  })

  it('can be hit on its lines and text, not in the empty middle', () => {
    const flat = createDimensionElement({ id, from: { x: 0, y: 100 }, to: { x: 200, y: 100 }, offset: 60 })
    expect(hitTestElement(flat, { x: 50, y: 41 })).toBe(true)
    expect(hitTestElement(flat, { x: 100, y: 30 })).toBe(true)
    expect(hitTestElement(flat, { x: 100, y: 80 })).toBe(false)
  })

  it('takes its layer colour for lines and text', () => {
    const layers = [{ id: 'd', name: 'Dims', visible: true, locked: false, color: '#00ff00' }]
    const [shown] = applyLayers([{ ...horizontal, layerId: 'd', byLayer: { color: true } }], layers)
    expect(shown).toMatchObject({ style: { stroke: '#00ff00', color: '#00ff00' } })
  })

  it('scales with its box and keeps the box around its geometry', () => {
    const box = getElementBounds(horizontal)
    const wider = resizeElementToBox(horizontal, { ...box, width: box.width * 2 })
    expect(getDimensionGeometry(wider).value).toBe(600)
    expect(wider.offset).toBe(30)
    expect(wider.width).toBe(600)
    const taller = resizeElementToBox(horizontal, { ...box, height: box.height * 2 })
    expect(taller.offset).toBe(60)
  })

  it('clones its points', () => {
    const copy = cloneEditorElement(aligned, toElementId('copy'), 2) as typeof aligned
    expect(copy.from).toEqual(aligned.from)
    expect(copy.from).not.toBe(aligned.from)
  })
})

describe('radius and angular dimensions', () => {
  const radius = createDimensionElement({ id, from: { x: 100, y: 100 }, to: { x: 130, y: 140 }, kind: 'radius' })
  const angle = createDimensionElement({
    id, kind: 'angular', vertex: { x: 0, y: 0 }, from: { x: 100, y: 0 }, to: { x: 0, y: -100 }, offset: 60,
  })
  const doc = { ...createEmptyEditorDocument(), elements: [radius, { ...angle, id: toElementId('a') }] }

  it('measure a radius and the smaller angle', () => {
    expect(getDimensionGeometry(radius)).toMatchObject({ value: 50, text: 'R50' })
    expect(getDimensionGeometry(angle)).toMatchObject({ value: 90, text: '90°', line: null })
    expect(getDimensionGeometry({ ...angle, from: angle.to, to: angle.from }).value).toBeCloseTo(90, 9)
    expect(getDimensionGeometry(angle).arrows).toHaveLength(2)
  })

  it('box, draw, hit and round-trip the arc', () => {
    expect(angle).toMatchObject({ x: 0, y: -100, width: 100, height: 100 })
    expect(deserializeEditorDocument(serializeEditorDocument(doc)).elements).toEqual(doc.elements)
    const svg = toSvgDocument(doc)
    expect(svg).toContain('A 60 60 0 0 0')
    expect(hitTestElement(angle, { x: 60 * Math.SQRT1_2, y: -60 * Math.SQRT1_2 })).toBe(true)
    expect(hitTestElement(angle, { x: 20, y: -20 }, { tolerance: 1 })).toBe(false)
  })

  it('draw extension lines only when the arc lies beyond the points', () => {
    expect(getDimensionGeometry(angle).extensions).toHaveLength(0)
    expect(getDimensionGeometry({ ...angle, offset: 150 }).extensions).toHaveLength(2)
  })

  it('need a vertex, and cope with a zero angle or radius', () => {
    expect(() => createDimensionElement({ id, from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, kind: 'angular' })).toThrow('vertex')
    expect(getDimensionGeometry({ ...angle, to: angle.from })).toMatchObject({ value: 0, arc: null, arrows: [] })
    expect(getDimensionGeometry({ ...radius, to: radius.from })).toMatchObject({ value: 0, arrows: [] })
  })

  it('keep their value in a mirror and scale with the box', () => {
    const [mirrored] = mirrorElements([angle], { x: 0, y: 0 }, { x: 0, y: 1 })
    expect(getDimensionGeometry(mirrored as typeof angle).value).toBeCloseTo(90, 9)
    const box = getElementBounds(angle)
    const bigger = resizeElementToBox(angle, { ...box, width: 200, height: 200 })
    expect(bigger).toMatchObject({ offset: 120, width: 200, height: 200 })
  })
})
