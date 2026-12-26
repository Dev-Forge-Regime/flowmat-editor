import { placeElements } from '../edit/Transforms'
import { explodeTable } from '../model/Table'
import { getElementPath } from '../edit/Path'
import { arcFromBulge, type Arc, type PolylineVertex } from '../geometry/Arc'
import { getDimensionGeometry, triangles } from '../geometry/Dimension'
import { getLeaderGeometry } from '../geometry/Leader'
import { toCanvasPoint } from '../geometry/Placement'
import { isTextBlock, layoutText } from '../elements/TextLayout'
import type { EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { explodeInserts } from '../model/Block'
import { applyLayers } from '../model/EditorLayer'
import type { ElementId } from '../model/ElementId'
import { hasFill, writeModernDxf, type DxfNoteReason, lacks } from './DxfModernExport'
import { arcToAngles, CAP_HEIGHT, colorIndex, LINE_TYPES, text, UNIT_CODES, Writer } from './DxfWriter'

export type DxfVersion = 'R12' | '2007'

export interface DxfExportOptions {
  /** `2007` (AC1021) unless `R12` is asked for, for a program that reads nothing newer. */
  version?: DxfVersion
}

export interface DxfExportResult {
  /** A DXF file: save it as UTF-8. R12's is plain ASCII. */
  dxf: string
  /** What was written only approximately or not at all, element by element. */
  notes: { id: ElementId; reason: DxfNoteReason | 'ellipse-as-polyline' | 'hatch-left-out' | 'block-exploded' }[]
  /** The same counted by reason, with what the drawing as a whole loses, to tell the user. */
  skipped: Record<string, number>
}

/**
 * The document as a DXF drawing in its own units. DXF's y axis points up, so the drawing is flipped to look as it does on
 * the canvas. An AutoCAD 2007 drawing keeps layers, blocks and their attributes, hatching, line weights, colours and
 * dimensions; R12 has the nine standard colours and draws blocks and dimensions as lines.
 */
export function toDxf(document: EditorDocument, options: DxfExportOptions = {}): DxfExportResult {
  const { dxf, notes } = options.version === 'R12' ? writeR12(document) : writeModernDxf(document)
  const skipped: Record<string, number> = {}
  for (const { reason } of notes) skipped[reason] = (skipped[reason] ?? 0) + 1
  if (document.drawingScale !== undefined) skipped['drawing-scale'] = 1
  // R12 has the model only.
  if (options.version === 'R12' && document.layouts?.length) skipped.layouts = document.layouts.length
  return { dxf, notes: notes as DxfExportResult['notes'], skipped }
}

/** Release R12: hidden elements are left out; elements of hidden layers are written on a layer that is off. */
function writeR12(document: EditorDocument): Pick<DxfExportResult, 'dxf' | 'notes'> {
  const notes: DxfExportResult['notes'] = []
  const layerNames = nameLayers(document)
  for (const layer of document.layers ?? []) {
    if (layerNames.get(layer.id) !== layer.name.toUpperCase()) notes.push({ id: layer.id as ElementId, reason: 'layer-renamed' })
  }
  const entities = new Writer()

  // Looks come from the layers; visibility is left to the DXF layer.
  const styled = applyLayers(document.elements, document.layers?.map((layer) => ({ ...layer, visible: true })))
  // Blocks are written as the elements they draw.
  for (const element of styled) if (element.type === 'insert' && !element.hidden) notes.push({ id: element.id, reason: 'block-exploded' })
  const opened = explodeInserts(styled, document.blocks, document.layers?.map((layer) => ({ ...layer, visible: true })))
  // A table is written as the lines and texts it draws, where it stands.
  const drawn = opened.flatMap((element) => {
    if (element.type !== 'table' || element.hidden) return [element]
    notes.push({ id: element.id, reason: 'table-as-block' })
    if (hasFill(element)) notes.push({ id: element.id, reason: 'table-fill-left-out' })
    const place = toCanvasPoint(element)
    return placeElements(explodeTable(element), {
      map: place,
      turn: (rotation) => rotation + element.rotation,
      scale: 1,
      mirrored: false,
    })
  })
  for (const element of [...drawn].sort((a, b) => a.order - b.order)) {
    if (element.hidden || element.type === 'group' || element.type === 'insert') continue
    if (element.type === 'wipeout' || element.type === 'image') {
      notes.push({ id: element.id, reason: 'left-out' })
      continue
    }
    const layer = (element.layerId != null && layerNames.get(element.layerId)) || '0'
    if (lacks(element)) notes.push({ id: element.id, reason: 'annotation-left-out' })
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

/**
 * R12 allows only some characters in names, up to 31 of them; names are made unique. A name in other letters, such as
 * Korean, would be all underscores, so it is numbered by its place instead, with what can be kept after it.
 */
function nameLayers(document: EditorDocument): Map<string, string> {
  const names = new Map<string, string>()
  const taken = new Set(['0'])
  for (const [index, layer] of (document.layers ?? []).entries()) {
    const upper = layer.name.toUpperCase()
    const kept = upper.replace(/[^\x00-\x7F]+/g, ' ').trim().replace(/[^A-Z0-9$_-]+/g, '_')
    const foreign = /[^\x00-\x7F]/.test(upper)
    const base = (foreign ? `LAYER${index + 1}${kept ? `_${kept}` : ''}` : upper.replace(/[^A-Z0-9$_-]/g, '_')).slice(0, 31) || 'LAYER'
    let name = base
    for (let copy = 2; taken.has(name); copy += 1) name = `${base.slice(0, 27)}_${copy}`
    taken.add(name)
    names.set(layer.id, name)
  }
  return names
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
    // R12 has no text in lines: each line is a text of its own.
    const block = isTextBlock(element) ? layoutText(element) : null
    const lines = block ? block.lines : [element.text]
    lines.forEach((line, index) => {
      if (line.trim() === '') return
      const at = place({ x: block?.x ?? 0, y: element.style.fontSize + index * (block?.lineHeight ?? 0) })
      head(out, 'TEXT', look).point(at).pair(40, element.style.fontSize * CAP_HEIGHT).pair(1, text(line)).pair(50, -element.rotation)
      if (block && block.anchor !== 'start') out.pair(72, block.anchor === 'middle' ? 1 : 2).point(at, 11)
    })
    return
  }

  const look = { layer, color: colorIndex(element.style.stroke), lineType: LINE_TYPES[element.style.strokeStyle] ?? 'CONTINUOUS' }

  if (element.type === 'dimension') {
    writeDimension(out, element, look)
    return
  }
  if (element.type === 'point') {
    head(out, 'POINT', look).point(place({ x: 0, y: 0 }))
    return
  }
  // R12 has no endless lines.
  if (element.type === 'xline' || element.type === 'ray') {
    notes.push({ id: element.id, reason: 'left-out' })
    return
  }

  if (element.type === 'leader') {
    writeLeader(out, element, look)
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
  const [center, from, to] = arcToAngles(arc)
  head(out, 'ARC', look).point(center).pair(40, arc.radius).pair(50, from).pair(51, to)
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
  for (const [a, b, c] of arrows.flatMap((corners) => triangles(corners.map(place)))) {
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

/** R12 has no leader: its line, arrowhead and note are written as what they look like. */
function writeLeader(out: Writer, element: Extract<EditorElement, { type: 'leader' }>, look: Look) {
  const place = toCanvasPoint(element)
  const { path, arrow, branches, balloon, lines, textAt, textAngle, anchor, lineHeight } = getLeaderGeometry(element)
  for (const line of [{ path, arrow }, ...branches]) {
    line.path.slice(1).forEach((point, index) => head(out, 'LINE', look).point(place(line.path[index])).point(place(point), 11))
    for (const [a, b, c] of line.arrow ? triangles(line.arrow.map(place)) : []) {
      head(out, 'SOLID', { ...look, lineType: 'CONTINUOUS' }).point(a).point(b, 11).point(c, 12).point(c, 13)
    }
  }
  if (balloon) head(out, 'CIRCLE', look).point(place(balloon.center)).pair(40, balloon.radius)
  const radians = (textAngle * Math.PI) / 180
  const note = { ...look, lineType: 'CONTINUOUS', color: colorIndex(element.style.color) }
  lines.forEach((line, index) => {
    if (line.trim() === '') return
    const down = index * lineHeight
    const at = place({ x: textAt.x - down * Math.sin(radians), y: textAt.y + down * Math.cos(radians) })
    head(out, 'TEXT', note).point(at).pair(40, element.style.fontSize * CAP_HEIGHT).pair(1, text(line)).pair(50, -(textAngle + element.rotation))
    if (anchor !== 'start') out.pair(72, anchor === 'end' ? 2 : 1).point(at, 11)
  })
}
