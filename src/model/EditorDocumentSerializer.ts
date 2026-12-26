import { LAYOUT_LIMITS, LAYOUT_PAPERS, type Layout, type Viewport } from './Layout'
import type { DimensionStyleDefinition } from './DimensionStyles'
import { sum, tableProblem } from '../elements/TableElement'
import { getSpline, MOST_DEGREE, MOST_SPLINE_POINTS } from '../geometry/Spline'
import type { Camera } from './Camera'
import { createCamera } from './Camera'
import type { EditorDocument, LengthUnit } from './EditorDocument'
import {
  EDITOR_DOCUMENT_CONSTRUCTION_SCHEMA_VERSION,
  EDITOR_DOCUMENT_DRAFTING_SCHEMA_VERSION,
  EDITOR_DOCUMENT_LEADER_SCHEMA_VERSION,
  EDITOR_DOCUMENT_SCHEMA_VERSION,
  EDITOR_DOCUMENT_TABLE_SCHEMA_VERSION,
  EDITOR_DOCUMENT_LAYOUT_SCHEMA_VERSION,
  EDITOR_DOCUMENT_ANNOTATION_SCHEMA_VERSION,
  requiredSchemaVersion,
} from './EditorDocument'
import type { ImageElement, TableCell, SplineDefinition, AnchorSide, ByLayer, ElementBinding, EditorElement, Hatch, EditorElementType, DimensionElement, DimensionStyle, LineStyle, ShapeStyle, StrokeStyle, TextStyle } from './EditorElement'
import { findBlockCycle, type AttributeDefinition, type BlockDefinition } from './Block'
import type { EditorLayer } from './EditorLayer'
import type { ElementId } from './ElementId'
import { toElementId } from './ElementId'
import type { Vec2 } from '../geometry/Vec2'

export interface SerializedEditorDocument {
  schemaVersion: number
  elements: SerializedEditorElement[]
  selectedIds: string[]
  camera: Camera
  nextElementSeq: number
  units?: LengthUnit
  drawingScale?: number
  layers?: EditorLayer[]
  blocks?: BlockDefinition[]
  dimensionStyles?: DimensionStyleDefinition[]
  layouts?: Layout[]
}

const DOCUMENT_KEYS = new Set([
  'schemaVersion',
  'elements',
  'selectedIds',
  'camera',
  'nextElementSeq',
  'units',
  'drawingScale',
  'layers',
  'blocks',
  'dimensionStyles',
  'layouts',
])

type SerializedElementOf<T extends EditorElement> = Omit<T, 'id' | 'parentId'> & {
  id: string
  parentId: string | null
}

export type SerializedEditorElement = EditorElement extends infer T
  ? T extends EditorElement
    ? SerializedElementOf<T>
    : never
  : never

export function serializeEditorDocument(doc: EditorDocument): string {
  return JSON.stringify(toSerializedEditorDocument(doc))
}

export function toSerializedEditorDocument(doc: EditorDocument): SerializedEditorDocument {
  validateEditorDocument(doc)
  return toPlainDocument(doc)
}

export function deserializeEditorDocument(source: string): EditorDocument {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    throw new Error('EditorDocument JSON is invalid.')
  }

  return fromSerializedEditorDocument(parsed)
}

