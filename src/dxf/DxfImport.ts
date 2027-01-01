import type { Tolerance } from '../model/EditorElement'
import { ellipseArcVertices } from '../geometry/EllipseArc'
import type { DimensionStyleDefinition } from '../model/DimensionStyles'
import { createTableElement, tableProblem } from '../elements/TableElement'
import { blockShows, readAcadTable, tableFromXdata } from './DxfTable'
import { createSplineElement } from '../elements/PolylineElement'
import { toLocalPoint } from '../geometry/HitTest'
import { createConstructionLine, createPointElement } from '../elements/ConstructionElements'
import { createWipeoutElement } from '../elements/WipeoutElement'
import { createImageElement } from '../elements/ImageElement'
import { createEllipseElement } from '../elements/EllipseElement'
import { createLeaderElement } from '../elements/LeaderElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createTextElement } from '../elements/TextElement'
import { CAP_TOP, layoutText, placeByPoint } from '../elements/TextLayout'
import { DEFAULT_TEXT_STYLE } from '../model/EditorElement'
import { createDimensionElement } from '../elements/DimensionElement'
import { rotateElementsAbout } from '../edit/Transforms'
import { dimensionText, formatDimensionValue, getDimensionGeometry, toleranceWords } from '../geometry/Dimension'
import { crossLines } from '../geometry/Unbounded'
import type { PolylineVertex } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import { createBlock, createInsertElement, MAX_BLOCK_DEPTH, type AttributeDefinition, type BlockDefinition } from '../model/Block'
import { createEmptyEditorDocument, type EditorDocument, type LengthUnit } from '../model/EditorDocument'
import type { SplineDefinition, ByLayer, EditorElement, StrokeStyle, LeaderElement } from '../model/EditorElement'
import { createLayer, type EditorLayer } from '../model/EditorLayer'
import { createElementId, type ElementId } from '../model/ElementId'
import { APP_ID } from './DxfModernExport'
import { layoutOf, readSheets } from './DxfLayoutImport'
import { LAYOUT_LIMITS } from '../model/Layout'
import { interpolateSpline, MOST_SPLINE_POINTS, sampleSpline, splinePoints } from '../geometry/Spline'

export interface DxfImportLimits {
  /** Length of the file's text. */
  characters?: number
  /** Entities, those inside blocks and every placing of them included. */
  entities?: number
  /**
   * Read the file's paper layouts into `layouts`. A drawing with layouts is schemaVersion 6, so a host asks only where
   * it can keep one; without this, paper space is left out.
   */
  layouts?: boolean
}

export interface DxfImportResult {
  document: EditorDocument
  /** Size of the block definitions as JSON, in UTF-8 bytes, for a host that limits it. */
  blockBytes: number
  /** What was not read, counted by DXF entity type. */
  skipped: Record<string, number>
  /**
   * What was read but only nearly: curves as straight pieces, hatches without their holes, dimensions that the file wrote
   * differently.
   */
  approximated: Record<string, number>
}

interface DimensionSettings {
  /** Text height times the dimension scale. */
  height: number
  /** Multiplies what is measured before it is written. */
  factor: number
  /** Before and after it (DIMPOST). */
  prefix?: string
  suffix?: string
  precision?: number
  tolerance?: Tolerance
}

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
const DEFAULT_LIMITS = { characters: 30_000_000, entities: 50_000 }
/** The height of a capital letter as a share of the font size; DXF sizes text by it. */
const CAP_HEIGHT = 0.72

interface Group {
  code: number
  value: string
}

interface Entity {
  type: string
  groups: Group[]
  /** VERTEX entities of a POLYLINE, ATTRIB entities of an INSERT. */
  children: Entity[]
}

interface DxfBlock {
  base: Vec2
  entities: Entity[]
}

/**
 * Why a file could not be read, with a message for each as a template: `{name}` is filled from the error's `params`.
 */
export const DXF_ERRORS = Object.freeze({
  'file-too-large': 'The file is too large.',
  'too-large': 'DXF file is too large: more than {limit} characters.',
  'too-many-entities': 'DXF drawing has more than {limit} entities.',
  binary: 'Binary DXF is not supported; save the drawing as ASCII DXF.',
  'not-dxf': 'Not a DXF file, or a broken one: line {line}.',
  'cut-short': 'DXF file is cut short: it has no end.',
  'no-sections': 'DXF file has no sections.',
  'unnamed-section': 'DXF section has no name.',
  'bad-number': 'DXF file has a value that is not a usable number: {value}',
  'broken-hatch': 'DXF hatch boundary is broken.',
})

export type DxfErrorCode = keyof typeof DXF_ERRORS

export function formatDxfError(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match))
}

/** What `fromDxf` throws: tell it apart by `code`, not by the English of `message`. */
export class DxfError extends Error {
  readonly code: DxfErrorCode
  readonly params: Readonly<Record<string, string | number>>

  constructor(code: DxfErrorCode, params: Readonly<Record<string, string | number>> = {}) {
    super(formatDxfError(DXF_ERRORS[code], params))
    this.name = 'DxfError'
    this.code = code
    this.params = params
  }
}

/**
 * Reads an ASCII DXF drawing: lines, circles, arcs, full ellipses, polylines, text, blocks and their inserts, layers and
 * units. DXF's y axis points up, so it is flipped. Throws for a file that is not DXF, is cut short or is over the limits.
 */
