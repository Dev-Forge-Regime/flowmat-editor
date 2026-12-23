import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { fitTextBox } from '../elements/TextLayout'
import { getGrips } from '../edit/Grips'
import { getDimensionGeometry } from '../geometry/Dimension'
import { toCanvasPoint } from '../geometry/Placement'
import { createInsertElement, getInsertionPoint } from '../model/Block'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { createLayer } from '../model/EditorLayer'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import { toElementId } from '../model/ElementId'
import { createSymbolBlock } from '../model/Symbols'
import { toDxf } from './DxfExport'
import { decodeDxf, fromDxf } from './DxfImport'

let made = 0
const next = () => ({ id: toElementId(`e${(made += 1)}`), order: made })
const pump = createSymbolBlock('pump', 'mm')
const column = createSymbolBlock('column', 'mm')
const byLayer = { color: true, lineType: true, lineWeight: true }

const source: EditorDocument = {
  ...createEmptyEditorDocument(),
  units: 'mm',
  layers: [
    createLayer({ id: 'w', name: '벽 Outer', color: '#336699', lineType: 'dashed', lineWeight: 0.5 }),
    createLayer({ id: 'h', name: 'Off', visible: false, locked: true, color: '#ff0000' }),
  ],
  blocks: [pump, column],
  elements: [
    createLineElement({ ...next(), start: { x: 0, y: 0 }, end: { x: 100, y: 50 }, layerId: 'w', byLayer }),
    createRectangleElement({ ...next(), x: 10, y: 10, width: 80, height: 40, style: { fill: '#dff7ef', stroke: '#123456', lineWeight: 0.35 } }),
    createEllipseElement({ ...next(), x: 60, y: 100, width: 80, height: 30, rotation: 20, style: { fill: 'none', hatch: { pattern: 'cross', angle: 10, spacing: 5, color: '#ff0000' } } }),
    createEllipseElement({ ...next(), x: 0, y: 100, width: 40, height: 40, style: { fill: '#0000ff' } }),
    createPolylineElement({ ...next(), points: [{ x: 200, y: 50, bulge: 0.5 }, { x: 240, y: 50 }, { x: 240, y: 90 }], layerId: 'h', byLayer }),
    createTextElement({ ...next(), x: 0, y: 160, width: 60, height: 20, text: '설비 {A} \\ 1', rotation: 10 }),
    createDimensionElement({ ...next(), kind: 'linear', from: { x: 0, y: 200 }, to: { x: 100, y: 220 }, offset: 30, precision: 1 }),
    createDimensionElement({ ...next(), from: { x: 0, y: 260 }, to: { x: 30, y: 300 }, offset: 15, style: { fontSize: 8 } }),
    createDimensionElement({ ...next(), kind: 'radius', from: { x: 150, y: 250 }, to: { x: 180, y: 250 }, text: '⌀60' }),
    createDimensionElement({ ...next(), kind: 'angular', vertex: { x: 220, y: 250 }, from: { x: 280, y: 250 }, to: { x: 220, y: 190 }, offset: 40 }),
    createInsertElement(pump, { ...next(), at: { x: 300, y: 50 }, rotation: 30, scale: 0.1, layerId: 'w', attributes: { TAG: 'P-101', 용량: '20 m³' } }),
    createInsertElement(column, { ...next(), at: { x: 300, y: 150 }, mirrored: true, rotation: 15, scale: 0.2 }),
  ],
}

const round = (value: number) => Math.round(value * 100) / 100 + 0

/** Where an element is, said the same way whatever type it came back as. */
function place(element: EditorElement, document: EditorDocument): number[] {
  if (element.type === 'text') {
    const at = toCanvasPoint(element)({ x: 0, y: element.style.fontSize })
    return [at.x, at.y, element.rotation].map(round)
  }
  if (element.type === 'insert') {
    const at = getInsertionPoint(element, document.blocks!.find((block) => block.id === element.blockId)!)
    return [at.x, at.y, element.scale, element.rotation, element.mirrored ? 1 : 0].map(round)
  }
  if (element.type === 'rectangle') {
    return getGrips(element).filter((grip) => grip.kind === 'corner').flatMap((grip) => [grip.point.x, grip.point.y]).map(round)
  }
  if (element.type === 'ellipse') return [element.x, element.y, element.width, element.height, element.rotation].map(round)
  return getGrips(element).filter((grip) => grip.kind === 'vertex').flatMap((grip) => [grip.point.x, grip.point.y]).map(round)
}