export function fromSerializedEditorDocument(value: unknown): EditorDocument {
  if (!isRecord(value)) {
    throw new Error('EditorDocument must be an object.')
  }

  const schemaVersion = readNumber(value, 'schemaVersion')
  // Version 2 only adds optional content, so version 1 documents need no conversion. A newer version is refused: this
  // version could not write it back without loss.
  if (!isKnownSchemaVersion(schemaVersion)) {
    throw new Error(`Unsupported EditorDocument schemaVersion: ${schemaVersion}`)
  }

  const rawElements = readArray(value, 'elements')
  const elements = rawElements.map(readElement)
  const ids = new Set<string>()
  for (const element of elements) {
    if (ids.has(element.id)) {
      throw new Error(`Duplicate element id: ${element.id}`)
    }
    ids.add(element.id)
  }

  const selectedIds = readArray(value, 'selectedIds').map((id) => toElementId(readStringValue(id, 'selectedIds[]')))
  for (const id of selectedIds) {
    if (!ids.has(id)) {
      throw new Error(`Selected element does not exist: ${id}`)
    }
  }

  const cameraValue = readRecord(value, 'camera')
  const nextElementSeq = readNumber(value, 'nextElementSeq')
  if (!Number.isInteger(nextElementSeq) || nextElementSeq < 0) {
    throw new Error('nextElementSeq must be a non-negative integer.')
  }

  const unknown = Object.entries(value).filter(([key]) => !DOCUMENT_KEYS.has(key))

  return {
    // In memory there is one format; the version to write is worked out from the content.
    schemaVersion: EDITOR_DOCUMENT_SCHEMA_VERSION,
    elements,
    selectedIds,
    camera: {
      ...cameraValue,
      ...createCamera({
        x: readNumber(cameraValue, 'x'),
        y: readNumber(cameraValue, 'y'),
        zoom: readNumber(cameraValue, 'zoom'),
      }),
    },
    nextElementSeq,
    ...(value.units == null ? null : { units: readUnits(value.units) }),
    ...(value.drawingScale == null ? null : { drawingScale: readDrawingScale(value) }),
    ...(value.layers == null ? null : { layers: readLayers(value) }),
    ...(value.blocks == null ? null : { blocks: readBlocks(value) }),
    ...(value.dimensionStyles == null ? null : { dimensionStyles: readDimensionStyles(value) }),
    ...(value.layouts == null ? null : { layouts: readLayouts(value, ids) }),
    ...(unknown.length === 0 ? null : { extra: Object.fromEntries(unknown) }),
  }
}

export function validateEditorDocument(doc: EditorDocument): void {
  fromSerializedEditorDocument(toPlainDocument(doc))
}

function toPlainDocument(doc: EditorDocument): SerializedEditorDocument {
  return {
    ...doc.extra,
    ...(doc.units === undefined ? null : { units: doc.units }),
    ...(doc.drawingScale === undefined ? null : { drawingScale: doc.drawingScale }),
    ...(doc.layers === undefined ? null : { layers: doc.layers.map((layer) => ({ ...layer })) }),
    ...(doc.blocks === undefined ? null : { blocks: doc.blocks.map((block) => ({ ...block })) }),
    ...(doc.dimensionStyles === undefined ? null : { dimensionStyles: doc.dimensionStyles.map((style) => ({ ...style })) }),
    ...(doc.layouts === undefined
      ? null
      : { layouts: doc.layouts.map((layout) => ({ ...layout, viewports: [...layout.viewports], elements: [...layout.elements] })) }),
    // An unknown version is passed on, for validation to refuse.
    schemaVersion: isKnownSchemaVersion(doc.schemaVersion) ? requiredSchemaVersion(doc) : doc.schemaVersion,
    elements: doc.elements.map((element) => ({
      ...element,
      id: element.id,
      parentId: element.parentId,
      // A definition the points no longer follow is not written back.
      ...(element.type === 'polyline' && element.spline && !getSpline(element) ? { spline: undefined } : null),
      // An insert that is not mirrored says nothing about it.
      ...(element.type === 'insert' && element.mirrored === false ? { mirrored: undefined } : null),
    })) as SerializedEditorElement[],
    selectedIds: doc.selectedIds.map((id) => id),
    camera: { ...doc.camera },
    nextElementSeq: doc.nextElementSeq,
  }
}

/** Attribute values may be empty; names may not. */
function readAttributes(record: Record<string, unknown>): Record<string, string> {
  const attributes = readRecord(record, 'attributes')
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value !== 'string') {
      throw new Error(`Attribute ${name} must be a string.`)
    }
  }
  return attributes as Record<string, string>
}

function readAttributeDefinitions(block: Record<string, unknown>): AttributeDefinition[] {
  const tags = new Set<string>()
  return readArray(block, 'attributeDefinitions').map((value) => {
    const definition = readRecordValue(value, 'attributeDefinitions[]')
    const tag = readString(definition, 'tag')
    if (tag === '' || tags.has(tag)) throw new Error(`Attribute tags must be given once each: ${tag}`)
    tags.add(tag)
    for (const key of ['prompt', 'default']) {
      if (definition[key] !== undefined && typeof definition[key] !== 'string') throw new Error(`${key} must be a string.`)
    }
    const fontSize = readNumber(definition, 'fontSize')
    if (!(fontSize > 0)) throw new Error('fontSize must be positive.')
    if (typeof definition.visible !== 'boolean') throw new Error('visible must be true or false.')
    return {
      ...definition,
      tag,
      at: readVec2(definition, 'at'),
      fontSize,
      ...(definition.rotation === undefined ? null : { rotation: readNumber(definition, 'rotation') }),
      visible: definition.visible,
    }
  })
}