export function fromDxf(source: string, limits: DxfImportLimits = {}): DxfImportResult {
  const most = { ...DEFAULT_LIMITS, ...limits }
  if (source.length > most.characters) {
    throw new DxfError('too-large', { limit: most.characters })
  }
  if (source.startsWith('AutoCAD Binary DXF')) {
    throw new DxfError('binary')
  }
  const sections = readSections(readGroups(source))
  const skipped: Record<string, number> = {}
  const skip = (type: string) => {
    skipped[type] = (skipped[type] ?? 0) + 1
  }

  const approximated: Record<string, number> = {}
  const approximate = (type: string) => {
    approximated[type] = (approximated[type] ?? 0) + 1
  }

  // Arrowheads are blocks, named by the handles of their records.
  const blockRecords = new Map(
    (sections.TABLES ?? [])
      .filter((entry) => entry.type === 'BLOCK_RECORD')
      .map((entry) => [(first(entry, 5) ?? '').trim().toUpperCase(), (first(entry, 2) ?? '').trim()]),
  )
  const blockOf = (value: string) => {
    const handle = value.trim().toUpperCase()
    return blockRecords.get(handle) ?? (handle === '0' ? '' : value.trim())
  }
  const dimensionStyles = readDimensionStyles(sections.HEADER ?? [], sections.TABLES ?? [], blockOf)
  const units = readUnits(sections.HEADER ?? [])
  // The named styles the dimensions and leaders use become styles of the drawing. `Standard` is what files have anyway.
  const usedStyles = new Set(
    [...(sections.ENTITIES ?? []), ...(sections.BLOCKS ?? [])]
      .filter((entity) => entity.type === 'DIMENSION' || entity.type === 'LEADER')
      .map((entity) => (first(entity, 3) ?? '').toUpperCase())
      .filter((name) => name !== 'STANDARD' && name !== '' && dimensionStyles.has(name)),
  )
  // Where they agree on a scale, it is the drawing's.
  const scales = new Set([...usedStyles].map((name) => dimensionStyles.get(name)!.scale))
  const [scale] = scales
  const drawingScale = scales.size === 1 && scale > 0 && scale !== 1 ? scale : undefined
  const millimetres = units ? MILLIMETRES[units] : 25.4 / 96
  const ofDimensions = new Set(
    [...(sections.ENTITIES ?? []), ...(sections.BLOCKS ?? [])]
      .filter((entity) => entity.type === 'DIMENSION')
      .map((entity) => (first(entity, 3) ?? '').toUpperCase()),
  )
  const madeStyles = new Map(
    [...usedStyles].map((name, index) => {
      const values = dimensionStyles.get(name)!
      // Paper millimetres for one unit of the style's variables.
      const unit = (values.scale > 0 ? values.scale : 1) / (drawingScale ?? 1) * millimetres
      const color = (own: string | undefined, index: number | undefined) =>
        own ?? (index !== undefined && index >= 1 && index <= 255 ? indexedColor(index) : undefined)
      const [stroke, textColor] = [color(values.color, values.clrd), color(values.textColor, values.clrt)]
      const definition: DimensionStyleDefinition = {
        id: `dimstyle-${index + 1}`,
        name: values.name || name,
        textHeight: (values.txt > 0 ? values.txt : 2.5) * unit,
        ...beyondUsual(values, unit, !ofDimensions.has(name)),
        ...(values.dec !== undefined && values.dec >= 0 ? { precision: Math.min(8, Math.round(values.dec)) } : null),
        ...(values.lfac > 0 && values.lfac !== 1 ? { factor: values.lfac } : null),
        ...wordingOf(values.post),
        ...(typeof toleranceOf(values) === 'object' ? { tolerance: toleranceOf(values) as Tolerance } : null),
        ...(stroke ? { color: stroke } : null),
        ...(textColor ? { textColor } : null),
      }
      return [name, definition] as const
    }),
  )

  /** A dimension or leader read, in its file's style, with what the file sets on it alone. */
  function styled<T extends EditorElement>(made: T, entity: Entity): T {
    if (made.type !== 'dimension' && made.type !== 'leader') return made
    const name = (first(entity, 3) ?? '').toUpperCase()
    const definition = madeStyles.get(name)
    const values = { ...(dimensionStyles.get(name) ?? dimensionStyles.get('')!), ...ownDimensionStyle(entity, blockOf) }
    const leader = made.type === 'leader'
    const { arrow, other } = headOf(values, leader)
    if (other) approximate(`${entity.type} (arrowhead)`)
    if (!leader && toleranceOf(values) === 'below') approximate(`${entity.type} (tolerance below 0)`)
    const looks = beyondUsual(values, values.scale > 0 ? values.scale : 1, leader)
    if (!definition) {
      // Without a style of the drawing's own, only the arrowhead is taken over.
      if (arrow === 'arrow') return made
      return { ...made, style: { ...made.style, arrow, ...(looks.arrowSize === undefined ? null : { arrowSize: looks.arrowSize }) } }
    }
    return {
      ...made,
      styleId: definition.id,
      style: {
        ...made.style,
        ...looks,
        ...(definition.color ? { stroke: definition.color } : null),
        ...(definition.textColor ? { color: definition.textColor } : null),
      },
    }
  }
  const layers = readLayers(sections.TABLES ?? [])
  const layerIds = new Map(layers.map((layer) => [layer.name.toUpperCase(), layer]))
  const blockSources = readBlocks(sections.BLOCKS ?? [])
  const blocks: BlockDefinition[] = []
  const built = new Map<string, BlockDefinition | null>()
  let budget = most.entities
  let sequence = 0
  const nextId = () => createElementId((sequence += 1), 'dxf')

  const spend = (count: number) => {
    budget -= count
    if (budget < 0) {
      throw new DxfError('too-many-entities', { limit: most.entities })
    }
  }
  /** How many elements one placing of each block draws, to hold the limit against blocks in blocks. */
  const weights = new Map<string, number>()

  // Whether wipeouts show their outlines is said once for the drawing; they do where it says nothing.
  const wipeoutVariables = (sections.OBJECTS ?? []).find((entity) => entity.type === 'WIPEOUTVARIABLES')
  const wipeoutFrame = !wipeoutVariables || numberOf(wipeoutVariables, 70, 1) !== 0

  /** The file definitions of pictures, by their handles. */
  const imageDefinitions = new Map(
    (sections.OBJECTS ?? []).filter((entity) => entity.type === 'IMAGEDEF').map((entity) => [(first(entity, 5) ?? '').trim().toUpperCase(), entity]),
  )

  /**
   * IMAGE, as an underlay that is still without its file: a DXF holds only the name. Null where it says no picture. Its
   * two sides need not stand square in the file; here the box takes the lower one's direction and length, and the other's
   * length.
   */
  function readImageElement(entity: Entity, common: { order: number; layerId?: string; byLayer?: ByLayer }, style: LineStyle): ImageElement | null {
    const definition = imageDefinitions.get((first(entity, 340) ?? '').trim().toUpperCase())
    const size = (code: number) => {
      const own = numberOf(entity, code, 0)
      return own > 0 ? own : definition ? numberOf(definition, code - 3, 0) : 0
    }
    const pixels = { width: size(13), height: size(23) }
    const right = { x: numberOf(entity, 11, 0) * pixels.width, y: numberOf(entity, 21, 0) * pixels.width }
    const up = { x: numberOf(entity, 12, 0) * pixels.height, y: numberOf(entity, 22, 0) * pixels.height }
    const width = Math.hypot(right.x, right.y)
    const height = Math.hypot(up.x, up.y)
    if (!(pixels.width > 0 && pixels.height > 0 && width > 0 && height > 0)) return null
    const turn = (right.x * up.x + right.y * up.y) / (width * height)
    if (Math.abs(turn) > 1e-6) approximate('IMAGE (skewed)')
    if (right.x * up.y - right.y * up.x < 0) approximate('IMAGE (mirrored)')
    // Cut to less than the whole picture.
    const cut = all(entity, 14).map((value, index) => ({ x: toNumber(value), y: toNumber(all(entity, 24)[index] ?? '0') }))
    const whole = cut.length === 2 && cut[0].x <= -0.5 && cut[0].y <= -0.5 && cut[1].x >= pixels.width - 0.5 && cut[1].y >= pixels.height - 0.5
    if (numberOf(entity, 280, 0) !== 0 && cut.length > 0 && !whole) approximate('IMAGE (clipped)')
    const center = { x: numberOf(entity, 10, 0) + (right.x + up.x) / 2, y: -(numberOf(entity, 20, 0) + (right.y + up.y) / 2) }
    const rotation = (-Math.atan2(right.y, right.x) * 180) / Math.PI + 0
    // The name alone: a folder of the machine that wrote the file means nothing here.
    const name = plainText((definition ? (first(definition, 1) ?? '') : '').split(/[\\/]/).pop() ?? '').trim() || 'image'
    const fade = Math.min(100, Math.max(0, numberOf(entity, 283, 0)))
    approximate('IMAGE (file not included)')
    const made = createImageElement({
      ...common,
      id: nextId(),
      source: { id: `dxf:${name}`, name },
      pixels,
      x: center.x - width / 2,
      y: center.y - height / 2,
      width,
      rotation,
      opacity: 1 - fade / 100,
      style,
    })
    return { ...made, y: center.y - height / 2, height }
  }

  const convert = (entities: readonly Entity[], depth: number): EditorElement[] => {
    const elements: EditorElement[] = []
    /** Elements by their handle, and the hatches that fill one of them. */
    const byHandle = new Map<string, number>()
    const fills: { entity: Entity; outline: string; at: number }[] = []
    const notes = annotationsOf(entities)
    const taken = new Set(notes.values())
    const parts = leaderParts(entities)
    for (const entity of entities) {
      spend(1)
      // A leader's note, its further lines and its balloon's circle are read with the leader.
      if (taken.has(entity) || parts.taken.has(entity)) continue
      const outline = entity.type === 'HATCH' ? tiedTo(entity) : null
      if (outline) {
        fills.push({ entity, outline, at: elements.length })
        continue
      }
      let made: EditorElement[]
      // One entity that cannot be made sense of does not stop the rest.
      try {
        made = convertEntity(entity, depth, elements.length + 1, notes.get(entity), parts.of.get(entity))
      } catch (error) {
        // A limit of the whole import; unlike a broken entity, it stops it.
        if (error instanceof DxfError && error.code === 'too-many-entities') throw error
        skip(`${entity.type} (broken)`)
        continue
      }
      const id = first(entity, 5)
      if (id && made.length === 1) byHandle.set(id.trim().toUpperCase(), elements.length)
      for (const element of made) elements.push({ ...element, order: elements.length + 1 })
    }
    // A hatch this editor wrote over a shape is that shape's own fill again; without the shape it is a hatch of its own.
    const added: { at: number; made: EditorElement[] }[] = []
    for (const { entity, outline, at } of fills) {
      const index = byHandle.get(outline)
      const shape = index === undefined ? undefined : elements[index]
      try {
        if (shape?.type === 'ellipse' || (shape?.type === 'polyline' && shape.closed)) {
          const look = readHatch(entity, looksOf(entity, layerOf(entity), depth).color)
          if (!look) continue
          const { color, ...lines } = look.pattern ?? { color: '' }
          // A hatch of the outline's own colour is left to follow it.
          // The pattern is told from the shape, so its turn is not counted twice.
          const hatch =
            'angle' in lines
              ? { ...lines, angle: lines.angle - shape.rotation + 0, ...(color === shape.style.stroke ? null : { color }) }
              : null
          elements[index!] = {
            ...shape,
            style: {
              ...shape.style,
              ...(look.fill !== 'none' ? { fill: look.fill } : null),
              ...(hatch ? { hatch } : null),
            },
          }
        } else {
          added.push({ at, made: convertEntity(entity, depth, at + 1) })
        }
      } catch (error) {
        if (error instanceof DxfError && error.code === 'too-many-entities') throw error
        skip(`${entity.type} (broken)`)
      }
    }
    for (const { at, made } of added.reverse()) elements.splice(at, 0, ...made)
    return elements.map((element, index) => ({ ...element, order: index + 1 }))
  }

  /** A block's ATTDEF entities; one without a tag or a height is counted as left out. */
  const readDefinitions = (entities: readonly Entity[]): AttributeDefinition[] => {
    const definitions: AttributeDefinition[] = []
    for (const entity of entities) {
      if (entity.type !== 'ATTDEF') continue
      try {
        const tag = plainText(first(entity, 2) ?? '')
        const height = numberOf(entity, 40, 0)
        if (!tag || !(height > 0) || definitions.some((other) => other.tag === tag)) {
          skip('ATTDEF')
          continue
        }
        // Text placed by another point than its start says so with a second one.
        const aligned = numberOf(entity, 72, 0) !== 0 || numberOf(entity, 74, 0) !== 0
        const prompt = plainText(first(entity, 3) ?? '')
        const value = plainText(first(entity, 1) ?? '')
        const rotation = -numberOf(entity, 50, 0) + 0
        definitions.push({
          tag,
          ...(prompt ? { prompt } : null),
          ...(value ? { default: value } : null),
          at: { x: numberOf(entity, aligned ? 11 : 10, 0) + 0, y: -numberOf(entity, aligned ? 21 : 20, 0) + 0 },
          fontSize: height / CAP_HEIGHT,
          ...(rotation ? { rotation } : null),
          visible: (numberOf(entity, 70, 0) & 1) === 0,
        })
      } catch (error) {
        if (!(error instanceof DxfError)) throw error
        skip('ATTDEF (broken)')
      }
    }
    return definitions
  }

  const buildBlock = (name: string, depth: number): BlockDefinition | null => {
    const key = name.toUpperCase()
    if (built.has(key)) return built.get(key)!
    const found = blockSources.get(key)
    if (!found || depth > MAX_BLOCK_DEPTH) return null
    // Marked as not ready, so that a block that holds itself finds nothing.
    built.set(key, null)
    const elements = convert(found.entities.filter((entity) => entity.type !== 'ATTDEF'), depth)
    const attributeDefinitions = readDefinitions(found.entities)
    if (elements.length === 0 && attributeDefinitions.length === 0) return null
    const block = createBlock(
      { id: `block-${blocks.length + 1}`, name: plainText(name), base: found.base, elements, attributeDefinitions },
      blocks,
    )
    blocks.push(block)
    built.set(key, block)
    weights.set(
      block.id,
      elements.reduce((sum, element) => sum + (element.type === 'insert' ? (weights.get(element.blockId) ?? 1) : 1), 0),
    )
    return block
  }

  function layerOf(entity: Entity): EditorLayer | undefined {
    // Names are compared as they read, not as the file escapes them.
    return layerIds.get(plainText(first(entity, 8) ?? '0').trim().toUpperCase())
  }

  function convertEntity(entity: Entity, depth: number, order: number, note?: Entity, branches: readonly Entity[] = []): EditorElement[] {
    const { type } = entity
    const layer = layerOf(entity)
    const style = looksOf(entity, layer, depth)
    const common = { order, ...(layer ? { layerId: layer.id } : null), ...(style.byLayer ? { byLayer: style.byLayer } : null) }
    const stroke = { stroke: style.color, strokeStyle: style.lineType, ...(style.lineWeight === undefined ? null : { lineWeight: style.lineWeight }) }
    // An extrusion pointing down means the entity was drawn mirrored: its x runs the other way.
    const flip = numberOf(entity, 230, 1) < 0 ? -1 : 1
    const point = (x = 10, y = 20): Vec2 => ({ x: flip * numberOf(entity, x, 0) + 0, y: -numberOf(entity, y, 0) + 0 })
    const polyline = (points: PolylineVertex[], closed: boolean): EditorElement[] =>
      points.length < 2
        ? (skip(type), [])
        : [createPolylineElement({ ...common, id: nextId(), points, closed, style: { ...stroke, fill: 'none' } })]

    switch (type) {
      case 'LINE': {
        // A line's points are in world coordinates, whatever the extrusion.
        const at = (x: number, y: number) => ({ x: numberOf(entity, x, 0) + 0, y: -numberOf(entity, y, 0) + 0 })
        return [createLineElement({ ...common, id: nextId(), start: at(10, 20), end: at(11, 21), style: stroke })]
      }
      case 'POINT': {
        // World coordinates, like a line's.
        const at = { x: numberOf(entity, 10, 0) + 0, y: -numberOf(entity, 20, 0) + 0 }
        return [createPointElement({ ...common, id: nextId(), at, style: stroke })]
      }
      case 'XLINE':
      case 'RAY': {
        const base = { x: numberOf(entity, 10, 0) + 0, y: -numberOf(entity, 20, 0) + 0 }
        const dx = numberOf(entity, 11, 0)
        const dy = -numberOf(entity, 21, 0)
        // A direction out of the plane leaves nothing to draw in it.
        const length = Math.hypot(dx, dy)
        if (!(length > 1e-9)) return skip(type), []
        const through = { x: base.x + (dx / length) * 100, y: base.y + (dy / length) * 100 }
        return [createConstructionLine({ ...common, id: nextId(), type: type === 'XLINE' ? 'xline' : 'ray', base, through, style: stroke })]
      }
      case 'CIRCLE': {
        const radius = numberOf(entity, 40, 0)
        if (!(radius > 0)) return skip(type), []
        const center = point()
        return [
          createEllipseElement({
            ...common, id: nextId(), x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2,
            style: { ...stroke, fill: 'none' },
          }),
        ]
      }
      case 'ARC': {
        const radius = numberOf(entity, 40, 0)
        const from = numberOf(entity, 50, 0)
        const sweep = ((((numberOf(entity, 51, 360) - from) % 360) + 360) % 360) || 360
        if (!(radius > 0)) return skip(type), []
        const center = point()
        const at = (degrees: number) => ({
          x: center.x + flip * radius * Math.cos((degrees * Math.PI) / 180),
          y: center.y - radius * Math.sin((degrees * Math.PI) / 180),
        })
        // Two halves, so that an arc close to a full turn keeps a sound bulge.
        const bulge = flip * Math.tan((sweep * Math.PI) / 180 / 8)
        return polyline([{ ...at(from), bulge }, { ...at(from + sweep / 2), bulge }, at(from + sweep)], false)
      }
      case 'ELLIPSE': {
        const start = numberOf(entity, 41, 0)
        const sweep = numberOf(entity, 42, 2 * Math.PI) - start
        const major = { x: numberOf(entity, 11, 0), y: -numberOf(entity, 21, 0) }
        const half = Math.hypot(major.x, major.y)
        const ratio = numberOf(entity, 40, 1)
        if (!(half > 0) || !(ratio > 0)) return skip(type), []
        // An ellipse's centre and axis are in world coordinates.
        const center = { x: numberOf(entity, 10, 0), y: -numberOf(entity, 20, 0) }
        if (Math.abs(sweep - 2 * Math.PI) > 1e-6) {
          // Part of an ellipse, run counterclockwise from the start as DXF does.
          const turn = ((sweep % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
          approximate('ELLIPSE (partial)')
          const points = ellipseArcVertices({
            center, along: { x: major.x / half, y: major.y / half }, half, other: half * ratio, from: start,
            sweep: turn > 0 ? turn : 2 * Math.PI,
          })
          return polyline(points, false)
        }
        return [
          createEllipseElement({
            ...common, id: nextId(), x: center.x - half, y: center.y - half * ratio, width: half * 2, height: half * ratio * 2,
            rotation: ((((Math.atan2(major.y, major.x) * 180) / Math.PI) % 180) + 180) % 180,
            style: { ...stroke, fill: 'none' },
          }),
        ]
      }
      case 'IMAGE': {
        const made = readImageElement(entity, common, stroke)
        return made ? [made] : (skip(type), [])
      }
      case 'WIPEOUT': {
        // Hiding all but the outline is not kept.
        if (numberOf(entity, 290, 0) === 1) return skip('WIPEOUT (inverted)'), []
        const corners = wipeoutCorners(entity)
        const [start] = corners
        const second = corners.find((corner) => corner.x !== start.x || corner.y !== start.y)
        const inside = second && corners.some((corner) => (second.x - start.x) * (corner.y - start.y) !== (second.y - start.y) * (corner.x - start.x))
        if (!inside) return skip(type), []
        return [createWipeoutElement({ ...common, id: nextId(), points: corners, frame: wipeoutFrame, style: stroke })]
      }
      case 'LWPOLYLINE': {
        const points: PolylineVertex[] = []
        for (const { code, value } of entity.groups) {
          if (code === 10) points.push({ x: flip * toNumber(value) + 0, y: 0 })
          else if (code === 20 && points.length) points[points.length - 1].y = -toNumber(value) + 0
          else if (code === 42 && points.length && toNumber(value) !== 0) points[points.length - 1].bulge = flip * toNumber(value)
        }
        return polyline(points, (numberOf(entity, 70, 0) & 1) !== 0)
      }
      case 'POLYLINE': {
        const flags = numberOf(entity, 70, 0)
        if (flags & (8 | 16 | 64)) return skip('POLYLINE (3D or mesh)'), []
        const points = entity.children.map((vertex): PolylineVertex => {
          const bulge = flip * numberOf(vertex, 42, 0)
          return { x: flip * numberOf(vertex, 10, 0) + 0, y: -numberOf(vertex, 20, 0) + 0, ...(bulge ? { bulge } : null) }
        })
        return polyline(points, (flags & 1) !== 0)
      }
      case 'SPLINE': {
        const closed = (numberOf(entity, 70, 0) & 1) !== 0
        const read = (x: number, y: number) => pairs(entity, x, y).map((point) => ({ x: point.x + 0, y: -point.y + 0 }))
        const controls = read(10, 20)
        const fit = read(11, 21)
        const found = readSpline(numberOf(entity, 71, 3), controls, all(entity, 40).map(toNumber), all(entity, 41).map(toNumber), fit, closed)
        if (!found) return skip(type), []
        // Control points and knots say the curve exactly; fit points alone leave its ends to us.
        if (!found.exact) approximate(type)
        return [
          createSplineElement({ ...common, id: nextId(), spline: found.spline, closed, style: { ...stroke, fill: 'none' } }),
        ]
      }
      case 'DIMENSION': {
        const made = readDimension(entity, {
          ...common,
          id: nextId(),
          settings: dimensionSettings(
            { ...(dimensionStyles.get((first(entity, 3) ?? '').toUpperCase()) ?? dimensionStyles.get('')!), ...ownDimensionStyle(entity, blockOf) },
          ),
          color: style.color,
        }, () => approximate('DIMENSION (tolerance on one line)'))
        if (!made) return skip(type), []
        // The dimension's own block holds what the drawing showed; a number that comes out otherwise is reported.
        const shown = blockSources
          .get((first(entity, 2) ?? '').toUpperCase())
          ?.entities.flatMap((part) =>
            part.type === 'MTEXT'
              ? plainMText([...all(part, 3), first(part, 1) ?? ''].join(''))
              : part.type === 'TEXT'
                ? [plainText(first(part, 1) ?? '')]
                : [],
          )
          .join(' ')
        if (shown?.trim() && made.type === 'dimension' && !sameText(shown, getDimensionGeometry(made).text)) {
          approximate('DIMENSION (text differs from the file)')
        }
        return [styled(made, entity)]
      }
      case 'HATCH': {
        const hatch = readHatch(entity, style.color)
        if (!hatch || hatch.paths.length === 0) return skip(type), []
        if (hatch.partial) approximate('HATCH (boundaries left out)')
        if (hatch.curved) approximate('HATCH (curves as straight pieces)')
        if (hatch.paths.length > 1) approximate('HATCH (holes filled)')
        return hatch.paths.map((points) =>
          createPolylineElement({
            ...common,
            id: nextId(),
            points: points.map(({ x, y, bulge }) => ({ x: flip * x + 0, y: -y + 0, ...(bulge ? { bulge: flip * bulge } : null) })),
            closed: true,
            // The outline is drawn by the lines of the drawing itself.
            style: { stroke: 'none', fill: hatch.fill, ...(hatch.pattern ? { hatch: { ...hatch.pattern, angle: flip * hatch.pattern.angle + 0 } } : null) },
          }),
        )
      }
      case 'TEXT':
      case 'MTEXT': {
        const height = numberOf(entity, 40, 0)
        if (!(height > 0)) return skip(type), []
        const fontSize = height / CAP_HEIGHT
        const lines =
          type === 'TEXT'
            ? [plainText(first(entity, 1) ?? '')]
            : plainMText([...all(entity, 3), first(entity, 1) ?? ''].join(''))
        const horizontal = type === 'TEXT' ? numberOf(entity, 72, 0) : (numberOf(entity, 71, 1) - 1) % 3
        const vertical = type === 'TEXT' ? numberOf(entity, 73, 0) : 0
        // Aligned text is placed by its second point; MTEXT by the top of its box.
        const anchor = type === 'TEXT' && (horizontal || vertical) ? point(11, 21) : point()
        // MTEXT may say its turn as a direction instead.
        const direction = type === 'MTEXT' && first(entity, 50) === undefined && first(entity, 11) !== undefined
        const rotation = direction
          ? (-flip * Math.atan2(numberOf(entity, 21, 0), numberOf(entity, 11, 1)) * 180) / Math.PI + 0
          : -flip * numberOf(entity, 50, 0)
        const width = type === 'MTEXT' ? numberOf(entity, 41, 0) : 0
        // Several lines, a width to keep to or lines standing centred or right: one text laid out in lines.
        if (type === 'MTEXT' && (lines.length > 1 || width > 0 || horizontal > 0)) {
          const words = lines.join('\n').replace(/\n+$/, '')
          if (words.trim() === '') return skip(`${type} (empty)`), []
          const spacing = numberOf(entity, 44, 1)
          const content = {
            text: words,
            style: { ...DEFAULT_TEXT_STYLE, color: style.color, fontSize },
            ...(width > 0 ? { wrapWidth: width } : null),
            ...(spacing > 0 && spacing !== 1 ? { lineSpacing: spacing } : null),
            ...(horizontal > 0 ? { align: horizontal === 1 ? ('center' as const) : ('right' as const) } : null),
          }
          const block = layoutText(content)
          const last = fontSize + (block.lines.length - 1) * block.lineHeight
          const attached = Math.floor((numberOf(entity, 71, 1) - 1) / 3)
          // By the top of the first capitals, the middle of the lines, or the last baseline.
          const y = attached === 0 ? fontSize * CAP_TOP : attached === 1 ? (fontSize * CAP_TOP + last) / 2 : last
          const box = { width: block.width, height: block.height, rotation }
          const corner = placeByPoint(box, { x: block.x, y }, anchor)
          return [
            {
              ...createTextElement({ ...common, id: nextId(), ...corner, ...box, text: words, style: content.style }),
              ...content,
            },
          ]
        }
        const row = type === 'MTEXT' ? Math.floor((numberOf(entity, 71, 1) - 1) / 3) : 0
        const block = lines.length * fontSize * 1.2
        const top =
          type === 'MTEXT'
            ? anchor.y - (row * block) / 2
            : anchor.y - fontSize + (vertical === 3 ? height : vertical === 2 ? height / 2 : 0)
        const texts = lines.flatMap((line, index) => {
          if (line.trim() === '') return []
          const width = Math.max(fontSize, Array.from(line).length * fontSize * 0.6)
          const shift = horizontal === 1 || horizontal === 4 ? width / 2 : horizontal === 2 ? width : 0
          // The box turns about its middle; keep the anchor where it was.
          const x = anchor.x - shift
          const y = top + index * fontSize * 1.2
          const boxHeight = fontSize * 1.3
          const radians = (rotation * Math.PI) / 180
          const dx = x + width / 2 - anchor.x
          const dy = y + boxHeight / 2 - anchor.y
          return [
            createTextElement({
              ...common,
              id: nextId(),
              x: anchor.x + dx * Math.cos(radians) - dy * Math.sin(radians) - width / 2,
              y: anchor.y + dx * Math.sin(radians) + dy * Math.cos(radians) - boxHeight / 2,
              width,
              height: boxHeight,
              rotation,
              text: line,
              style: { color: style.color, fontSize },
            }),
          ]
        })
        if (texts.length === 0) skip(`${type} (empty)`)
        return texts
      }
      case 'ACAD_TABLE': {
        const read = readAcadTable(entity, (value) => plainMText(value).join('\n'))
        if (read && !tableProblem(read.columns, read.rows, read.cells)) {
          // Text is sized as the drawing of the table has it, else by the rows.
          const shown = blockSources.get((first(entity, 2) ?? '').toUpperCase())?.entities.find((part) => part.type === 'MTEXT' || part.type === 'TEXT')
          const height = shown ? numberOf(shown, 40, 0) : 0
          const at = point()
          const rotation = (-Math.atan2(numberOf(entity, 21, 0), numberOf(entity, 11, 1)) * 180) / Math.PI + 0
          const made = createTableElement({
            ...common, id: nextId(), at, rotation, columns: read.columns, rows: read.rows, cells: read.cells,
            style: { stroke: style.color, color: style.color, fontSize: height > 0 ? height / CAP_HEIGHT : Math.min(...read.rows) / 1.6 },
          })
          if (read.left) approximate('ACAD_TABLE (partial)')
          approximate('ACAD_TABLE (styles)')
          return [{ ...made, ...placeByPoint({ width: made.width, height: made.height, rotation }, { x: 0, y: 0 }, at) }]
        }
        // Else what it shows: the block it names, as an insert.
        const block = buildBlock(first(entity, 2) ?? '', depth + 1)
        if (!block) return skip(type), []
        spend(weights.get(block.id) ?? 1)
        approximate('ACAD_TABLE (partial)')
        return [createInsertElement(block, { id: nextId(), at: point(), order, ...(layer ? { layerId: layer.id } : null) }, blocks)]
      }
      case 'INSERT': {
        const name = first(entity, 2) ?? ''
        const table = tableFromXdata(
          entity,
          { id: createElementId(0, 'dxf'), order, ...(layer ? { layerId: layer.id } : null), at: point(), rotation: -numberOf(entity, 50, 0) + 0 },
          APP_ID,
        )
        if (table) {
          const unchanged =
            [41, 42].every((code) => numberOf(entity, code, 1) === 1) && flip === 1 &&
            blockShows(blockSources.get(name.toUpperCase())?.entities ?? [], table, layers, (written) =>
              // The only table of a drawing is written as the block of this name.
              readBlocks(readSections(readGroups(written)).BLOCKS ?? []).get('FLOWMAT_TABLE_1')?.entities ?? [],
            )
          if (unchanged) return [{ ...table, id: nextId() }]
          // Changed by another program: what the file shows now is read, not what the definition said before.
          approximate('TABLE (text)')
        }
        const sx = numberOf(entity, 41, 1)
        const sy = numberOf(entity, 42, 1)
        // One size for both axes; their signs say whether it is mirrored or turned.
        if (sx === 0 || Math.abs(Math.abs(sx) - Math.abs(sy)) > 1e-9 * Math.abs(sx)) {
          return skip('INSERT (uneven scale)'), []
        }
        const block = buildBlock(name, depth + 1)
        if (!block) return skip('INSERT (no readable block)'), []
        spend(weights.get(block.id) ?? 1)
        const attributes = Object.fromEntries(
          entity.children.map((attribute) => [plainText(first(attribute, 2) ?? ''), plainText(first(attribute, 1) ?? '')]).filter(([tag]) => tag),
        )
        return [
          createInsertElement(
            block,
            {
              id: nextId(),
              at: point(),
              scale: Math.abs(sx),
              rotation: (-flip * numberOf(entity, 50, 0) + (sy < 0 ? 180 : 0) + 0) % 360,
              // One negative axis mirrors, and so does a downward extrusion; both together undo each other.
              mirrored: (sx < 0 !== sy < 0) !== flip < 0,
              order,
              ...(Object.keys(attributes).length ? { attributes } : null),
              ...(layer ? { layerId: layer.id } : null),
            },
            blocks,
          ),
        ]
      }
      case 'LEADER': {
        const points = pairs(entity, 10, 20).map(({ x, y }) => ({ x: x + 0, y: -y + 0 }))
        const settings = dimensionSettings(
          { ...(dimensionStyles.get((first(entity, 3) ?? '').toUpperCase()) ?? dimensionStyles.get('')!), ...ownDimensionStyle(entity, blockOf) },
        )
        const made = readLeader(points, note, {
          ...common,
          id: nextId(),
          arrow: numberOf(entity, 71, 1) !== 0,
          balloon: ownTag(entity)?.tag === 'BALLOON',
          fontSize: settings.height / CAP_HEIGHT,
          color: style.color,
          noteColor: note ? looksOf(note, layerOf(note), depth).color : style.color,
        })
        if (!made) return skip(type), []
        return [styled(withBranches(made, branches), entity)]
      }
      case 'MULTILEADER':
      case 'MLEADER': {
        const read = readMultileader(entity)
        const height = read.height > 0 ? read.height : 2.5
        const made = read.lines.flatMap((points, index) => {
          if (points.length < 2) return []
          // The words go with the first line only.
          const text = index === 0 && read.text.trim() !== '' ? { text: read.text } : null
          return [createLeaderElement({ ...common, id: nextId(), points, ...text, style: { ...stroke, color: style.color, fontSize: height / CAP_HEIGHT } })]
        })
        if (made.length === 0) return skip(type), []
        approximate('MULTILEADER (partial)')
        return made
      }
      default:
        return skip(type), []
    }
  }

  // What lies on a paper space does not belong in the model, so it is left out where there is a model to show. A file
  // drawn on paper alone is read as it is.
  const onPaper = (entity: Entity) => numberOf(entity, 67, 0) === 1
  // The window that shows the paper itself is in nearly every file and is nothing of the drawing's: it is not counted.
  const written = sections.ENTITIES ?? []
  const windows = written.filter((entity) => onPaper(entity) && entity.type === 'VIEWPORT')
  const paperItself = windows.find((entity) => numberOf(entity, 69, 0) === 1) ?? windows[0]
  const found = written.filter((entity) => entity !== paperItself)
  const model = found.filter((entity) => !onPaper(entity))
  // Layouts, where asked for: the first paper space is among the entities, each other one in a block of its own.
  const paperBlocks = new Map<string, Entity[]>()
  let block: Entity[] | null = null
  for (const entity of limits.layouts ? (sections.BLOCKS ?? []) : []) {
    if (entity.type === 'ENDBLK') block = null
    else if (block) block.push(entity)
    else if (entity.type === 'BLOCK' && /^\*paper_space\d*$/i.test((first(entity, 2) ?? '').trim())) {
      paperBlocks.set((first(entity, 2) ?? '').trim().toUpperCase(), (block = []))
    }
  }
  const sheets = limits.layouts
    ? readSheets(sections.OBJECTS ?? [], blockRecords, (name) => [
        ...(name === '*PAPER_SPACE' ? written.filter(onPaper) : []),
        ...(paperBlocks.get(name) ?? []),
      ])
    : []
  // A file drawn on paper alone, with no window on a model, is read as a drawing.
  const asLayouts = sheets.length > 0 && (model.length > 0 || sheets.some((sheet) => sheet.viewports.length > 0))
  if (!asLayouts && model.length > 0) for (const entity of found.filter(onPaper)) skip(`${entity.type} (paper space)`)
  const elements = convert(model.length > 0 || asLayouts ? model : found, 0)

  const layerHandles = new Map(
    (sections.TABLES ?? [])
      .filter((entry) => entry.type === 'LAYER')
      .flatMap((entry) => {
        const layer = layerIds.get(plainText(first(entry, 2) ?? '').trim().toUpperCase())
        return layer ? [[(first(entry, 5) ?? '').trim().toUpperCase(), layer.id] as const] : []
      }),
  )
  if (asLayouts) for (let extra = LAYOUT_LIMITS.layouts; extra < sheets.length; extra += 1) skip('LAYOUT (too many)')
  const layouts = asLayouts
    ? sheets
        .slice(0, LAYOUT_LIMITS.layouts)
        .map((sheet, index) =>
          layoutOf(sheet, `layout-${index + 1}`, {
            convert: (entities) => convert(entities, 0),
            modelUnit: millimetres,
            layerOf: (handle) => layerHandles.get(handle.trim().toUpperCase()),
            skip,
            approximate,
          }),
        )
        .filter((layout) => layout !== null)
    : []
  const document: EditorDocument = {
    ...createEmptyEditorDocument({ nextElementSeq: sequence + 1 }),
    elements,
    ...(units ? { units } : null),
    ...(layers.length ? { layers } : null),
    ...(blocks.length ? { blocks } : null),
    ...(drawingScale === undefined ? null : { drawingScale }),
    ...(madeStyles.size ? { dimensionStyles: [...madeStyles.values()] } : null),
    ...(layouts.length ? { layouts } : null),
  }
  const blockBytes = blocks.length ? new TextEncoder().encode(JSON.stringify(blocks)).length : 0
  return { document, skipped, approximated, blockBytes }
}

/**
 * The text of a DXF file from its bytes: UTF-8 from release 2007 on, before that the code page its header names, such as
 * ANSI_949 for Korean.
 */
export function decodeDxf(bytes: Uint8Array): string {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4096))
  const version = /\$ACADVER\s+1\s+AC(\d+)/.exec(head)?.[1]
  const page = /\$DWGCODEPAGE\s+3\s+(?:ANSI_|ansi_)(\d+)/.exec(head)?.[1]
  const encodings: Record<string, string> = {
    874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5',
    1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254',
    1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258',
  }
  const encoding = version && Number(version) < 1021 ? (encodings[page ?? ''] ?? 'windows-1252') : 'utf-8'
  return new TextDecoder(encoding).decode(bytes)
}

