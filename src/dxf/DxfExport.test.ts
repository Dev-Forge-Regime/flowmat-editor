import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createArcElement, createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { toDxf } from './DxfExport'

const id = toElementId
const doc = (...elements: EditorElement[]): EditorDocument => ({ ...createEmptyEditorDocument(), elements })

/** The file as entities: each a type and its group codes. */
function entities(dxf: string) {
  const lines = dxf.split('\r\n')
  const found: { type: string; codes: Record<string, string> }[] = []
  let inside = false
  for (let index = 0; index + 1 < lines.length; index += 2) {
    const [code, value] = [lines[index], lines[index + 1]]
    if (code === '2' && value === 'ENTITIES') inside = true
    else if (inside && code === '0') {
      if (value === 'ENDSEC') break
      found.push({ type: value, codes: {} })
    } else if (inside) found[found.length - 1].codes[code] = value
  }
  return found
}

const line = createLineElement({ id: id('l'), start: { x: 0, y: 10 }, end: { x: 100, y: 10 }, style: { stroke: '#ff0000', strokeStyle: 'dashed' } })

describe('toDxf', () => {
  it('writes a line with y flipped, its colour and line type', () => {
    expect(entities(toDxf(doc(line), { version: 'R12' }).dxf)).toEqual([
      { type: 'LINE', codes: { 8: '0', 62: '1', 6: 'DASHED', 10: '0', 20: '-10', 30: '0', 11: '100', 21: '-10', 31: '0' } },
    ])
  })

  it('writes the units and ends the file', () => {
    const { dxf } = toDxf({ ...doc(), units: 'mm' })
    expect(dxf).toContain('$INSUNITS\r\n70\r\n4\r\n')
    expect(dxf.endsWith('0\r\nEOF\r\n')).toBe(true)
  })

  it('writes circles, arcs and polylines with bulges', () => {
    const circle = createEllipseElement({ id: id('c'), x: 0, y: 0, width: 20, height: 20 })
    // Above the chord on screen, so above it in DXF too: counterclockwise from 0° to 180°.
    const arc = createArcElement({ id: id('a'), start: { x: 0, y: 0 }, through: { x: 10, y: -10 }, end: { x: 20, y: 0 } })
    const bent = createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }, { x: 10, y: 10 }] })
    const [c, a, p, v1] = entities(toDxf(doc(circle, arc, bent), { version: 'R12' }).dxf)
    expect(c).toMatchObject({ type: 'CIRCLE', codes: { 10: '10', 20: '-10', 40: '10' } })
    expect(a).toMatchObject({ type: 'ARC', codes: { 10: '10', 20: '0', 40: '10', 50: '0', 51: '180' } })
    expect([p.type, v1.codes[42]]).toEqual(['POLYLINE', '1'])
  })

  it('names layers safely and uniquely, and turns hidden ones off', () => {
    const layers = [
      { id: 'a', name: 'Walls: outer', visible: false, locked: true, color: '#0000ff' },
      { id: 'b', name: 'walls  outer', visible: true, locked: false },
    ]
    const { dxf } = toDxf({ ...doc({ ...line, layerId: 'a' }), layers }, { version: 'R12' })
    expect(dxf).toContain('2\r\nWALLS__OUTER\r\n70\r\n4\r\n62\r\n-5\r\n')
    expect(dxf).toContain('2\r\nWALLS__OUTER_2\r\n')
    expect(entities(dxf)[0].codes[8]).toBe('WALLS__OUTER')
  })

  it('keeps text on one line and escapes what is beyond ASCII', () => {
    const note = createTextElement({ id: id('t'), x: 0, y: 0, width: 50, height: 20, text: '벽\r\n0\r\nENDSEC 😀' })
    // Each of its lines is a TEXT, and nothing in one can end the section.
    const found = entities(toDxf(doc(note), { version: 'R12' }).dxf)
    expect(found.map((entity) => [entity.type, entity.codes[1]])).toEqual([
      ['TEXT', '\\U+BCBD '], ['TEXT', '0 '], ['TEXT', 'ENDSEC ?'],
    ])
  })

  it('draws dimensions as lines, arrowheads and text', () => {
    const dimension = createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, offset: 20 })
    const types = entities(toDxf(doc(dimension), { version: 'R12' }).dxf).map((entity) => entity.type)
    expect(types).toEqual(['LINE', 'LINE', 'LINE', 'SOLID', 'SOLID', 'TEXT'])
  })

  it('says what it approximated and left out, and skips hidden elements', () => {
    const oval = createEllipseElement({ id: id('o'), x: 0, y: 0, width: 20, height: 10 })
    const hatched = createRectangleElement({ id: id('r'), x: 0, y: 0, width: 5, height: 5, style: { hatch: { pattern: 'lines', angle: 45, spacing: 2 } } })
    const result = toDxf(doc(oval, hatched, { ...line, hidden: true }), { version: 'R12' })
    expect(result.notes).toEqual([
      { id: oval.id, reason: 'ellipse-as-polyline' },
      { id: hatched.id, reason: 'hatch-left-out' },
    ])
    expect(entities(result.dxf).filter((entity) => entity.type === 'LINE')).toEqual([])
  })
})