function readBlocks(record: Record<string, unknown>): BlockDefinition[] {
  const ids = new Set<string>()
  const blocks = readArray(record, 'blocks').map((value) => {
    const block = readRecordValue(value, 'blocks[]')
    const id = readString(block, 'id')
    if (ids.has(id)) {
      throw new Error(`Duplicate block id: ${id}`)
    }
    ids.add(id)
    return {
      ...block,
      id,
      name: readString(block, 'name'),
      base: readVec2(block, 'base'),
      elements: readArray(block, 'elements').map(readElement),
      ...(block.attributeDefinitions === undefined ? null : { attributeDefinitions: readAttributeDefinitions(block) }),
    }
  })
  // A block that is not there is drawn as a placeholder; one that holds itself could never be drawn.
  const cycle = findBlockCycle(blocks)
  if (cycle !== null) {
    throw new Error(`Block holds itself or nests too deep: ${cycle}`)
  }
  return blocks
}

function isKnownSchemaVersion(version: number): boolean {
  return (
    version === EDITOR_DOCUMENT_SCHEMA_VERSION ||
    version === EDITOR_DOCUMENT_DRAFTING_SCHEMA_VERSION ||
    version === EDITOR_DOCUMENT_LEADER_SCHEMA_VERSION ||
    version === EDITOR_DOCUMENT_CONSTRUCTION_SCHEMA_VERSION ||
    version === EDITOR_DOCUMENT_TABLE_SCHEMA_VERSION ||
    version === EDITOR_DOCUMENT_ANNOTATION_SCHEMA_VERSION ||
    version === EDITOR_DOCUMENT_LAYOUT_SCHEMA_VERSION
  )
}