/**
 * The corners of a WIPEOUT, on the canvas. It is laid out as a picture is: a corner, one pixel along and one up, its size
 * in pixels, and the outline in pixels from the middle of the top left one. Without an outline it is the whole picture.
 */
function wipeoutCorners(entity: Entity): Vec2[] {
  const along = { x: numberOf(entity, 11, 0), y: numberOf(entity, 21, 0) }
  const up = { x: numberOf(entity, 12, 0), y: numberOf(entity, 22, 0) }
  const size = { x: numberOf(entity, 13, 1), y: numberOf(entity, 23, 1) }
  const written: Vec2[] = []
  for (const { code, value } of entity.groups) {
    if (code === 14) written.push({ x: toNumber(value), y: 0 })
    else if (code === 24 && written.length) written[written.length - 1].y = toNumber(value)
  }
  const cut = numberOf(entity, 280, 0) !== 0 && written.length >= 2
  let outline = cut ? written : [{ x: -0.5, y: -0.5 }, { x: size.x - 0.5, y: size.y - 0.5 }]
  // A rectangle is given by two opposite corners.
  if (outline.length === 2) outline = [outline[0], { x: outline[1].x, y: outline[0].y }, outline[1], { x: outline[0].x, y: outline[1].y }]
  const corners = outline.map(({ x, y }) => {
    const right = x + 0.5
    const above = size.y - 0.5 - y
    return {
      x: numberOf(entity, 10, 0) + right * along.x + above * up.x + 0,
      y: -(numberOf(entity, 20, 0) + right * along.y + above * up.y) + 0,
    }
  })
  // The last corner of a polygon says the first again.
  const [first] = corners
  const last = corners[corners.length - 1]
  if (corners.length > 3 && last.x === first.x && last.y === first.y) corners.pop()
  return corners
}

