import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createTextElement } from '../elements/TextElement'
import type { PolylineVertex } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import { createBlock, createInsertElement, MAX_BLOCK_DEPTH, type BlockDefinition } from '../model/Block'
import { createEmptyEditorDocument, type EditorDocument, type LengthUnit } from '../model/EditorDocument'
import type { ByLayer, EditorElement, StrokeStyle } from '../model/EditorElement'
import { createLayer, type EditorLayer } from '../model/EditorLayer'
import { createElementId } from '../model/ElementId'

export interface DxfImportLimits {
  /** Length of the file's text. */
  characters?: number
  /** Entities, those inside blocks and every placing of them included. */
  entities?: number
}

export interface DxfImportResult {
  document: EditorDocument
  /** Size of the block definitions as JSON, in UTF-8 bytes, for a host that limits it. */
  blockBytes: number
  /** What was not read, counted by DXF entity type. */
  skipped: Record<string, number>
}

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
 * Reads an ASCII DXF drawing: lines, circles, arcs, full ellipses, polylines, text, blocks and their inserts, layers and
 * units. DXF's y axis points up, so it is flipped. Throws for a file that is not DXF, is cut short or is over the limits.
 */
export function fromDxf(source: string, limits: DxfImportLimits = {}): DxfImportResult {
  const most = { ...DEFAULT_LIMITS, ...limits }
  if (source.length > most.characters) {
    throw new Error(`DXF file is too large: more than ${most.characters} characters.`)
  }
  if (source.startsWith('AutoCAD Binary DXF')) {
    throw new Error('Binary DXF is not supported; save the drawing as ASCII DXF.')
  }
  const sections = readSections(readGroups(source))
  const skipped: Record<string, number> = {}
  const skip = (type: string) => {
    skipped[type] = (skipped[type] ?? 0) + 1
  }

  const units = readUnits(sections.HEADER ?? [])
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
      throw new Error(`DXF drawing has more than ${most.entities} entities.`)
    }
  }
  /** How many elements one placing of each block draws, to hold the limit against blocks in blocks. */
  const weights = new Map<string, number>()

  const convert = (entities: readonly Entity[], depth: number): EditorElement[] => {
    const elements: EditorElement[] = []
    for (const entity of entities) {
      spend(1)
      const made = convertEntity(entity, depth, elements.length + 1)
      for (const element of made) elements.push({ ...element, order: elements.length + 1 })
    }
    return elements
  }

  const buildBlock = (name: string, depth: number): BlockDefinition | null => {
    const key = name.toUpperCase()
    if (built.has(key)) return built.get(key)!
    const found = blockSources.get(key)
    if (!found || depth > MAX_BLOCK_DEPTH) return null
    // Marked as not ready, so that a block that holds itself finds nothing.
    built.set(key, null)
    const elements = convert(found.entities, depth)
    if (elements.length === 0) return null
    const block = createBlock({ id: `block-${blocks.length + 1}`, name, base: found.base, elements }, blocks)
    blocks.push(block)
    built.set(key, block)
    weights.set(
      block.id,
      elements.reduce((sum, element) => sum + (element.type === 'insert' ? (weights.get(element.blockId) ?? 1) : 1), 0),
    )
    return block
  }

  function convertEntity(entity: Entity, depth: number, order: number): EditorElement[] {
    const { type } = entity
    const layer = layerIds.get((first(entity, 8) ?? '0').toUpperCase())
    const style = looksOf(entity, layer)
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
        const sweep = numberOf(entity, 42, 2 * Math.PI) - numberOf(entity, 41, 0)
        const major = { x: numberOf(entity, 11, 0), y: -numberOf(entity, 21, 0) }
        const half = Math.hypot(major.x, major.y)
        const ratio = numberOf(entity, 40, 1)
        if (Math.abs(sweep - 2 * Math.PI) > 1e-6) return skip('ELLIPSE (partial)'), []
        if (!(half > 0) || !(ratio > 0)) return skip(type), []
        // An ellipse's centre and axis are in world coordinates.
        const center = { x: numberOf(entity, 10, 0), y: -numberOf(entity, 20, 0) }
        return [
          createEllipseElement({
            ...common, id: nextId(), x: center.x - half, y: center.y - half * ratio, width: half * 2, height: half * ratio * 2,
            rotation: ((((Math.atan2(major.y, major.x) * 180) / Math.PI) % 180) + 180) % 180,
            style: { ...stroke, fill: 'none' },
          }),
        ]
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
        const rotation = -flip * numberOf(entity, 50, 0)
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
      case 'INSERT': {
        const name = first(entity, 2) ?? ''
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
          entity.children.map((attribute) => [first(attribute, 2) ?? '', plainText(first(attribute, 1) ?? '')]).filter(([tag]) => tag),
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
      default:
        return skip(type), []
    }
  }

  const elements = convert(sections.ENTITIES ?? [], 0)
  const document: EditorDocument = {
    ...createEmptyEditorDocument({ nextElementSeq: sequence + 1 }),
    elements,
    ...(units ? { units } : null),
    ...(layers.length ? { layers } : null),
    ...(blocks.length ? { blocks } : null),
  }
  const blockBytes = blocks.length ? new TextEncoder().encode(JSON.stringify(blocks)).length : 0
  return { document, skipped, blockBytes }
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

function readGroups(source: string): Group[] {
  const lines = source.split(/\r\n|\r|\n/)
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  const groups: Group[] = []
  for (let index = 0; index < lines.length; index += 2) {
    const code = lines[index].trim()
    if (!/^-?\d+$/.test(code) || index + 1 >= lines.length) {
      throw new Error(`Not a DXF file, or a broken one: line ${index + 1}.`)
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
        if (name?.code !== 2) throw new Error('DXF section has no name.')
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
    throw new Error('DXF file is cut short: it has no end.')
  }
  if (Object.keys(sections).length === 0) {
    throw new Error('DXF file has no sections.')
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

function looksOf(entity: Entity, layer: EditorLayer | undefined) {
  const index = numberOf(entity, 62, 256)
  const lineName = (first(entity, 6) ?? 'BYLAYER').trim().toUpperCase()
  const weight = numberOf(entity, 370, -1)
  const own = trueColor(entity) ?? (index >= 1 && index <= 255 ? indexedColor(index) : undefined)
  const byLayer: ByLayer = {
    ...(layer && own === undefined ? { color: true } : null),
    ...(layer && lineName === 'BYLAYER' ? { lineType: true } : null),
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
    throw new Error(`DXF file has a value that is not a usable number: ${value.slice(0, 40)}`)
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
    .replace(/\u0001/g, '\\')
    .replace(/\u0002/g, '{')
    .replace(/\u0003/g, '}')
  return bare.split(/\\P|\^J/).map(plainText)
}