function readElement(value: unknown): EditorElement {
  const record = readRecordValue(value, 'elements[]')
  const type = readElementType(record)
  // Spread first, so fields this version does not know survive a read and write.
  const base = {
    ...record,
    ...readLayerFields(record),
    id: toElementId(readString(record, 'id')),
    type,
    x: readNumber(record, 'x'),
    y: readNumber(record, 'y'),
    width: readNonNegativeNumber(record, 'width'),
    height: readNonNegativeNumber(record, 'height'),
    rotation: readNumber(record, 'rotation'),
    opacity: readOpacity(record),
    parentId: readNullableElementId(record, 'parentId'),
    locked: readBoolean(record, 'locked'),
    hidden: readBoolean(record, 'hidden'),
    order: readNumber(record, 'order'),
  }

  switch (type) {
    case 'rectangle':
      return {
        ...base,
        type,
        cornerRadius: readNonNegativeNumber(record, 'cornerRadius'),
        style: readShapeStyle(record, 'style'),
      }
    case 'ellipse':
      return { ...base, type, style: readShapeStyle(record, 'style') }
    case 'polygon': {
      const points = readPoints(record, 'points')
      if (points.length < 3) {
        throw new Error('PolygonElement requires at least 3 points.')
      }
      return { ...base, type, points, closed: readBoolean(record, 'closed'), style: readShapeStyle(record, 'style') }
    }
    case 'line':
      return {
        ...base,
        type,
        start: readVec2(record, 'start'),
        end: readVec2(record, 'end'),
        style: readLineStyle(record, 'style'),
        startBinding: readNullableBinding(record, 'startBinding'),
        endBinding: readNullableBinding(record, 'endBinding'),
      }
    case 'freehand': {
      const points = readPoints(record, 'points')
      if (points.length < 1) {
        throw new Error('FreehandElement requires at least 1 point.')
      }
      return { ...base, type, points, style: readLineStyle(record, 'style') }
    }
    case 'text': {
      for (const key of ['wrapWidth', 'lineSpacing']) {
        if (record[key] !== undefined && !(readNumber(record, key) > 0)) throw new Error(`${key} must be positive.`)
      }
      if (record.align !== undefined && !['left', 'center', 'right'].includes(record.align as string)) {
        throw new Error(`Unsupported text align: ${String(record.align)}`)
      }
      return { ...base, type, text: readString(record, 'text'), style: readTextStyle(record, 'style') }
    }
    case 'dimension': {
      const kind = readDimensionKind(record)
      return {
        ...base,
        type,
        kind,
        ...(kind === 'linear' || kind === 'ordinate' ? { axis: readDimensionAxis(record) } : null),
        ...(kind === 'angular' || kind === 'ordinate' ? { vertex: readVec2(record, 'vertex') } : null),
        from: readVec2(record, 'from'),
        to: readVec2(record, 'to'),
        offset: readNumber(record, 'offset'),
        ...(record.text === undefined ? null : { text: readString(record, 'text') }),
        ...(record.precision === undefined ? null : { precision: readNonNegativeNumber(record, 'precision') }),
        ...(record.anchors === undefined ? null : { anchors: readAnchors(record) }),
        style: readDimensionStyle(record, 'style'),
      }
    }
    case 'polyline': {
      const points = readPoints(record, 'points')
      if (points.length < 2) {
        throw new Error('PolylineElement requires at least 2 points.')
      }
      for (const point of points as unknown as Record<string, unknown>[]) {
        if (point.bulge !== undefined) readNumber(point, 'bulge')
      }
      return {
        ...base,
        type,
        points,
        closed: readBoolean(record, 'closed'),
        style: readShapeStyle(record, 'style'),
        ...(record.spline === undefined ? null : { spline: readSpline(record) }),
      }
    }
    case 'insert': {
      const scale = readNumber(record, 'scale')
      if (scale <= 0) {
        throw new Error('Insert scale must be positive.')
      }
      const { mirrored: _, ...rest } = base as typeof base & { mirrored?: unknown }
      return {
        ...rest,
        type,
        blockId: readString(record, 'blockId'),
        scale,
        // Written only when true.
        ...(record.mirrored !== undefined && readBoolean(record, 'mirrored') ? { mirrored: true } : null),
        ...(record.attributes === undefined ? null : { attributes: readAttributes(record) }),
      }
    }
    case 'leader': {
      if (record.arrow !== undefined && record.arrow !== 'arrow' && record.arrow !== 'none') {
        throw new Error(`Unsupported leader arrow: ${String(record.arrow)}`)
      }
      const points = readPoints(record, 'points')
      if (points.length < 2) throw new Error('A leader needs at least two points.')
      const branches =
        record.branches === undefined
          ? undefined
          : readArray(record, 'branches').map((branch) => {
              const tips = readPoints({ branch }, 'branch')
              if (tips.length < 1) throw new Error('A leader’s further line needs a point.')
              return tips
            })
      if (record.frame !== undefined && record.frame !== 'circle') throw new Error(`Unsupported leader frame: ${String(record.frame)}`)
      return {
        ...base,
        type,
        points,
        ...(branches === undefined ? null : { branches }),
        ...(record.text === undefined ? null : { text: readString(record, 'text') }),
        ...(record.arrow === undefined ? null : { arrow: record.arrow as 'arrow' | 'none' }),
        ...(record.frame === undefined ? null : { frame: 'circle' as const }),
        style: readDimensionStyle(record, 'style'),
      }
    }
    case 'wipeout': {
      const points = readPoints(record, 'points')
      if (points.length < 3) throw new Error('A wipeout needs at least 3 points.')
      return { ...base, type, points, ...(record.frame === undefined ? null : { frame: readBoolean(record, 'frame') }), style: readLineStyle(record, 'style') }
    }
    case 'image': {
      const source = readRecord(record, 'source')
      const pixels = readRecord(record, 'pixels')
      if (readString(source, 'id') === '') throw new Error('An image needs its file’s id.')
      readString(source, 'name')
      if (source.page !== undefined) {
        const page = readNumber(source, 'page')
        if (!(Number.isInteger(page) && page >= 1)) throw new Error('page must be a whole number from 1.')
      }
      for (const key of ['width', 'height']) if (!(readNumber(pixels, key) > 0)) throw new Error(`pixels.${key} must be positive.`)
      return { ...base, type, source: source as unknown as ImageElement['source'], pixels: pixels as unknown as ImageElement['pixels'], style: readLineStyle(record, 'style') }
    }
    case 'point':
      return { ...base, type, style: readLineStyle(record, 'style') }
    case 'xline':
    case 'ray': {
      const points = readPoints(record, 'points')
      if (points.length !== 2 || (points[0].x === points[1].x && points[0].y === points[1].y)) {
        throw new Error('A construction line needs two different points.')
      }
      return { ...base, type, points, style: readLineStyle(record, 'style') }
    }
    case 'table': {
      const sizes = (key: string) => readArray(record, key).map((value) => readNumber({ value }, 'value'))
      const columns = sizes('columns')
      const rows = sizes('rows')
      const cells = readArray(record, 'cells').map((value) => ({ ...readRecordValue(value, 'cells[]') }) as unknown as TableCell)
      const problem = tableProblem(columns, rows, cells)
      if (problem) throw new Error(problem)
      const style = readRecord(record, 'style')
      return {
        ...base,
        type,
        // The box is what the columns and rows add up to, whatever a file says.
        width: sum(columns),
        height: sum(rows),
        columns,
        rows,
        cells,
        style: { ...readDimensionStyle(record, 'style'), ...(style.fill === undefined ? null : { fill: readString(style, 'fill') }) },
      }
    }
    case 'group':
      return { ...base, type, childIds: readArray(record, 'childIds').map((id) => toElementId(readStringValue(id, 'childIds[]'))) }
  }
}