function readGroups(source: string): Group[] {
  const lines = source.split(/\r\n|\r|\n/)
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  const groups: Group[] = []
  for (let index = 0; index < lines.length; index += 2) {
    const code = lines[index].trim()
    if (!/^-?\d+$/.test(code) || index + 1 >= lines.length) {
      throw new DxfError('not-dxf', { line: index + 1 })
    }
    groups.push({ code: Number(code), value: lines[index + 1] })
  }
  return groups
}

/** Entities of each section, with a POLYLINE's vertices and an INSERT's attributes under them. */
function readSections(groups: readonly Group[]): Record<string, Entity[]> {
  const sections: Record<string, Entity[]> = {}
  let entities: Entity[] | null = null
  let entity: Entity | null = null
  let owner: Entity | null = null
  let ended = false

  for (let index = 0; index < groups.length; index += 1) {
    const { code, value } = groups[index]
    if (code === 0) {
      const type = value.trim().toUpperCase()
      if (type === 'EOF') {
        ended = true
        break
      }
      if (type === 'SECTION') {
        const name = groups[index + 1]
        if (name?.code !== 2) throw new DxfError('unnamed-section')
        entities = sections[name.value.trim().toUpperCase()] = []
        entity = owner = null
        index += 1
      } else if (type === 'ENDSEC') {
        entities = entity = owner = null
      } else if (entities) {
        entity = { type, groups: [], children: [] }
        if (owner && (type === 'VERTEX' || type === 'ATTRIB')) owner.children.push(entity)
        else if (type === 'SEQEND') owner = null
        else {
          entities.push(entity)
          owner = type === 'POLYLINE' || type === 'INSERT' ? entity : null
        }
      }
    } else if (entity) {
      entity.groups.push({ code, value })
    } else if (entities && code === 9) {
      // A header variable: its name, then its values.
      entity = { type: value.trim(), groups: [], children: [] }
      entities.push(entity)
    }
    // Each header variable ends where the next begins.
    if (entity && entity.type.startsWith('$') && code !== 9 && groups[index + 1]?.code === 9) entity = null
  }
  if (!ended) {
    throw new DxfError('cut-short')
  }
  if (Object.keys(sections).length === 0) {
    throw new DxfError('no-sections')
  }
  return sections
}