const layerName = (element: EditorElement, document: EditorDocument) =>
  document.layers?.find((layer) => layer.id === element.layerId)?.name

describe('a drawing written as DXF and read back', () => {
  const written = toDxf(source)
  const read = fromDxf(decodeDxf(new TextEncoder().encode(written.dxf)))
  const back = read.document

  it('loses nothing on the way', () => {
    expect(written.skipped).toEqual({})
    expect(read.skipped).toEqual({})
    expect(read.approximated).toEqual({})
    expect(() => deserializeEditorDocument(serializeEditorDocument(back))).not.toThrow()
  })

  it('keeps each element where it was, on its layer', () => {
    expect(back.elements).toHaveLength(source.elements.length)
    back.elements.forEach((element, index) => {
      const was = source.elements[index]
      expect(place(element, back)).toEqual(place(was, source))
      expect(layerName(element, back)).toBe(layerName(was, source))
      expect(element.byLayer).toEqual(was.byLayer && expect.objectContaining({ color: true }))
    })
    expect(back.layers).toMatchObject([
      { name: '벽 Outer', color: '#336699', lineType: 'dashed', lineWeight: 0.5, visible: true },
      { name: 'Off', color: '#ff0000', visible: false, locked: true },
    ])
    expect(back.units).toBe('mm')
  })

  it('keeps looks, hatching, what dimensions say, and attributes', () => {
    const [, rect, oval, circle, , words, linear, aligned, radius, angle, insert] = back.elements
    expect(rect).toMatchObject({ style: { stroke: '#123456', fill: '#dff7ef', lineWeight: 0.35 } })
    expect(oval).toMatchObject({ style: { hatch: { pattern: 'cross', color: '#ff0000' } } })
    expect(oval.type === 'ellipse' && [round(oval.style.hatch!.angle), round(oval.style.hatch!.spacing)]).toEqual([10, 5])
    expect(circle).toMatchObject({ style: { fill: '#0000ff' } })
    expect(words).toMatchObject({ text: '설비 {A} \\ 1' })
    const said = [linear, aligned, radius, angle].map((element) => element.type === 'dimension' && getDimensionGeometry(element).text)
    expect(said).toEqual(['100', '50', '⌀60', '90°'])
    expect(linear).toMatchObject({ precision: 1 })
    expect(insert).toMatchObject({ attributes: { TAG: 'P-101', 용량: '20 m³' } })
    expect(back.blocks!.map((block) => [block.name, block.elements.length])).toEqual([['pump', 2], ['column', 1]])
  })

  it('says what does not come through', () => {
    const line = createLineElement({ ...next(), start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, style: { endArrow: 'arrow', opacity: 0.5 } })
    const hidden = { ...createLineElement({ ...next(), start: { x: 0, y: 0 }, end: { x: 1, y: 0 } }), hidden: true }
    const { skipped, notes } = toDxf({ ...createEmptyEditorDocument(), drawingScale: 100, elements: [line, hidden] })
    expect(skipped).toEqual({ 'arrowhead-left-out': 1, 'opacity-left-out': 1, 'hidden-left-out': 1, 'drawing-scale': 1 })
    expect(notes).toHaveLength(3)
  })

  it('numbers every object once', () => {
    const lines = written.dxf.split('\r\n')
    const handles: string[] = []
    for (let index = 0; index + 1 < lines.length; index += 2) {
      // Code 5 or 105 is an object's handle, but for the header's seed.
      if ((lines[index] === '5' || lines[index] === '105') && lines[index - 2] !== '9') handles.push(lines[index + 1])
    }
    expect(new Set(handles).size).toBe(handles.length)
    const seed = parseInt(lines[lines.indexOf('$HANDSEED') + 2], 16)
    expect(Math.max(...handles.map((handle) => parseInt(handle, 16)))).toBeLessThan(seed)
  })
})

describe('the text font', () => {
  const styleOf = (text: string) => {
    const element = createTextElement({ ...next(), x: 0, y: 0, width: 10, height: 10, text })
    return /\r\nStandard\r\n70\r\n0\r\n(?:\d+\r\n[^\r]*\r\n){5}3\r\n([^\r]*)/.exec(toDxf({ ...createEmptyEditorDocument(), elements: [element] }).dxf)![1]
  }

  it('is one with Hangul for a drawing that has it', () => {
    expect([styleOf('pump'), styleOf('펌프')]).toEqual(['txt', 'malgun.ttf'])
  })
})