function readElementType(record: Record<string, unknown>): EditorElementType {
  const type = readString(record, 'type')
  if (
    type === 'rectangle' ||
    type === 'ellipse' ||
    type === 'polygon' ||
    type === 'line' ||
    type === 'freehand' ||
    type === 'text' ||
    type === 'group' ||
    type === 'dimension' ||
    type === 'polyline' ||
    type === 'insert' ||
    type === 'leader' ||
    type === 'point' ||
    type === 'xline' ||
    type === 'ray' ||
    type === 'table' ||
    type === 'wipeout' ||
    type === 'image'
  ) {
    return type
  }
  throw new Error(`Unsupported element type: ${type}`)
}

function readShapeStyle(record: Record<string, unknown>, key: string): ShapeStyle {
  const style = readRecord(record, key)
  return {
    ...style,
    fill: readString(style, 'fill'),
    stroke: readString(style, 'stroke'),
    strokeWidth: readNonNegativeNumber(style, 'strokeWidth'),
    ...(style.lineWeight === undefined ? null : { lineWeight: readNonNegativeNumber(style, 'lineWeight') }),
    strokeStyle: readStrokeStyle(style),
    opacity: readOpacity(style),
    ...(style.hatch === undefined ? null : { hatch: readHatch(style) }),
  }
}

function readHatch(style: Record<string, unknown>): Hatch {
  const hatch = readRecord(style, 'hatch')
  const pattern = readString(hatch, 'pattern')
  if (pattern !== 'lines' && pattern !== 'cross') {
    throw new Error(`Unsupported hatch pattern: ${pattern}`)
  }
  const spacing = readNumber(hatch, 'spacing')
  if (spacing <= 0) {
    throw new Error('Hatch spacing must be positive.')
  }
  return {
    ...hatch,
    pattern,
    angle: readNumber(hatch, 'angle'),
    spacing,
    ...(hatch.color === undefined ? null : { color: readString(hatch, 'color') }),
  }
}

function readLineStyle(record: Record<string, unknown>, key: string): LineStyle {
  const style = readRecord(record, key)
  return {
    ...style,
    stroke: readString(style, 'stroke'),
    strokeWidth: readNonNegativeNumber(style, 'strokeWidth'),
    ...(style.lineWeight === undefined ? null : { lineWeight: readNonNegativeNumber(style, 'lineWeight') }),
    strokeStyle: readStrokeStyle(style),
    opacity: readOpacity(style),
    startArrow: readArrow(style, 'startArrow'),
    endArrow: readArrow(style, 'endArrow'),
  }
}

function readTextStyle(record: Record<string, unknown>, key: string): TextStyle {
  const style = readRecord(record, key)
  return {
    ...style,
    color: readString(style, 'color'),
    fontFamily: readString(style, 'fontFamily'),
    fontSize: readNonNegativeNumber(style, 'fontSize'),
    fontWeight: readNonNegativeNumber(style, 'fontWeight'),
    opacity: readOpacity(style),
  }
}

function readDimensionStyle(record: Record<string, unknown>, key: string): DimensionStyle {
  const style = readRecord(record, key)
  checkDimensionLooks(style)
  return {
    ...style,
    stroke: readString(style, 'stroke'),
    strokeWidth: readNonNegativeNumber(style, 'strokeWidth'),
    ...(style.lineWeight === undefined ? null : { lineWeight: readNonNegativeNumber(style, 'lineWeight') }),
    strokeStyle: readStrokeStyle(style),
    color: readString(style, 'color'),
    fontFamily: readString(style, 'fontFamily'),
    fontSize: readNonNegativeNumber(style, 'fontSize'),
    opacity: readOpacity(style),
  }
}