function readUnits(header: readonly Entity[]): LengthUnit | undefined {
  const entry = header.find((item) => item.type === '$INSUNITS')
  const units: Record<string, LengthUnit> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' }
  return entry ? units[(first(entry, 70) ?? '').trim()] : undefined
}

function readLayers(tables: readonly Entity[]): EditorLayer[] {
  const layers: EditorLayer[] = []
  for (const entry of tables) {
    if (entry.type !== 'LAYER') continue
    const name = plainText(first(entry, 2) ?? '').trim()
    if (!name || layers.some((layer) => layer.name.toUpperCase() === name.toUpperCase())) continue
    const color = numberOf(entry, 62, 7)
    const flags = numberOf(entry, 70, 0)
    const weight = numberOf(entry, 370, -3)
    // Layer 0 left as it comes is no layer of the drawing's own.
    const plain = color === 7 && flags === 0 && weight < 0 && trueColor(entry) === undefined && lineStyleOf(first(entry, 6)) === 'solid'
    if (name === '0' && plain) continue
    layers.push(
      createLayer({
        id: `layer-${layers.length + 1}`,
        name,
        color: trueColor(entry) ?? indexedColor(Math.abs(color)),
        // Off and frozen layers are both hidden.
        visible: color >= 0 && (flags & 1) === 0,
        locked: (flags & 4) !== 0,
        lineType: lineStyleOf(first(entry, 6)),
        ...(weight >= 0 ? { lineWeight: weight / 100 } : null),
      }),
    )
  }
  return layers
}

/** The blocks by name; the model and paper spaces are not blocks of the drawing's own. */
function readBlocks(entities: readonly Entity[]): Map<string, DxfBlock> {
  const blocks = new Map<string, DxfBlock>()
  let current: DxfBlock | null = null
  for (const entity of entities) {
    if (entity.type === 'BLOCK') {
      const name = (first(entity, 2) ?? '').trim()
      current = { base: { x: numberOf(entity, 10, 0) + 0, y: -numberOf(entity, 20, 0) + 0 }, entities: [] }
      if (name && !/^\*(model|paper)_space/i.test(name)) blocks.set(name.toUpperCase(), current)
    } else if (entity.type === 'ENDBLK') {
      current = null
    } else if (current) {
      current.entities.push(entity)
    }
  }
  return blocks
}

/** The handle of the shape a hatch of this editor's fills. */
function tiedTo(entity: Entity): string | null {
  const start = entity.groups.findIndex((group) => group.code === 1001 && group.value.trim() === APP_ID)
  const next = entity.groups[start + 1]
  return start >= 0 && next?.code === 1005 ? next.value.trim().toUpperCase() : null
}

/** `depth` is how deep in blocks: there, what follows its layer on layer 0 follows the layer of the block's insert. */
function looksOf(entity: Entity, layer: EditorLayer | undefined, depth: number) {
  const index = numberOf(entity, 62, 256)
  const lineName = (first(entity, 6) ?? 'BYLAYER').trim().toUpperCase()
  const weight = numberOf(entity, 370, -1)
  const own = trueColor(entity) ?? (index >= 1 && index <= 255 ? indexedColor(index) : undefined)
  const byLayer: ByLayer = {
    ...((layer || depth > 0) && own === undefined ? { color: true } : null),
    ...((layer || depth > 0) && lineName === 'BYLAYER' ? { lineType: true } : null),
    ...(layer && weight === -1 && layer.lineWeight !== undefined ? { lineWeight: true } : null),
  }
  return {
    color: own ?? layer?.color ?? '#000000',
    lineType: lineName === 'BYLAYER' ? (layer?.lineType ?? 'solid') : lineStyleOf(lineName),
    lineWeight: weight >= 0 ? weight / 100 : undefined,
    byLayer: Object.keys(byLayer).length ? byLayer : undefined,
  }
}

function lineStyleOf(name: string | undefined): StrokeStyle {
  const value = (name ?? '').toUpperCase()
  if (/DASH ?DOT|CENTER|DIVIDE|PHANTOM/.test(value)) return 'dashdot'
  if (value.includes('DOT')) return 'dotted'
  if (value.includes('DASH') || value.includes('HIDDEN')) return 'dashed'
  return 'solid'
}

function trueColor(entity: Entity): string | undefined {
  const value = first(entity, 420)
  return value === undefined ? undefined : `#${(toNumber(value) & 0xffffff).toString(16).padStart(6, '0')}`
}

