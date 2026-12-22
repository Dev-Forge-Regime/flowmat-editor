import { getElementPath } from '../edit/Path'
import { arcFromBulge, type Arc, type PolylineVertex } from '../geometry/Arc'
import { getDimensionGeometry } from '../geometry/Dimension'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorDocument } from '../model/EditorDocument'
import type { EditorElement, StrokeStyle } from '../model/EditorElement'
import { explodeInserts } from '../model/Block'
import { applyLayers } from '../model/EditorLayer'
import type { ElementId } from '../model/ElementId'

export interface DxfExportResult {
  /** An ASCII DXF file, release R12. */
  dxf: string
  /** What was written only approximately or not at all, to tell the user. */
  notes: { id: ElementId; reason: 'ellipse-as-polyline' | 'hatch-left-out' | 'left-out' | 'block-exploded' }[]
}

/**
 * The document as a DXF drawing in its own units. DXF's y axis points up, so the drawing is flipped to look as it does on
 * the canvas. Layers keep their names; colours become the nearest of the nine standard ones. Hidden elements are left
 * out; elements of hidden layers are written on a layer that is off.
 */
export function toDxf(document: EditorDocument): DxfExportResult {
  const notes: DxfExportResult['notes'] = []
  const layerNames = nameLayers(document)
  const entities = new Writer()

  // Looks come from the layers; visibility is left to the DXF layer.
  const styled = applyLayers(document.elements, document.layers?.map((layer) => ({ ...layer, visible: true })))
  // Blocks are written as the elements they draw.
  for (const element of styled) if (element.type === 'insert' && !element.hidden) notes.push({ id: element.id, reason: 'block-exploded' })
  const drawn = explodeInserts(styled, document.blocks, document.layers?.map((layer) => ({ ...layer, visible: true })))
  for (const element of [...drawn].sort((a, b) => a.order - b.order)) {
    if (element.hidden || element.type === 'group' || element.type === 'insert') continue
    const layer = (element.layerId != null && layerNames.get(element.layerId)) || '0'
    writeElement(entities, element, layer, notes)
  }

  const out = new Writer()
  out.section('HEADER', () => {
    out.pair(9, '$ACADVER').pair(1, 'AC1009')
    out.pair(9, '$INSUNITS').pair(70, UNIT_CODES[document.units ?? 'none'])
  })
  out.section('TABLES', () => {
    writeLineTypes(out)
    writeLayers(out, document, layerNames)
  })
  out.section('ENTITIES', () => out.append(entities))
  out.pair(0, 'EOF')
  return { dxf: out.toString(), notes }
}

const UNIT_CODES = { none: 0, in: 1, ft: 2, mm: 4, cm: 5, m: 6 } as const
const LINE_TYPES: Record<StrokeStyle, string> = { solid: 'CONTINUOUS', dashed: 'DASHED', dotted: 'DOTTED', dashdot: 'DASHDOT' }
/** The height of a capital letter as a share of the font size; DXF sizes text by it. */
const CAP_HEIGHT = 0.72

class Writer {
  private readonly lines: string[] = []

  pair(code: number, value: string | number): this {
    this.lines.push(String(code), typeof value === 'number' ? number(value) : value)
    return this
  }

  point(point: Vec2, code = 10): this {
    return this.pair(code, point.x).pair(code + 10, -point.y).pair(code + 20, 0)
  }

  section(name: string, body: () => void): void {
    this.pair(0, 'SECTION').pair(2, name)
    body()
    this.pair(0, 'ENDSEC')
  }

  append(other: Writer): void {
    for (const line of other.lines) this.lines.push(line)
  }

  toString(): string {
    return `${this.lines.join('\r\n')}\r\n`
  }
}

function number(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (Number.isInteger(value)) return String(value + 0)
  const rounded = value.toFixed(8).replace(/\.?0+$/, '')
  return rounded === '-0' ? '0' : rounded
}