describe('line widths and R12 layer names', () => {
  const line = (strokeWidth: number, lineWeight?: number) =>
    createLineElement({ ...next(), start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, style: { strokeWidth, ...(lineWeight === undefined ? null : { lineWeight }) } })

  it('writes the width a line is drawn at', () => {
    const { dxf } = toDxf({ ...createEmptyEditorDocument(), elements: [line(4), line(3), line(1), line(4, 0.25)] })
    const back = fromDxf(dxf).document.elements.map((element) => element.type === 'line' && element.style.lineWeight)
    expect(back).toEqual([1.06, 0.8, undefined, 0.25])
  })

  it('numbers layers that R12 cannot name, and says which changed', () => {
    const layers = ['벽', '설비', '벽 Outer', 'walls', 'Pipes: hot'].map((name, index) => createLayer({ id: `l${index}`, name }))
    const { dxf, notes, skipped } = toDxf({ ...createEmptyEditorDocument(), layers }, { version: 'R12' })
    for (const name of ['LAYER1', 'LAYER2', 'LAYER3_OUTER', 'WALLS', 'PIPES__HOT']) expect(dxf).toContain(`\r\n2\r\n${name}\r\n`)
    expect(notes.map((note) => note.id)).toEqual(['l0', 'l1', 'l2', 'l4'])
    expect(skipped).toEqual({ 'layer-renamed': 4 })
  })
})

describe('text in lines through DXF', () => {
  const block = (more: object, words = '첫 줄 {a} ^ \\ 끝\n둘째 줄') => ({
    ...createTextElement({ ...next(), x: 10, y: 20, width: 0, height: 0, text: words, style: { fontSize: 10 } }),
    ...more,
  })
  const back = (element: EditorElement) => {
    const written = toDxf({ ...createEmptyEditorDocument(), elements: [fitTextBox(element as never)] })
    const read = fromDxf(decodeDxf(new TextEncoder().encode(written.dxf)))
    expect(written.skipped).toEqual({})
    return { was: fitTextBox(element as never), written: written.dxf, now: read.document.elements }
  }

  it.each([
    {},
    { wrapWidth: 80, align: 'center', lineSpacing: 1.5 },
    { wrapWidth: 50, align: 'right', rotation: 30 },
  ])('comes back as one text, where and as it was (%o)', (more) => {
    const { was, now, written } = back(block(more))
    expect(written).toContain('MTEXT')
    expect(now).toHaveLength(1)
    const [element] = now
    expect(element).toMatchObject({ type: 'text', text: was.text })
    for (const key of ['wrapWidth', 'align', 'lineSpacing'] as const) expect(element.type === 'text' && element[key]).toBe(was[key])
    for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) expect(element[key]).toBeCloseTo(was[key], 4)
  })

  it('gives a long text in pieces', () => {
    const long = 'abcdefghij '.repeat(60).trim()
    const { now, written } = back(block({ wrapWidth: 200 }, long))
    expect(written).toContain('\r\n3\r\n')
    expect(now[0]).toMatchObject({ text: long })
  })

  it('is a text to a line in R12', () => {
    const { dxf } = toDxf({ ...createEmptyEditorDocument(), elements: [block({ align: 'center' }, 'a\n\nb')] }, { version: 'R12' })
    expect(dxf.match(/\r\nTEXT\r\n/g)).toHaveLength(2)
  })
})

describe('backslashes of a text’s own', () => {
  const written = '1. 자르기 {x} \\P 100% \\{a\\} \\~ \\\\ \\U+0041 ^J end'

  it.each([{}, { wrapWidth: 900 }, { align: 'center' }])('stay as typed through DXF (%o)', (more) => {
    const element = fitTextBox({ ...createTextElement({ ...next(), x: 0, y: 0, width: 0, height: 0, text: written }), ...more } as never)
    const { dxf } = toDxf({ ...createEmptyEditorDocument(), elements: [element] })
    const read = fromDxf(decodeDxf(new TextEncoder().encode(dxf))).document.elements
    expect(read).toHaveLength(1)
    // A single line goes as TEXT, which has no escapes to tell \U+ from a letter.
    const expected = 'wrapWidth' in more || 'align' in more ? written : written.replace('\\U+0041', 'A')
    expect(read[0]).toMatchObject({ text: expected })
  })
})