function readAnchors(record: Record<string, unknown>): NonNullable<DimensionElement['anchors']> {
  const anchors = readRecord(record, 'anchors')
  const read = (key: 'from' | 'to' | 'vertex') => {
    if (anchors[key] === undefined) return null
    const anchor = readRecord(anchors, key)
    return { [key]: { ...anchor, elementId: toElementId(readString(anchor, 'elementId')), grip: readString(anchor, 'grip') } }
  }
  return { ...anchors, ...read('from'), ...read('to'), ...read('vertex') }
}

function readSpline(record: Record<string, unknown>): SplineDefinition {
  const spline = readRecord(record, 'spline')
  const degree = readNumber(spline, 'degree')
  if (!Number.isInteger(degree) || degree < 1 || degree > MOST_DEGREE) throw new Error(`Unsupported spline degree: ${degree}`)
  const points = (key: 'fit' | 'control', least: number) => {
    if (spline[key] === undefined) return null
    const found = readPoints(spline, key)
    if (found.length < least || found.length > MOST_SPLINE_POINTS) throw new Error(`A spline cannot have ${found.length} ${key} points.`)
    return found
  }
  const numbers = (key: 'knots' | 'weights') =>
    spline[key] === undefined ? null : readArray(spline, key).map((value) => readNumber({ value }, 'value'))
  const fit = points('fit', 2)
  const control = points('control', degree + 1)
  const knots = numbers('knots')
  const weights = numbers('weights')
  if (!fit && !control) throw new Error('A spline needs fit or control points.')
  if (control && (knots?.length !== control.length + degree + 1 || knots.some((knot, index) => index > 0 && knot < knots[index - 1]))) {
    throw new Error('A spline needs one more knot than its control points and degree, none smaller than the one before.')
  }
  if (weights && (weights.length !== control?.length || weights.some((weight) => !(weight > 0)))) {
    throw new Error('A spline needs a weight above 0 for each control point, or none.')
  }
  return {
    ...spline,
    degree,
    ...(fit ? { fit } : null),
    ...(control ? { control, knots: knots! } : null),
    ...(weights ? { weights } : null),
  }
}

function readDimensionKind(record: Record<string, unknown>): DimensionElement['kind'] {
  const value = readString(record, 'kind')
  if (value === 'linear' || value === 'aligned' || value === 'radius' || value === 'angular' || value === 'diameter' || value === 'ordinate') return value
  throw new Error(`Unsupported dimension kind: ${value}`)
}

function readDimensionAxis(record: Record<string, unknown>): NonNullable<DimensionElement['axis']> {
  const value = readString(record, 'axis')
  if (value === 'horizontal' || value === 'vertical') return value
  throw new Error(`Unsupported dimension axis: ${value}`)
}

function readPoints(record: Record<string, unknown>, key: string): Vec2[] {
  return readArray(record, key).map((point) => readVec2Value(point, `${key}[]`))
}

function readVec2(record: Record<string, unknown>, key: string): Vec2 {
  return readVec2Value(record[key], key)
}

function readVec2Value(value: unknown, key: string): Vec2 {
  const record = readRecordValue(value, key)
  return { ...record, x: readNumber(record, 'x'), y: readNumber(record, 'y') }
}

function readStrokeStyle(record: Record<string, unknown>): StrokeStyle {
  return readStrokeStyleValue(readString(record, 'strokeStyle'), 'strokeStyle')
}

function readStrokeStyleValue(value: string, key: string): StrokeStyle {
  if (value === 'solid' || value === 'dashed' || value === 'dotted' || value === 'dashdot') return value
  throw new Error(`Unsupported ${key}: ${value}`)
}

function readArrow(record: Record<string, unknown>, key: string): 'none' | 'arrow' | undefined {
  const value = record[key]
  if (value == null) return undefined
  const text = readStringValue(value, key)
  if (text === 'none' || text === 'arrow') return text
  throw new Error(`Unsupported arrow value: ${text}`)
}

function readOpacity(record: Record<string, unknown>): number {
  const value = readNumber(record, 'opacity')
  if (value < 0 || value > 1) {
    throw new Error('opacity must be between 0 and 1.')
  }
  return value
}

function readNullableElementId(record: Record<string, unknown>, key: string): ElementId | null {
  const value = record[key]
  if (value == null) return null
  return toElementId(readStringValue(value, key))
}