/** AutoCAD's colour index: 1 to 9 exactly, 250 to 255 greys, the rest by their hue and shade. */
function indexedColor(index: number): string {
  const first9 = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#000000', '#808080', '#c0c0c0']
  if (index >= 1 && index <= 9) return first9[index - 1]
  const hex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`
  if (index >= 250 && index <= 255) {
    const grey = 51 + (index - 250) * 34
    return hex(grey, grey, grey)
  }
  if (!(index >= 10 && index <= 249)) return '#000000'
  const hue = Math.floor((index - 10) / 10) * 15
  const value = [255, 204, 153, 127, 76][Math.floor((index % 10) / 2)]
  const saturation = index % 2 === 0 ? 1 : 0.5
  const channel = (n: number) => {
    const k = (n + hue / 60) % 6
    return value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return hex(channel(5), channel(3), channel(1))
}

function first(entity: Entity, code: number): string | undefined {
  return entity.groups.find((group) => group.code === code)?.value
}

function all(entity: Entity, code: number): string[] {
  return entity.groups.filter((group) => group.code === code).map((group) => group.value)
}

function toNumber(value: string): number {
  const number = Number(value)
  if (value.trim() === '' || !Number.isFinite(number) || Math.abs(number) > 1e12) {
    throw new DxfError('bad-number', { value: value.slice(0, 40) })
  }
  return number
}

function numberOf(entity: Entity, code: number, fallback: number): number {
  const value = first(entity, code)
  return value === undefined ? fallback : toNumber(value)
}

/** Decodes `\U+XXXX` and the `%%` symbols. */
function plainText(value: string): string {
  return value
    .replace(/\\U\+([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/%%d/gi, '°')
    .replace(/%%p/gi, '±')
    .replace(/%%c/gi, '⌀')
    .replace(/%%[uo]/gi, '')
    .replace(/%%%/g, '%')
}

/** MTEXT without its formatting codes, one entry per paragraph. */
function plainMText(value: string): string[] {
  const bare = value
    .replace(/\\\\/g, '\u0001')
    .replace(/\\[{}]/g, (match) => (match[1] === '{' ? '\u0002' : '\u0003'))
    // Codes that take a value up to a semicolon, then the switches.
    .replace(/\\[ACcFfHQTWp][^;\\]*;/g, '')
    .replace(/\\S([^;^/#]*)[\^/#]([^;]*);/g, '$1/$2')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/[{}]/g, '')
  // What was escaped is put back last, so that a backslash of the text's own is not read as a code again.
  const unescaped = (line: string) => line.replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}')
  return bare.split(/\\P|\^J/).map((line) => unescaped(plainText(line.replace(/\^I/g, ' ').replace(/\^ /g, '^'))))
}

/** The points given by two repeated group codes, in the order they appear. */
function pairs(entity: Entity, x: number, y: number): Vec2[] {
  const points: Vec2[] = []
  for (const { code, value } of entity.groups) {
    if (code === x) points.push({ x: toNumber(value), y: 0 })
    else if (code === y && points.length) points[points.length - 1].y = toNumber(value)
  }
  return points
}

/** The dimension style variables used here: text height, overall scale, length factor and decimal places. */
interface DimensionStyleValues {
  txt: number
  scale: number
  lfac: number
  post?: string
  /** DIMTOL, DIMLIM, DIMTP, DIMTM and DIMTDEC. */
  tol?: number
  lim?: number
  tp?: number
  tm?: number
  tdec?: number
  dec?: number
  asz?: number
  exo?: number
  dli?: number
  exe?: number
  gap?: number
  tsz?: number
  /** Colour indices of the lines and the text. */
  clrd?: number
  clrt?: number
  /** As the file writes it. */
  name?: string
  /** The blocks drawn as arrowheads, by name; '' is the usual filled arrow. */
  blk?: string
  blk1?: string
  blk2?: string
  ldr?: string
  /** Whether the two ends have their own (`blk1`, `blk2`). */
  sah?: number
  /** What this editor adds in extended data. */
  color?: string
  textColor?: string
}

/** The variables of a style that are lengths, by group code. */
const STYLE_LENGTHS = { 41: 'asz', 42: 'exo', 43: 'dli', 44: 'exe', 147: 'gap', 142: 'tsz' } as const

/** The variables that name an arrowhead: a block record's handle, and in R12 the block's name. */
const ARROW_BLOCKS = { 342: 'blk', 343: 'blk1', 344: 'blk2', 341: 'ldr', 5: 'blk', 6: 'blk1', 7: 'blk2' } as const

/** The arrowheads this editor draws, by the name of the block DXF has for them. */
const ARROW_KINDS: Record<string, 'arrow' | 'tick' | 'dot' | 'none'> = {
  '': 'arrow', CLOSEDFILLED: 'arrow', ARCHTICK: 'tick', OBLIQUE: 'tick', DOT: 'dot', DOTSMALL: 'dot', DOTBLANK: 'dot', NONE: 'none',
}

/**
 * The arrowhead of a dimension or a leader with these variables. `other` where the file has one this editor does not
 * draw, or a different one at each end: a usual arrow stands for it.
 */
function headOf(values: DimensionStyleValues, leader: boolean): { arrow: 'arrow' | 'tick' | 'dot' | 'none'; other: boolean } {
  if (values.tsz !== undefined && values.tsz > 0) return { arrow: 'tick', other: false }
  const names = leader ? [values.ldr] : values.sah ? [values.blk1, values.blk2] : [values.blk]
  const kinds = new Set(names.map((name) => ARROW_KINDS[(name ?? '').trim().toUpperCase().replace(/^_/, '')]))
  const [kind] = kinds
  return kinds.size === 1 && kind ? { arrow: kind, other: false } : { arrow: 'arrow', other: true }
}

/** What this editor wrote of its own about a style. */
function ownMarks(entity: Entity): Pick<DimensionStyleValues, 'color' | 'textColor'> {
  const marks: Record<string, string> = {}
  const start = entity.groups.findIndex((group) => group.code === 1001 && group.value.trim() === APP_ID)
  for (let index = start + 1; start >= 0 && entity.groups[index]?.code === 1000; index += 1) {
    const [, key, value] = /^(color|textColor):(.+)$/.exec(entity.groups[index].value.trim()) ?? []
    if (key) marks[key] = value
  }
  return marks as Pick<DimensionStyleValues, 'color' | 'textColor'>
}

/**
 * What a style or a dimension's variables add to the usual look of lettering of this height, in the units of `values`:
 * only what differs from it.
 */
function beyondUsual(values: DimensionStyleValues, unit: number, leader = false) {
  const height = values.txt > 0 ? values.txt : 2.5
  const size = height / CAP_HEIGHT
  const tick = values.tsz !== undefined && values.tsz > 0
  const usual = { arrowSize: size * 0.7, extensionOffset: size * 0.15, extensionBeyond: size * 0.25, textGap: size * 0.3, baselineSpacing: 1.5 * height }
  const given = { arrowSize: tick ? values.tsz : values.asz, extensionOffset: values.exo, extensionBeyond: values.exe, textGap: values.gap, baselineSpacing: values.dli }
  const made: Partial<Record<keyof typeof usual, number>> & { arrow?: 'tick' | 'dot' | 'none' } = {}
  for (const key of Object.keys(usual) as (keyof typeof usual)[]) {
    const value = given[key]
    if (value !== undefined && value >= 0 && Math.abs(value - usual[key]) > 1e-6 * size) made[key] = value * unit
  }
  const { arrow } = headOf(values, leader)
  if (arrow !== 'arrow') made.arrow = arrow
  return made
}

/** DIMPOST: what stands before and after the value, which `<>` marks; without the mark, what stands after. */
function wordingOf(post: string | undefined): { prefix?: string; suffix?: string } {
  // `\X` puts the rest under the dimension line; here it goes on the same one. An escaped backslash is not a code.
  const words = (part: string) => plainMText(part.replace(/(\\\\)|\\X/g, (_, escaped: string | undefined) => escaped ?? ' ')).join(' ')
  if (!post) return {}
  const at = post.indexOf('<>')
  const [prefix, suffix] = at < 0 ? ['', words(post)] : [words(post.slice(0, at)), words(post.slice(at + 2))]
  return { ...(prefix ? { prefix } : null), ...(suffix ? { suffix } : null) }
}

/** DIMTOL or DIMLIM: what a part may be off by. 'below' where a difference is negative, which is not kept. */
function toleranceOf({ tol, lim, tp = 0, tm = 0, tdec }: DimensionStyleValues): Tolerance | 'below' | undefined {
  if (!((tol ?? 0) > 0 || (lim ?? 0) > 0)) return undefined
  if (!(tp >= 0 && tm >= 0)) return 'below'
  return {
    upper: tp,
    lower: tm,
    ...((lim ?? 0) > 0 ? { limits: true } : null),
    ...(tdec !== undefined && tdec >= 0 ? { precision: Math.min(8, Math.round(tdec)) } : null),
  }
}

function dimensionSettings(values: DimensionStyleValues): DimensionSettings {
  const { txt, scale, lfac, dec, post } = values
  const tolerance = toleranceOf(values)
  return {
    height: (txt > 0 ? txt : 2.5) * (scale > 0 ? scale : 1),
    factor: lfac > 0 ? lfac : 1,
    ...wordingOf(post),
    ...(tolerance && tolerance !== 'below' ? { tolerance } : null),
    ...(dec !== undefined && dec >= 0 ? { precision: Math.min(8, Math.round(dec)) } : null),
  }
}

/** The dimension styles by name; the entry '' is for a dimension that names none that is there. */
function readDimensionStyles(
  header: readonly Entity[],
  tables: readonly Entity[],
  blockOf: (value: string) => string,
): Map<string, DimensionStyleValues> {
  const variable = (name: string, code: number, fallback: number) => {
    const entry = header.find((item) => item.type === name)
    return entry ? numberOf(entry, code, fallback) : fallback
  }
  const styles = new Map<string, DimensionStyleValues>([
    ['', {
      txt: variable('$DIMTXT', 40, 2.5), scale: variable('$DIMSCALE', 40, 1), lfac: variable('$DIMLFAC', 40, 1),
      post: header.find((item) => item.type === '$DIMPOST')?.groups.find((group) => group.code === 1)?.value ?? '',
      tol: variable('$DIMTOL', 70, 0), lim: variable('$DIMLIM', 70, 0), tp: variable('$DIMTP', 40, 0), tm: variable('$DIMTM', 40, 0),
      ...(header.some((item) => item.type === '$DIMTDEC') ? { tdec: variable('$DIMTDEC', 70, 4) } : null),
      tsz: variable('$DIMTSZ', 40, 0), sah: variable('$DIMSAH', 70, 0),
      ...Object.fromEntries(
        ([['$DIMBLK', 'blk'], ['$DIMBLK1', 'blk1'], ['$DIMBLK2', 'blk2'], ['$DIMLDRBLK', 'ldr']] as const).map(([name, key]) => {
          const entry = header.find((item) => item.type === name)
          return [key, (entry && first(entry, 1)) ?? '']
        }),
      ),
    }],
  ])
  for (const entry of tables) {
    if (entry.type !== 'DIMSTYLE') continue
    const precision = first(entry, 271)
    styles.set((first(entry, 2) ?? '').toUpperCase(), {
      txt: numberOf(entry, 140, 2.5),
      scale: numberOf(entry, 40, 1),
      lfac: numberOf(entry, 144, 1),
      ...(first(entry, 3) === undefined ? null : { post: first(entry, 3) }),
      ...Object.fromEntries(
        ([[71, 'tol'], [72, 'lim'], [47, 'tp'], [48, 'tm'], [272, 'tdec']] as const).flatMap(([code, key]) => {
          const value = first(entry, code)
          return value === undefined ? [] : [[key, toNumber(value)]]
        }),
      ),
      ...(precision === undefined ? null : { dec: toNumber(precision) }),
      ...Object.fromEntries(
        Object.entries({ ...STYLE_LENGTHS, 176: 'clrd', 178: 'clrt' }).flatMap(([code, key]) => {
          const value = first(entry, Number(code))
          return value === undefined ? [] : [[key, toNumber(value)]]
        }),
      ),
      name: plainText(first(entry, 2) ?? '').trim(),
      ...(first(entry, 173) === undefined ? null : { sah: numberOf(entry, 173, 0) }),
      // R12 names the blocks; later releases give handles, and there a record has its own handle in group 105.
      ...Object.fromEntries(
        Object.entries(ARROW_BLOCKS).flatMap(([code, key]) => {
          const value = first(entry, Number(code))
          return value === undefined || (Number(code) < 100 && first(entry, 105) !== undefined) ? [] : [[key, blockOf(value)]]
        }),
      ),
      ...ownMarks(entry),
    })
  }
  return styles
}

/**
 * The style variables set on one dimension alone: in its extended data, `DSTYLE` and then pairs of a variable's group
 * code and its value between braces.
 */
function ownDimensionStyle(entity: Entity, blockOf: (value: string) => string): Partial<DimensionStyleValues> {
  const { groups } = entity
  const start = groups.findIndex((group) => group.code === 1000 && group.value.trim() === 'DSTYLE')
  const own: Partial<DimensionStyleValues> = {}
  if (start < 0) return own
  const names: Record<number, 'scale' | 'txt' | 'lfac' | 'dec' | 'tol' | 'lim' | 'tp' | 'tm' | 'tdec' | (typeof STYLE_LENGTHS)[keyof typeof STYLE_LENGTHS]> = { 40: 'scale', 140: 'txt', 144: 'lfac', 271: 'dec', 71: 'tol', 72: 'lim', 47: 'tp', 48: 'tm', 272: 'tdec', ...STYLE_LENGTHS }
  for (let index = start + 2; groups[index]?.code === 1070 && groups[index + 1]; index += 2) {
    const code = toNumber(groups[index].value)
    const { code: kind, value } = groups[index + 1]
    const name = names[code]
    if (name) own[name] = toNumber(value)
    else if (code === 3 && kind === 1000) own.post = value
    else if (code === 173) own.sah = toNumber(value)
    // A block is named by a handle or, in R12, in words; R12's codes are also small numbers of other variables.
    else if (code in ARROW_BLOCKS && (kind === 1005 || kind === 1000)) own[ARROW_BLOCKS[code as keyof typeof ARROW_BLOCKS]] = blockOf(value)
  }
  return own
}

/** Whether two dimension texts say the same: the same words and the same numbers, however they are written or stacked. */
function sameText(a: string, b: string): boolean {
  const plain = (text: string) =>
    text
      .replace(/[Ø∅ø]/g, '⌀')
      .replace(/(\d),(\d)/g, '$1.$2')
      // A stacked tolerance is read with a slash between its lines.
      .replace(/\/(?=[+-])/g, '')
      .replace(/\s+/g, '')
      .replace(/\d*\.?\d+/g, (number) => String(Number(number)))
  return plain(a) === plain(b)
}

/** The text each LEADER names as its annotation (code 340), where it is among the entities beside it. */
function annotationsOf(entities: readonly Entity[]): Map<Entity, Entity> {
  const found = new Map<Entity, Entity>()
  if (!entities.some((entity) => entity.type === 'LEADER')) return found
  const texts = new Map<string, Entity>()
  for (const entity of entities) {
    const handle = first(entity, 5)
    if (handle && (entity.type === 'MTEXT' || entity.type === 'TEXT')) texts.set(handle.trim().toUpperCase(), entity)
  }
  for (const entity of entities) {
    if (entity.type !== 'LEADER') continue
    const handle = (first(entity, 340) ?? '').trim().toUpperCase()
    const note = texts.get(handle)
    if (note) {
      found.set(entity, note)
      texts.delete(handle)
    }
  }
  return found
}

/** A LEADER with its note. The note's turn becomes the leader's, and its landing is left to the editor to draw. */
function readLeader(
  points: Vec2[],
  note: Entity | undefined,
  given: {
    id: ElementId
    order: number
    layerId?: string
    byLayer?: ByLayer
    arrow: boolean
    balloon: boolean
    fontSize: number
    color: string
    noteColor: string
  },
): LeaderElement | null {
  const { balloon, arrow, fontSize, color, noteColor, ...common } = given
  if (points.length < 2) return null
  const height = note ? numberOf(note, 40, 0) : 0
  const size = height > 0 ? height / CAP_HEIGHT : fontSize
  const words = !note
    ? ''
    : note.type === 'TEXT'
      ? plainText(first(note, 1) ?? '')
      : plainMText([...all(note, 3), first(note, 1) ?? ''].join('')).join('\n').replace(/\n+$/, '')
  const turn = !note
    ? 0
    : first(note, 50) === undefined && first(note, 11) !== undefined && note.type === 'MTEXT'
      ? (-Math.atan2(numberOf(note, 21, 0), numberOf(note, 11, 1)) * 180) / Math.PI + 0
      : -numberOf(note, 50, 0) + 0

  // Level as the note reads, about the arrow's tip.
  const tip = points[0]
  const radians = (-turn * Math.PI) / 180
  let level = points.map(({ x, y }) => ({
    x: tip.x + (x - tip.x) * Math.cos(radians) - (y - tip.y) * Math.sin(radians),
    y: tip.y + (x - tip.x) * Math.sin(radians) + (y - tip.y) * Math.cos(radians),
  }))
  // A short level last piece before the note is the landing, which is drawn anyway.
  if (!balloon && words.trim() !== '' && level.length > 2) {
    const [before, end] = level.slice(-2)
    if (Math.abs(end.y - before.y) <= size * 1e-3 && Math.abs(end.x - before.x) <= size * 1.5) level = level.slice(0, -1)
  }
  const element = createLeaderElement({
    ...common,
    points: level,
    ...(words.trim() === '' ? null : { text: words }),
    ...(arrow ? null : { arrow: 'none' as const }),
    style: { stroke: color, color: noteColor, fontSize: size },
  })
  const made = balloon ? { ...element, frame: 'circle' as const } : element
  return turn % 360 === 0 ? made : (rotateElementsAbout([made], tip, turn)[0] as LeaderElement)
}

/** The word, and the handle, that this editor marks an entity with as part of a leader. */
function ownTag(entity: Entity): { tag: string; owner: string } | null {
  const start = entity.groups.findIndex((group) => group.code === 1001 && group.value.trim() === APP_ID)
  if (start < 0) return null
  const tag = entity.groups[start + 1]
  const owner = entity.groups[start + 2]
  return tag?.code === 1000 ? { tag: tag.value.trim(), owner: owner?.code === 1005 ? owner.value.trim().toUpperCase() : '' } : null
}

/**
 * The further lines of each leader, and the entities read along with it. One whose leader is gone, as after another
 * program erased it, is read as what it is.
 */
function leaderParts(entities: readonly Entity[]): { of: Map<Entity, Entity[]>; taken: Set<Entity> } {
  const byHandle = new Map<string, Entity>()
  for (const entity of entities) {
    const id = first(entity, 5)
    if (entity.type === 'LEADER' && id) byHandle.set(id.trim().toUpperCase(), entity)
  }
  const of = new Map<Entity, Entity[]>()
  const taken = new Set<Entity>()
  for (const entity of entities) {
    const own = ownTag(entity)
    const owner = own ? byHandle.get(own.owner) : undefined
    if (!own || !owner || owner === entity) continue
    if (entity.type === 'CIRCLE' && own.tag === 'BALLOON-CIRCLE' && ownTag(owner)?.tag === 'BALLOON') taken.add(entity)
    else if (entity.type === 'LEADER' && own.tag === 'BRANCH' && ownTag(owner)?.tag !== 'BRANCH') {
      taken.add(entity)
      const lines = of.get(owner)
      if (lines) lines.push(entity)
      else of.set(owner, [entity])
    }
  }
  return { of, taken }
}

/** A leader with its further lines: each a path from its tip to the first line's end, which is not kept twice. */
function withBranches(leader: LeaderElement, entities: readonly Entity[]): LeaderElement {
  const branches = entities
    .map((entity) => pairs(entity, 10, 20).slice(0, -1).map(({ x, y }) => toLocalPoint(leader, { x: x + 0, y: -y + 0 })))
    .filter((branch) => branch.length > 0)
  return branches.length > 0 ? { ...leader, branches: branches.map((branch) => branch.map(({ x, y }) => ({ x, y }))) } : leader
}

/** The parts of a MULTILEADER's data, each opened by its own code inside its own parent; other text may end in `{`. */
const MULTILEADER_PARTS = [
  { code: 300, name: 'CONTEXT_DATA', in: undefined },
  { code: 302, name: 'LEADER', in: 'CONTEXT_DATA' },
  { code: 304, name: 'LEADER_LINE', in: 'LEADER' },
]

/**
 * What can be made of a MULTILEADER: the points of its lines, each ending where it meets the content, its words and their
 * height. Its styles, its block content and its landing's own length are not read.
 */
function readMultileader(entity: Entity): { lines: Vec2[][]; text: string; height: number } {
  const lines: Vec2[][] = []
  let text = ''
  let height = 0
  const open: string[] = []
  let join: Vec2 | null = null
  let ofBranch: Vec2[][] = []
  for (const { code, value } of entity.groups) {
    const inside = open[open.length - 1]
    const part = MULTILEADER_PARTS.find((entry) => entry.code === code && entry.in === inside && value.trim() === `${entry.name}{`)
    if (part) {
      open.push(part.name)
      if (part.name === 'LEADER') {
        join = null
        ofBranch = []
      } else if (part.name === 'LEADER_LINE') ofBranch.push([])
    } else if ((code === 301 || code === 303 || code === 305) && value.trim() === '}') {
      if (open.pop() === 'LEADER') {
        for (const line of ofBranch) lines.push(join ? [...line, join] : line)
      }
    } else if (inside === 'CONTEXT_DATA') {
      if (code === 304) text = plainMText(value).join('\n')
      else if (code === 41 && height === 0) height = toNumber(value)
    } else if (inside === 'LEADER') {
      if (code === 10) join = { x: toNumber(value), y: 0 }
      else if (code === 20 && join) join.y = -toNumber(value) + 0
    } else if (inside === 'LEADER_LINE') {
      const line = ofBranch[ofBranch.length - 1]
      if (code === 10) line.push({ x: toNumber(value), y: 0 })
      else if (code === 20 && line.length) line[line.length - 1].y = -toNumber(value) + 0
    }
  }
  return { lines, text, height }
}

/**
 * What a SPLINE's numbers define: its control points and knots where they make a curve, else its fit points. Fit points
 * that give the same curve as the control points are kept alone, so that it is changed by them again.
 */
function readSpline(
  degree: number,
  control: Vec2[],
  knots: number[],
  weights: number[],
  fit: Vec2[],
  closed: boolean,
): { spline: SplineDefinition; exact: boolean } | null {
  const usable = (points: Vec2[]) => points.length <= MOST_SPLINE_POINTS
  if (control.length > 0) {
    if (!usable(control) || !sampleSpline({ degree, knots, points: control, weights })) return null
    if (fit.length >= 2 && usable(fit) && weights.length === 0 && sameCurve(interpolateSpline(fit, closed), control, knots)) {
      return { spline: { degree: 3, fit }, exact: true }
    }
    const spline = { degree, control, knots, ...(weights.length ? { weights } : null), ...(fit.length >= 2 && usable(fit) ? { fit } : null) }
    return { spline, exact: true }
  }
  const spline = { degree: 3, fit }
  return fit.length >= 2 && usable(fit) && splinePoints(spline, closed) ? { spline, exact: false } : null
}

/** Whether a curve has these control points and knots, to within what a file rounds them to. */
function sameCurve(curve: { points: readonly Vec2[]; knots: readonly number[] } | null, control: Vec2[], knots: number[]): boolean {
  if (!curve || curve.points.length !== control.length || curve.knots.length !== knots.length) return false
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a))
  return (
    curve.points.every((point, index) => near(point.x, control[index].x) && near(point.y, control[index].y)) &&
    curve.knots.every((knot, index) => near(knot, knots[index]))
  )
}

/**
 * A DIMENSION as one of this editor's: linear (turned or not), aligned, radius, diameter and angle. Null for ordinate
 * ones, angles of 180° or more and ones whose points say nothing. The points are in world coordinates.
 */
function readDimension(
  entity: Entity,
  given: {
    id: ElementId
    order: number
    layerId?: string
    byLayer?: ByLayer
    settings: DimensionSettings
    color: string
  },
  /** Called where a tolerance of two lines has to be written on one. */
  unstacked: () => void,
): EditorElement | null {
  const { settings, color, ...common } = given
  const at = (code: number): Vec2 => ({ x: numberOf(entity, code, 0) + 0, y: -numberOf(entity, code + 10, 0) + 0 })
  const type = numberOf(entity, 70, 0) & 7
  const style = { stroke: color, color, fontSize: settings.height / CAP_HEIGHT }
  const override = plainMText(first(entity, 1) ?? '').join(' ')
  const apart = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)

  // What the style makes of a measured length; an angle and a note take none of it.
  const worded = {
    ...(settings.factor !== 1 ? { factor: settings.factor } : null),
    ...(settings.prefix ? { prefix: settings.prefix } : null),
    ...(settings.suffix ? { suffix: settings.suffix } : null),
    ...(settings.tolerance ? { tolerance: settings.tolerance } : null),
  }
  /** What the file says to write, where it says something of its own. */
  const text = (measured: number, own = ''): { text?: string } => {
    let value = dimensionText(measured, settings.precision, worded, own)
    // Among typed words the tolerance has to be written out, on the one line there is.
    if (settings.tolerance && override.includes('<>') && override.trim() !== '<>') {
      const said = toleranceWords(measured * settings.factor, settings.precision, worded, settings.tolerance, own)
      value = said.both ?? (said.lines ? [said.main, ...said.lines] : said.limits!).join(' ')
      if (said.both === undefined) unstacked()
    }
    // `<>` alone asks for the measured value, which the editor writes by itself.
    if (override.trim() !== '' && override.trim() !== '<>') return { text: override.replace('<>', value) }
    // The editor writes the value, `R` and `⌀` by itself.
    return {}
  }
  const base = {
    ...common,
    ...(settings.precision === undefined ? null : { precision: settings.precision }),
    style: type === 2 || type === 5 ? style : { ...style, ...worded },
  }

  if (type === 0 || type === 1) {
    const from = at(13)
    const to = at(14)
    const line = at(10)
    if (!(apart(from, to) > 0)) return null
    if (type === 1) {
      const length = apart(from, to)
      const offset = ((line.x - from.x) * (to.y - from.y) - (line.y - from.y) * (to.x - from.x)) / length
      return createDimensionElement({ ...base, ...text(length), kind: 'aligned', from, to, offset })
    }
    // Turned: laid out level, then turned back about the first point.
    const degrees = -numberOf(entity, 50, 0)
    const radians = (-degrees * Math.PI) / 180
    const level = (point: Vec2) => {
      const x = point.x - from.x
      const y = point.y - from.y
      return { x: from.x + x * Math.cos(radians) - y * Math.sin(radians), y: from.y + x * Math.sin(radians) + y * Math.cos(radians) }
    }
    const quarter = (((degrees % 180) + 180) % 180)
    const upright = Math.abs(quarter - 90) < 1e-6
    const flat = quarter < 1e-6 || quarter > 180 - 1e-6
    if (upright || flat) {
      const offset = upright ? line.x - from.x : from.y - line.y
      return createDimensionElement({
        ...base, ...text(Math.abs(upright ? to.y - from.y : to.x - from.x)),
        kind: 'linear', axis: upright ? 'vertical' : 'horizontal', from, to, offset,
      })
    }
    const end = level(to)
    // Turned to lie along its own points, it is an aligned dimension.
    if (Math.abs(end.y - from.y) <= 1e-9 * apart(from, to)) {
      const length = apart(from, to)
      const offset = ((line.x - from.x) * (to.y - from.y) - (line.y - from.y) * (to.x - from.x)) / length
      return createDimensionElement({ ...base, ...text(length), kind: 'aligned', from, to, offset })
    }
    const element = createDimensionElement({
      ...base, ...text(Math.abs(end.x - from.x)), kind: 'linear', axis: 'horizontal', from, to: end, offset: from.y - level(line).y,
    })
    return rotateElementsAbout([element], from, degrees)[0]
  }

  if (type === 3 || type === 4) {
    const a = at(10)
    const b = at(15)
    // A diameter gives two opposite points of the circle, a radius its centre and one point.
    const center = type === 3 ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a
    const radius = apart(center, b)
    if (!(radius > 0)) return null
    const value = type === 3 ? text(radius * 2, '⌀') : text(radius, 'R')
    return createDimensionElement({ ...base, ...value, kind: type === 3 ? 'diameter' : 'radius', from: center, to: b })
  }

  if (type === 6) {
    // 10 is the datum, 13 the point and 14 the end of the line; 64 of 70 says the distance across. Where 51 turns the
    // axes, the dimension is laid out level and then turned with them.
    const turn = numberOf(entity, 51, 0)
    const radians = (-turn * Math.PI) / 180
    const level = (point: Vec2) => ({
      x: point.x * Math.cos(radians) - point.y * Math.sin(radians),
      y: point.x * Math.sin(radians) + point.y * Math.cos(radians),
    })
    const [vertex, from, to] = [at(10), at(13), at(14)].map(level)
    if (!(apart(from, to) > 0)) return null
    const axis = numberOf(entity, 70, 0) & 64 ? 'horizontal' : 'vertical'
    const measured = Math.abs(axis === 'horizontal' ? from.x - vertex.x : from.y - vertex.y)
    const made = createDimensionElement({ ...base, ...text(measured), kind: 'ordinate', axis, vertex, from, to })
    return turn ? rotateElementsAbout([made], { x: 0, y: 0 }, turn)[0] : made
  }

  if (type === 2 || type === 5) {
    let vertex: Vec2
    let start: Vec2
    let second: Vec2
    let place: Vec2
    if (type === 5) {
      vertex = at(15)
      start = at(13)
      second = at(14)
      place = at(10)
    } else {
      // Two lines; the point on the arc says which of the four angles between them is meant.
      const lines = [[at(13), at(14)], [at(15), at(10)]] as const
      const crossing = crossLines(lines[0][0], lines[0][1], lines[1][0], lines[1][1])
      if (!crossing) return null
      vertex = crossing
      place = at(16)
      const along = lines.map(([p, q]) => ({ x: q.x - p.x, y: q.y - p.y }))
      const cross = along[0].x * along[1].y - along[0].y * along[1].x
      const to = { x: place.x - vertex.x, y: place.y - vertex.y }
      const shares = [(to.x * along[1].y - to.y * along[1].x) / cross, (along[0].x * to.y - along[0].y * to.x) / cross]
      const ends = lines.map(([p, q], index) => {
        const sign = shares[index] >= 0 ? 1 : -1
        const length = Math.hypot(along[index].x, along[index].y)
        const reach = Math.max(apart(vertex, p), apart(vertex, q))
        return { x: vertex.x + (along[index].x / length) * sign * reach, y: vertex.y + (along[index].y / length) * sign * reach }
      })
      ;[start, second] = ends
    }
    const offset = apart(vertex, place)
    if (!(offset > 0 && apart(vertex, start) > 0 && apart(vertex, second) > 0)) return null
    const angle = (point: Vec2) => Math.atan2(point.y - vertex.y, point.x - vertex.x)
    const turn = (from: number, to: number) => ((((to - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))
    const sweep = turn(angle(start), angle(second))
    const toPlace = turn(angle(start), angle(place))
    // Only the angle under 180° can be said; the other way round is left out.
    const inside = sweep <= Math.PI ? toPlace <= sweep + 1e-9 : toPlace >= sweep - 1e-9
    if (!inside) return null
    const measured = (Math.min(sweep, 2 * Math.PI - sweep) * 180) / Math.PI
    const written = override.trim() === '' ? {} : { text: override.replace('<>', `${formatDimensionValue(measured, settings.precision)}°`) }
    return createDimensionElement({ ...base, ...written, kind: 'angular', vertex, from: start, to: second, offset })
  }
  return null
}

interface ReadHatch {
  /** Each boundary as a closed polyline in the hatch's own coordinates, y up. */
  paths: PolylineVertex[][]
  fill: string
  pattern?: { pattern: 'lines' | 'cross'; angle: number; spacing: number; color: string }
  /** Some boundaries had edges that could not be followed. */
  partial: boolean
  /** Some edges were curves made into straight pieces. */
  curved: boolean
}

/** A HATCH's boundaries and look. Its group codes repeat, so they are walked in order. */
function readHatch(entity: Entity, color: string): ReadHatch | null {
  const groups = entity.groups
  let index = groups.findIndex((group) => group.code === 91)
  if (index < 0) return null
  const pathCount = toNumber(groups[index].value)
  if (!(pathCount >= 0 && pathCount <= 1000)) return null
  index += 1

  /** The value of the next group, when it has the code wanted. */
  const take = (code: number): number | null => (groups[index]?.code === code ? toNumber(groups[index++].value) : null)
  const need = (code: number): number => {
    const value = take(code)
    if (value === null) throw new DxfError('broken-hatch')
    return value
  }

  /** An elliptic edge as points from its start, without its end, where the next edge begins. */
  function ellipseEdge(): PolylineVertex[] {
    const center = { x: need(10), y: need(20) }
    const major = { x: need(11), y: need(21) }
    const ratio = need(40)
    const start = need(50)
    const end = need(51)
    const way = need(73) !== 0 ? 1 : -1
    const sweep = ((((end - start) % 360) + 360) % 360) || 360
    // The file gives angles as seen from the centre; an ellipse is run by its parameter.
    const parameter = (degrees: number) => {
      const angle = (degrees * Math.PI) / 180
      return Math.atan2(Math.sin(angle) / ratio, Math.cos(angle))
    }
    if (!(ratio > 0)) throw new DxfError('broken-hatch')
    const from = parameter(start)
    const turn = sweep === 360 ? 2 * Math.PI : (((parameter(start + sweep) - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    return Array.from({ length: 24 }, (_, step) => {
      const t = from + (turn * step) / 24
      const along = Math.cos(t)
      const across = Math.sin(t) * ratio * way
      return { x: center.x + major.x * along - major.y * across, y: center.y + major.y * along + major.x * across }
    })
  }

  /** A spline edge the same way; null when its numbers make no curve. All its codes are read either way. */
  function splineEdge(last: boolean): PolylineVertex[] | null {
    const degree = need(94)
    need(73)
    need(74)
    const knotCount = need(95)
    const controlCount = need(96)
    const knots: number[] = []
    for (let at = 0; at < knotCount; at += 1) knots.push(need(40))
    const points: Vec2[] = []
    const weights: number[] = []
    for (let at = 0; at < controlCount; at += 1) {
      points.push({ x: need(10), y: need(20) })
      const weight = take(42)
      if (weight !== null) weights.push(weight)
    }
    for (let weight = take(42); weight !== null; weight = take(42)) weights.push(weight)
    // From release 2010 an edge counts its fit points with code 97, which the boundary also uses for what follows it.
    const fit: Vec2[] = []
    if (groups[index]?.code === 97 && (!last || [11, 12, 13, 97].includes(groups[index + 1]?.code ?? -1))) {
      const count = need(97)
      for (let at = 0; at < count; at += 1) fit.push({ x: need(11), y: need(21) })
      for (const code of [12, 22, 13, 23]) take(code)
    }
    const sampled = sampleSpline({ degree, knots, points, weights }) ?? splinePoints({ degree: 3, fit }, false)
    return sampled ? sampled.slice(0, -1) : null
  }

  const paths: PolylineVertex[][] = []
  let partial = false
  let curved = false
  for (let path = 0; path < pathCount; path += 1) {
    const flags = need(92)
    const vertices: PolylineVertex[] = []
    let broken = false
    if (flags & 2) {
      const bulged = need(72) !== 0
      need(73)
      const count = need(93)
      for (let at = 0; at < count; at += 1) {
        const x = need(10)
        const y = need(20)
        const bulge = bulged ? take(42) : null
        vertices.push({ x, y, ...(bulge ? { bulge } : null) })
      }
    } else {
      const count = need(93)
      for (let edge = 0; edge < count; edge += 1) {
        const type = need(72)
        if (type === 1) {
          vertices.push({ x: need(10), y: need(20) })
          need(11)
          need(21)
        } else if (type === 2) {
          const center = { x: need(10), y: need(20) }
          const radius = need(40)
          const start = need(50)
          const end = need(51)
          const counter = need(73) !== 0
          const sweep = ((((end - start) % 360) + 360) % 360) || 360
          // A clockwise edge has its angles measured the other way.
          const way = counter ? 1 : -1
          const on = (degrees: number) => ({
            x: center.x + radius * Math.cos((degrees * way * Math.PI) / 180),
            y: center.y + radius * Math.sin((degrees * way * Math.PI) / 180),
          })
          const bulge = way * Math.tan((sweep * Math.PI) / 180 / 8)
          vertices.push({ ...on(start), bulge }, { ...on(start + sweep / 2), bulge })
        } else if (type === 3) {
          vertices.push(...ellipseEdge())
          curved = true
        } else if (type === 4) {
          const points = splineEdge(edge === count - 1)
          if (points) vertices.push(...points)
          else broken = true
          curved = true
        } else {
          throw new DxfError('broken-hatch')
        }
      }
    }
    // The entities the boundary was made from.
    const sources = take(97) ?? 0
    for (let source = 0; source < sources; source += 1) if (groups[index]?.code === 330) index += 1
    if (broken) partial = true
    else if (vertices.length >= 2) paths.push(vertices)
  }

  const solid = numberOf(entity, 70, 0) === 1
  if (solid) return { paths, partial, curved, fill: color }

  // The pattern lines: their angle and how far apart they are.
  const rest = groups.slice(index)
  const valuesOf = (code: number) => rest.filter((group) => group.code === code).map((group) => toNumber(group.value))
  const angles = valuesOf(53)
  const offsetX = valuesOf(45)
  const offsetY = valuesOf(46)
  const scale = valuesOf(41)[0] ?? 1
  const angle = angles[0] ?? (valuesOf(52)[0] ?? 0) + 45
  const radians = (angle * Math.PI) / 180
  const spacing =
    offsetX.length && offsetY.length
      ? Math.abs(-Math.sin(radians) * offsetX[0] + Math.cos(radians) * offsetY[0])
      : 3.175 * (scale > 0 ? scale : 1)
  if (!(spacing > 0)) return { paths, partial, curved, fill: 'none' }
  const crossed = angles.length > 1 && angles.some((other) => Math.abs((((other - angle) % 180) + 180) % 180 - 90) < 1)
  // Counterclockwise in DXF, clockwise on the canvas.
  return { paths, partial, curved, fill: 'none', pattern: { pattern: crossed ? 'cross' : 'lines', angle: -angle + 0, spacing, color } }
}