/** One line of text: control characters would break the file's line structure. Beyond ASCII becomes `\U+XXXX`. */
function text(value: string): string {
  return Array.from(value.replace(/[\u0000-\u001F\u007F]+/g, ' '), (char) => {
    const code = char.codePointAt(0)!
    if (code < 0x80) return char
    return code > 0xffff ? '?' : `\\U+${code.toString(16).toUpperCase().padStart(4, '0')}`
  }).join('')
}

/** R12 allows only some characters in names, up to 31 of them; names are made unique. */
function nameLayers(document: EditorDocument): Map<string, string> {
  const names = new Map<string, string>()
  const taken = new Set(['0'])
  for (const layer of document.layers ?? []) {
    const base = layer.name.toUpperCase().replace(/[^A-Z0-9$_-]/g, '_').slice(0, 31) || 'LAYER'
    let name = base
    for (let copy = 2; taken.has(name); copy += 1) name = `${base.slice(0, 27)}_${copy}`
    taken.add(name)
    names.set(layer.id, name)
  }
  return names
}

/** The nearest AutoCAD colour index among 1 to 9. Black and white are both 7. */
function colorIndex(color: string): number {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!match) return 7
  const hex = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join('') : match[1]
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16))
  const palette: [number, number, number, number][] = [
    [1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255], [5, 0, 0, 255], [6, 255, 0, 255],
    [7, 0, 0, 0], [7, 255, 255, 255], [8, 128, 128, 128], [9, 192, 192, 192],
  ]
  const distance = ([, x, y, z]: [number, number, number, number]) => (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2
  return palette.reduce((best, entry) => (distance(entry) < distance(best) ? entry : best))[0]
}

function writeLineTypes(out: Writer): void {
  // Pattern lengths follow the canvas: dashes 8 and 6, dots 2 and 5.
  const types: [string, string, number[]][] = [
    ['CONTINUOUS', 'Solid line', []],
    ['DASHED', '__ __ __', [8, -6]],
    ['DOTTED', '. . . .', [2, -5]],
    ['DASHDOT', '__ . __ .', [12, -4, 2, -4]],
  ]
  out.pair(0, 'TABLE').pair(2, 'LTYPE').pair(70, types.length)
  for (const [name, description, pattern] of types) {
    out.pair(0, 'LTYPE').pair(2, name).pair(70, 0).pair(3, description).pair(72, 65).pair(73, pattern.length)
    out.pair(40, pattern.reduce((sum, length) => sum + Math.abs(length), 0))
    for (const length of pattern) out.pair(49, length)
  }
  out.pair(0, 'ENDTAB')
}

function writeLayers(out: Writer, document: EditorDocument, names: Map<string, string>): void {
  const layers = document.layers ?? []
  out.pair(0, 'TABLE').pair(2, 'LAYER').pair(70, layers.length + 1)
  out.pair(0, 'LAYER').pair(2, '0').pair(70, 0).pair(62, 7).pair(6, 'CONTINUOUS')
  for (const layer of layers) {
    const color = colorIndex(layer.color ?? '')
    out.pair(0, 'LAYER').pair(2, names.get(layer.id)!).pair(70, layer.locked ? 4 : 0)
    // A negative colour is a layer that is off.
    out.pair(62, layer.visible ? color : -color).pair(6, LINE_TYPES[layer.lineType ?? 'solid'])
  }
  out.pair(0, 'ENDTAB')
}

interface Look {
  layer: string
  color: number
  lineType: string
}

function head(out: Writer, type: string, look: Look): Writer {
  return out.pair(0, type).pair(8, look.layer).pair(62, look.color).pair(6, look.lineType)
}