function readNullableBinding(record: Record<string, unknown>, key: string): ElementBinding | null | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (value === null) return null
  const bindingRecord = readRecordValue(value, key)
  return {
    ...bindingRecord,
    elementId: toElementId(readString(bindingRecord, 'elementId')),
    anchor: readAnchorSide(bindingRecord, 'anchor'),
  }
}

function readAnchorSide(record: Record<string, unknown>, key: string): AnchorSide {
  const value = readString(record, key)
  if (value === 'top' || value === 'right' || value === 'bottom' || value === 'left') return value
  throw new Error(`Unsupported anchor side: ${value}`)
}

function readLayerFields(record: Record<string, unknown>): { layerId?: string | null; byLayer?: ByLayer } {
  const fields: { layerId?: string | null; byLayer?: ByLayer } = {}
  if (record.layerId !== undefined) {
    fields.layerId = record.layerId === null ? null : readString(record, 'layerId')
  }
  if (record.byLayer !== undefined) {
    const byLayer = readRecord(record, 'byLayer')
    for (const key of ['color', 'lineType', 'lineWeight']) {
      if (byLayer[key] !== undefined) readBoolean(byLayer, key)
    }
    fields.byLayer = byLayer as ByLayer
  }
  return fields
}

function readUnits(value: unknown): LengthUnit {
  if (value === 'mm' || value === 'cm' || value === 'm' || value === 'in' || value === 'ft') return value
  throw new Error(`Unsupported units: ${String(value)}`)
}

function readDrawingScale(record: Record<string, unknown>): number {
  const value = readNumber(record, 'drawingScale')
  if (value <= 0) {
    throw new Error('drawingScale must be positive.')
  }
  return value
}

function readLayers(record: Record<string, unknown>): EditorLayer[] {
  const ids = new Set<string>()
  return readArray(record, 'layers').map((value) => {
    const layer = readRecordValue(value, 'layers[]')
    const id = readString(layer, 'id')
    if (ids.has(id)) {
      throw new Error(`Duplicate layer id: ${id}`)
    }
    ids.add(id)
    return {
      ...layer,
      id,
      name: readString(layer, 'name'),
      visible: readBoolean(layer, 'visible'),
      locked: readBoolean(layer, 'locked'),
      ...(layer.color === undefined ? null : { color: readString(layer, 'color') }),
      ...(layer.lineType === undefined ? null : { lineType: readStrokeStyleValue(readString(layer, 'lineType'), 'lineType') }),
      ...(layer.lineWeight === undefined ? null : { lineWeight: readNonNegativeNumber(layer, 'lineWeight') }),
    }
  })
}

const DIMENSION_LENGTHS = ['arrowSize', 'extensionOffset', 'extensionBeyond', 'textGap', 'baselineSpacing'] as const

/** What a dimension style adds to an element's look or says itself: lengths of 0 or more and a kind of arrowhead. */
function checkDimensionLooks(record: Record<string, unknown>) {
  for (const key of DIMENSION_LENGTHS) if (record[key] !== undefined) readNonNegativeNumber(record, key)
  if (record.arrow !== undefined && !['arrow', 'tick', 'dot', 'none'].includes(record.arrow as string)) {
    throw new Error(`Unsupported arrow value: ${String(record.arrow)}`)
  }
  if (record.factor !== undefined && !(readNumber(record, 'factor') > 0)) throw new Error('factor must be positive.')
  for (const key of ['prefix', 'suffix']) if (record[key] !== undefined) readString(record, key)
  if (record.tolerance !== undefined) {
    const tolerance = readRecord(record, 'tolerance')
    for (const key of ['upper', 'lower']) readNonNegativeNumber(tolerance, key)
    if (tolerance.limits !== undefined) readBoolean(tolerance, 'limits')
    if (tolerance.precision !== undefined) readNonNegativeNumber(tolerance, 'precision')
  }
}

function readDimensionStyles(record: Record<string, unknown>): DimensionStyleDefinition[] {
  const ids = new Set<string>()
  return readArray(record, 'dimensionStyles').map((value) => {
    const style = readRecordValue(value, 'dimensionStyles[]')
    const id = readString(style, 'id')
    if (ids.has(id)) throw new Error(`Duplicate dimension style id: ${id}`)
    ids.add(id)
    if (!(readNumber(style, 'textHeight') > 0)) throw new Error('textHeight must be positive.')
    checkDimensionLooks(style)
    if (style.precision !== undefined) readNonNegativeNumber(style, 'precision')
    for (const key of ['color', 'textColor']) if (style[key] !== undefined) readString(style, key)
    return { ...style, id, name: readString(style, 'name') } as DimensionStyleDefinition
  })
}

/** `taken` holds the ids of the model's elements: those of the layouts are numbered with them. */
function readLayouts(record: Record<string, unknown>, taken: ReadonlySet<string>): Layout[] {
  const ids = new Set<string>()
  const elementIds = new Set(taken)
  const layouts = readArray(record, 'layouts')
  if (layouts.length > LAYOUT_LIMITS.layouts) throw new Error(`Too many layouts: ${layouts.length}`)
  return layouts.map((value) => {
    const layout = readRecordValue(value, 'layouts[]')
    const id = readString(layout, 'id')
    if (ids.has(id)) throw new Error(`Duplicate layout id: ${id}`)
    ids.add(id)
    const viewports = readArray(layout, 'viewports')
    if (viewports.length > LAYOUT_LIMITS.viewports) throw new Error(`Too many viewports: ${viewports.length}`)
    const elements = readArray(layout, 'elements').map(readElement)
    for (const element of elements) {
      if (elementIds.has(element.id)) throw new Error(`Duplicate element id: ${element.id}`)
      elementIds.add(element.id)
    }
    const viewportIds = new Set<string>()
    return {
      ...layout,
      id,
      name: readString(layout, 'name'),
      paper: readPaper(layout.paper),
      landscape: readBoolean(layout, 'landscape'),
      viewports: viewports.map((entry) => {
        const viewport = readViewport(entry)
        if (viewportIds.has(viewport.id)) throw new Error(`Duplicate viewport id: ${viewport.id}`)
        viewportIds.add(viewport.id)
        return viewport
      }),
      elements,
    }
  })
}

function readPaper(value: unknown): Layout['paper'] {
  if (typeof value === 'string') {
    if (Object.prototype.hasOwnProperty.call(LAYOUT_PAPERS, value)) return value as keyof typeof LAYOUT_PAPERS
    throw new Error(`Unsupported paper: ${value}`)
  }
  const size = readRecordValue(value, 'paper')
  return { ...size, width: readPositiveNumber(size, 'width'), height: readPositiveNumber(size, 'height') }
}

function readViewport(value: unknown): Viewport {
  const viewport = readRecordValue(value, 'viewports[]')
  const center = readRecord(viewport, 'center')
  return {
    ...viewport,
    id: readString(viewport, 'id'),
    x: readNumber(viewport, 'x'),
    y: readNumber(viewport, 'y'),
    width: readPositiveNumber(viewport, 'width'),
    height: readPositiveNumber(viewport, 'height'),
    center: { x: readNumber(center, 'x'), y: readNumber(center, 'y') },
    scale: readPositiveNumber(viewport, 'scale'),
    ...(viewport.hiddenLayerIds === undefined
      ? null
      : { hiddenLayerIds: readArray(viewport, 'hiddenLayerIds').map((id) => readStringValue(id, 'hiddenLayerIds[]')) }),
    ...(viewport.locked === undefined ? null : { locked: readBoolean(viewport, 'locked') }),
  }
}

function readPositiveNumber(record: Record<string, unknown>, key: string): number {
  const value = readNumber(record, key)
  if (!(value > 0)) throw new Error(`${key} must be positive.`)
  return value
}

function readNonNegativeNumber(record: Record<string, unknown>, key: string): number {
  const value = readNumber(record, key)
  if (value < 0) {
    throw new Error(`${key} must be non-negative.`)
  }
  return value
}

function readNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${key} must be a finite number.`)
  }
  return value
}

function readString(record: Record<string, unknown>, key: string): string {
  return readStringValue(record[key], key)
}

function readStringValue(value: unknown, key: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} must be a non-empty string.`)
  }
  return value
}

function readBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key]
  if (typeof value !== 'boolean') {
    throw new Error(`${key} must be boolean.`)
  }
  return value
}

function readArray(record: Record<string, unknown>, key: string): unknown[] {
  const value = record[key]
  if (!Array.isArray(value)) {
    throw new Error(`${key} must be an array.`)
  }
  return value
}

function readRecord(record: Record<string, unknown>, key: string): Record<string, unknown> {
  return readRecordValue(record[key], key)
}

function readRecordValue(value: unknown, key: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${key} must be an object.`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