function writeElement(out: Writer, element: Exclude<EditorElement, { type: 'group' | 'insert' }>, layer: string, notes: DxfExportResult['notes']) {
  const place = toCanvasPoint(element)

  if (element.type === 'text') {
    if (element.text.trim() === '') return
    const look = { layer, color: colorIndex(element.style.color), lineType: 'CONTINUOUS' }
    head(out, 'TEXT', look)
      .point(place({ x: 0, y: element.style.fontSize }))
      .pair(40, element.style.fontSize * CAP_HEIGHT)
      .pair(1, text(element.text))
      .pair(50, -element.rotation)
    return
  }

  const look = { layer, color: colorIndex(element.style.stroke), lineType: LINE_TYPES[element.style.strokeStyle] ?? 'CONTINUOUS' }

  if (element.type === 'dimension') {
    writeDimension(out, element, look)
    return
  }
  if ('hatch' in element.style && element.style.hatch) notes.push({ id: element.id, reason: 'hatch-left-out' })

  if (element.type === 'ellipse') {
    const radius = element.width / 2
    if (element.width === element.height) {
      if (radius > 0) head(out, 'CIRCLE', look).point(place({ x: radius, y: radius })).pair(40, radius)
      return
    }
    // R12 has no ellipse.
    notes.push({ id: element.id, reason: 'ellipse-as-polyline' })
    const points = Array.from({ length: 72 }, (_, index) => {
      const angle = (index / 72) * 2 * Math.PI
      return place({ x: radius * (1 + Math.cos(angle)), y: (element.height / 2) * (1 + Math.sin(angle)) })
    })
    writePolyline(out, points, true, look)
    return
  }

  const path = getElementPath(element)
  if (!path || path.points.length < 2) {
    notes.push({ id: element.id, reason: 'left-out' })
    return
  }
  const [start, end] = path.points
  if (path.points.length === 2 && !path.closed) {
    const arc = arcFromBulge(start, end, start.bulge)
    if (arc) writeArc(out, arc, look)
    else head(out, 'LINE', look).point(start).point(end, 11)
    return
  }
  writePolyline(out, path.points, path.closed, look)
}

function writePolyline(out: Writer, points: readonly PolylineVertex[], closed: boolean, look: Look) {
  head(out, 'POLYLINE', look).pair(66, 1).point({ x: 0, y: 0 }).pair(70, closed ? 1 : 0)
  for (const vertex of points) {
    out.pair(0, 'VERTEX').pair(8, look.layer).point(vertex)
    // Counterclockwise as seen is positive both here and in DXF.
    if (vertex.bulge) out.pair(42, vertex.bulge)
  }
  out.pair(0, 'SEQEND').pair(8, look.layer)
}

function writeArc(out: Writer, arc: Arc, look: Look) {
  // DXF arcs run counterclockwise, with angles measured the other way from the canvas.
  const degrees = (radians: number) => (((-radians * 180) / Math.PI) % 360 + 360) % 360
  const from = arc.sweep < 0 ? arc.startAngle : arc.startAngle + arc.sweep
  head(out, 'ARC', look)
    .point(arc.center)
    .pair(40, arc.radius)
    .pair(50, degrees(from))
    .pair(51, degrees(from - Math.abs(arc.sweep)))
}

/** A dimension is written as what it looks like: lines, arrowheads and text. */
function writeDimension(out: Writer, element: Extract<EditorElement, { type: 'dimension' }>, look: Look) {
  const place = toCanvasPoint(element)
  const { line, arc, extensions, arrows, textAt, textAngle, text: value } = getDimensionGeometry(element)
  const solid = { ...look, lineType: 'CONTINUOUS' }

  for (const [a, b] of [...(line ? [line] : []), ...extensions]) head(out, 'LINE', look).point(place(a)).point(place(b), 11)
  if (arc) {
    const turned = { ...arc, center: place(arc.center), startAngle: arc.startAngle + (element.rotation * Math.PI) / 180 }
    writeArc(out, turned, look)
  }
  for (const corners of arrows) {
    const [a, b, c] = corners.map(place)
    head(out, 'SOLID', solid).point(a).point(b, 11).point(c, 12).point(c, 13)
  }
  const at = place(textAt)
  head(out, 'TEXT', { ...solid, color: colorIndex(element.style.color) })
    .point(at)
    .pair(40, element.style.fontSize * CAP_HEIGHT)
    .pair(1, text(value))
    .pair(50, -(textAngle + element.rotation))
    .pair(72, 1)
    .point(at, 11)
}
