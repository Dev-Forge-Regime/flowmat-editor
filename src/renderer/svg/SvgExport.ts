import type { ImageUrls } from './ImageUrls'
import { getTableExtent } from '../../geometry/Table'
import { drawnPoints } from '../../geometry/Spline'
import { getElementBounds } from '../../geometry/Bounds'
import { isConstructionLine } from '../../geometry/Construction'
import { estimateTextWidth, isTextBlock } from '../../elements/TextLayout'
import { unionBoxes, type Box2 } from '../../geometry/Box2'
import { getPolylineSegments, pointOnArc } from '../../geometry/Arc'
import { getLeaderGeometry } from '../../geometry/Leader'
import { getDimensionGeometry } from '../../geometry/Dimension'
import { toCanvasPoint } from '../../geometry/Placement'
import type { Vec2 } from '../../geometry/Vec2'
import type { EditorDocument } from '../../model/EditorDocument'
import { DEFAULT_TEXT_STYLE, strokeWidthOf, type EditorElement } from '../../model/EditorElement'
import { explodeInserts, type BlockDefinition } from '../../model/Block'
import { applyLayers, type EditorLayer } from '../../model/EditorLayer'
import { CONNECTOR_ARROW_MARKER_ID, formatNumber, toSvgRenderNodes } from './SvgRenderer'
import { ARROW_MARKER, getSvgElementShape, toIdPart, type SvgShape, WIPEOUT_FILL } from './SvgShapes'

export interface SvgFragmentOptions {
  /**
   * Put in front of every id the fragment defines. Give each fragment of one page or file its own prefix.
   * Characters that are not allowed in an id are encoded.
   */
  idPrefix?: string
  /** The document's layers, for hidden layers and `byLayer` looks. `toSvgDocument` takes them from the document. */
  layers?: readonly EditorLayer[]
  /** The colour behind the drawing, which wipeouts are filled with; white when left out. */
  background?: string
  /**
   * How many drawing units one pixel of the output covers, when the fragment is scaled into something else (a sheet).
   * Arrowheads and hatch lines then keep their size in pixels, as line widths do.
   */
  pixel?: number
  /**
   * Line widths and dashes are written as lengths of the drawing, `pixel` times as long, rather than as pixels of
   * wherever the picture is shown. They then look the same however the SVG is scaled, inside another SVG too.
   */
  scaledStrokes?: boolean
  /** The document's blocks, for its inserts. `toSvgDocument` takes them from the document. */
  blocks?: readonly BlockDefinition[]
  /**
   * Where underlays' pictures are. Only `blob:`, `data:image/` (not SVG) and the page's own addresses are written; one
   * without, or with another, is its frame and file name. A file that is to stand on its own needs `data:` addresses.
   */
  images?: ImageUrls
}

export interface SvgFragment {
  /** A `<defs>` element with the arrowhead markers the content refers to, or '' when it needs none. */
  defs: string
  /** A `<g>` with the elements, in canvas coordinates (the camera is not applied). */
  content: string
  /** What the fragment covers in canvas coordinates, or null when it draws nothing. Text width is estimated. */
  bounds: Box2 | null
}

export interface SvgDocumentOptions extends SvgFragmentOptions {
  /** Space around the drawing, in canvas units. Defaults to 16. */
  padding?: number
  /** A colour painted behind the drawing. Transparent when left out. */
  background?: string
}

const DEFAULT_PADDING = 16
/** Keeps sums of coordinates finite. No drawing comes near it. */
const COORDINATE_LIMIT = 1e9

/** The visible elements as SVG text that can be placed inside another `<svg>`. */
export function toSvgFragment(elements: readonly EditorElement[], options: SvgFragmentOptions = {}): SvgFragment {
  const given = toIdPart(options.idPrefix ?? '')
  // An id may not start with a digit or a hyphen.
  const idPrefix = given === '' || /^[A-Za-z_]/.test(given) ? given : `_${given}`
  const markers = new Map<string, { color: string; width: number | null }>()
  const pixel = options.pixel !== undefined && options.pixel > 0 && Number.isFinite(options.pixel) ? options.pixel : 1
  const boxes: Box2[] = []
  const groups: string[] = []

  const nodes = toSvgRenderNodes(
    explodeInserts(applyLayers(elements, options.layers), options.blocks, options.layers).map(toDrawableElement),
  )
  // Construction lines run across what everything else takes up, and add nothing to it.
  const lines = constructionBox(nodes.map((node) => node.element))
  const across = lines && grown(lines, DEFAULT_PADDING)

  for (const { element, transform } of nodes) {
    const shape = getSvgElementShape(element, across, options.images)
    if (!shape) continue

    // The screen colours arrowheads with `context-stroke`, which many SVG programs do not know. A file gets one marker
    // per line colour instead. The colour is part of the id, so two equal ids always mean the same marker.
    const attrs = { ...shape.attrs }
    // Not every program that reads SVG knows variables: a wipeout is the given background, or white paper.
    if (attrs.fill === WIPEOUT_FILL) attrs.fill = options.background ?? '#ffffff'
    for (const key of ['markerStart', 'markerEnd']) {
      if (attrs[key] === undefined) continue
      const color = String(attrs.stroke ?? 'none')
      const width = pixel === 1 ? null : Number(attrs.strokeWidth) * pixel
      const id = `${idPrefix}${CONNECTOR_ARROW_MARKER_ID}-${toIdPart(color)}${width === null ? '' : `-${toIdPart(formatNumber(width))}`}`
      markers.set(id, { color, width })
      attrs[key] = `url(#${id})`
    }

    groups.push(
      writeElement('g', { transform, opacity: element.opacity }, writeShape(prefixIds(options.scaledStrokes ? scaleStrokes({ ...shape, attrs }, pixel) : { ...shape, attrs }, idPrefix, pixel))),
    )
    const box = getDrawnBounds(element)
    if (box) boxes.push(box)
  }

  return {
    defs: markers.size === 0 ? '' : writeElement('defs', {}, [...markers].map(writeArrowMarker).join('')),
    content: writeElement('g', {}, groups.join('')),
    // Construction lines add nothing, except where there is nothing else: then the points that give them are the drawing.
    bounds: boxes.length > 0 ? unionBoxes(boxes) : (lines ?? null),
  }
}

const grown = ({ x, y, width, height }: Box2, by: number): Box2 => ({ x: x - by, y: y - by, width: width + by * 2, height: height + by * 2 })

/** What construction lines are drawn across: the rest of the drawing, or without any, the points that give them. */
function constructionBox(elements: readonly EditorElement[]): Box2 | undefined {
  if (!elements.some(isConstructionLine)) return undefined
  const drawn = elements.flatMap((element) => (isConstructionLine(element) ? [] : (getDrawnBounds(element) ?? [])))
  // With nothing else to go by, round the points that give the lines.
  const boxes = drawn.length > 0 ? drawn : elements.map(getElementBounds)
  return unionBoxes(boxes)
}

/** The document as a stand-alone SVG file whose `viewBox` fits what is drawn. */
export function toSvgDocument(document: EditorDocument, options: SvgDocumentOptions = {}): string {
  const { defs, content, bounds } = toSvgFragment(document.elements, { ...options, layers: document.layers, blocks: document.blocks })
  const padding = Math.max(0, finite(options.padding, DEFAULT_PADDING))
  const box = bounds ?? { x: 0, y: 0, width: 0, height: 0 }
  // A viewBox without area would turn rendering off.
  const x = formatNumber(box.x - padding)
  const y = formatNumber(box.y - padding)
  const width = formatNumber(Math.max(1, box.width + padding * 2))
  const height = formatNumber(Math.max(1, box.height + padding * 2))
  const background = options.background ? writeElement('rect', { x, y, width, height, fill: options.background }) : ''

  return writeElement(
    'svg',
    { xmlns: 'http://www.w3.org/2000/svg', width, height, viewBox: `${x} ${y} ${width} ${height}` },
    defs + background + content,
  )
}

/** Attribute names React spells differently from SVG. */
const SVG_ATTRIBUTE_NAMES: Record<string, string> = {
  fontFamily: 'font-family',
  fontSize: 'font-size',
  fontWeight: 'font-weight',
  markerEnd: 'marker-end',
  markerStart: 'marker-start',
  strokeDasharray: 'stroke-dasharray',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeWidth: 'stroke-width',
  textAnchor: 'text-anchor',
  vectorEffect: 'vector-effect',
}

/** Puts the prefix on the ids a shape defines (hatch patterns) and on its references to them. */
function scaleStrokes(shape: SvgShape, pixel: number): SvgShape {
  // By digits, not places: a width in a drawing in metres is a very small number.
  const scaled = (value: number) => String(Number((value * pixel).toPrecision(6)))
  const { vectorEffect, ...attrs } = shape.attrs
  if (vectorEffect === 'non-scaling-stroke') {
    attrs.strokeWidth = scaled(Number(attrs.strokeWidth ?? 1))
    if (typeof attrs.strokeDasharray === 'string') attrs.strokeDasharray = attrs.strokeDasharray.replace(/[\d.]+/g, (part) => scaled(Number(part)))
  }
  return {
    ...shape,
    attrs: vectorEffect === 'non-scaling-stroke' ? attrs : shape.attrs,
    ...(shape.children ? { children: shape.children.map((child) => scaleStrokes(child, pixel)) } : null),
  }
}

function prefixIds(shape: SvgShape, prefix: string, pixel: number): SvgShape {
  if (!prefix && pixel === 1) return shape
  const attrs = { ...shape.attrs }
  if (shape.tag === 'pattern') attrs.id = `${prefix}${attrs.id}`
  if (typeof attrs.fill === 'string' && attrs.fill.startsWith('url(#flowmat-editor-hatch-')) {
    attrs.fill = `url(#${prefix}${attrs.fill.slice(5)}`
  }
  // The hatch line inside a pattern.
  if (shape.tag === 'pattern') {
    const children = shape.children!.map((line) => ({ ...line, attrs: { ...line.attrs, strokeWidth: 2 * pixel } }))
    return { ...shape, attrs, children }
  }
  return { ...shape, attrs, ...(shape.children ? { children: shape.children.map((child) => prefixIds(child, prefix, pixel)) } : null) }
}

function writeShape(shape: SvgShape): string {
  const children = shape.children?.map(writeShape).join('') ?? (shape.text === undefined ? '' : escapeXml(shape.text))
  return writeElement(shape.tag, shape.attrs, children)
}

/** `children` must already be SVG text; attribute values are escaped here. */
function writeElement(tag: string, attrs: SvgShape['attrs'], children = ''): string {
  const written = Object.entries(attrs)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([name, value]) => {
      const text = typeof value === 'number' ? formatNumber(value) : escapeXml(value)
      return ` ${SVG_ATTRIBUTE_NAMES[name] ?? name}="${text}"`
    })
    .join('')
  return children === '' ? `<${tag}${written}/>` : `<${tag}${written}>${children}</${tag}>`
}

function writeArrowMarker([id, { color, width }]: [string, { color: string; width: number | null }]): string {
  const { viewBox, refX, refY, markerWidth, markerHeight, orient, path } = ARROW_MARKER
  // By default a marker is sized in stroke widths; with a given width it is sized in drawing units instead.
  const size =
    width === null
      ? { markerWidth, markerHeight }
      : { markerWidth: markerWidth * width, markerHeight: markerHeight * width, markerUnits: 'userSpaceOnUse' }
  return writeElement(
    'marker',
    { id, viewBox, refX, refY, ...size, orient },
    writeElement('path', { d: path, fill: color }),
  )
}

/** Characters XML 1.0 cannot hold, lone surrogates included. */
const NOT_XML_CHARS = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu

const XML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

export function escapeXml(value: string): string {
  return value.replace(NOT_XML_CHARS, '').replace(/[&<>"']/g, (char) => XML_ENTITIES[char])
}

function finite(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(COORDINATE_LIMIT, Math.max(-COORDINATE_LIMIT, value))
}

function length(value: unknown, fallback = 0): number {
  return Math.max(0, finite(value, fallback))
}

function opacity(value: unknown): number {
  return Math.min(1, length(value, 1))
}

function point(value: Vec2 | undefined): Vec2 {
  return { x: finite(value?.x), y: finite(value?.y) }
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

/** Document data is untrusted: a copy whose numbers are finite and in range and whose strings are strings. */
function toDrawableElement(element: EditorElement): EditorElement {
  const base = {
    x: finite(element.x),
    y: finite(element.y),
    width: length(element.width),
    height: length(element.height),
    rotation: finite(element.rotation),
    opacity: opacity(element.opacity),
    order: finite(element.order),
  }
  switch (element.type) {
    case 'point':
      return { ...element, ...base, style: drawableStroke(element.style) }
    case 'xline':
    case 'ray':
      return { ...element, ...base, points: (element.points ?? []).map(point), style: drawableStroke(element.style) }
    case 'table': {
      const style = drawableStroke(element.style)
      return {
        ...element,
        ...base,
        columns: (element.columns ?? []).map((size) => length(size)),
        rows: (element.rows ?? []).map((size) => length(size)),
        cells: (element.cells ?? []).map((cell) => ({ ...cell, text: asString(cell.text, '') })),
        style: {
          ...style,
          color: asString(style.color, DEFAULT_TEXT_STYLE.color),
          fontFamily: asString(style.fontFamily, DEFAULT_TEXT_STYLE.fontFamily),
          fontSize: length(style.fontSize, DEFAULT_TEXT_STYLE.fontSize),
          fill: asString(style.fill, 'none'),
        },
      }
    }
    case 'rectangle':
      return { ...element, ...base, cornerRadius: length(element.cornerRadius), style: drawableStroke(element.style, 'fill') }
    case 'ellipse':
      return { ...element, ...base, style: drawableStroke(element.style, 'fill') }
    case 'polygon':
      return { ...element, ...base, points: (element.points ?? []).map(point), style: drawableStroke(element.style, 'fill') }
    case 'polyline':
      return {
        ...element,
        ...base,
        points: (element.points ?? []).map((vertex) => ({ ...point(vertex), bulge: finite(vertex?.bulge) })),
        style: drawableStroke(element.style, 'fill'),
      }
    case 'line':
      return { ...element, ...base, start: point(element.start), end: point(element.end), style: drawableStroke(element.style) }
    case 'freehand':
      return { ...element, ...base, points: (element.points ?? []).map(point), style: drawableStroke(element.style) }
    case 'text':
      return {
        ...element,
        ...base,
        text: asString(element.text, ''),
        wrapWidth: length(element.wrapWidth) || undefined,
        lineSpacing: length(element.lineSpacing) || undefined,
        align: element.align === 'center' || element.align === 'right' ? element.align : undefined,
        style: {
          color: asString(element.style.color, DEFAULT_TEXT_STYLE.color),
          fontFamily: asString(element.style.fontFamily, DEFAULT_TEXT_STYLE.fontFamily),
          fontSize: length(element.style.fontSize, DEFAULT_TEXT_STYLE.fontSize),
          fontWeight: length(element.style.fontWeight, DEFAULT_TEXT_STYLE.fontWeight),
          opacity: opacity(element.style.opacity),
        },
      }
    case 'dimension': {
      const style = drawableStroke(element.style)
      return {
        ...element,
        ...base,
        from: point(element.from),
        to: point(element.to),
        ...(element.vertex ? { vertex: point(element.vertex) } : null),
        offset: finite(element.offset),
        text: typeof element.text === 'string' ? element.text : undefined,
        style: {
          ...style,
          color: asString(style.color, DEFAULT_TEXT_STYLE.color),
          fontFamily: asString(style.fontFamily, DEFAULT_TEXT_STYLE.fontFamily),
          fontSize: length(style.fontSize, DEFAULT_TEXT_STYLE.fontSize),
        },
      }
    }
    case 'leader': {
      const style = drawableStroke(element.style)
      return {
        ...element,
        ...base,
        points: (element.points ?? []).map(point),
        text: typeof element.text === 'string' ? element.text : undefined,
        style: {
          ...style,
          color: asString(style.color, DEFAULT_TEXT_STYLE.color),
          fontFamily: asString(style.fontFamily, DEFAULT_TEXT_STYLE.fontFamily),
          fontSize: length(style.fontSize, DEFAULT_TEXT_STYLE.fontSize),
        },
      }
    }
    default:
      return { ...element, ...base }
  }
}

function drawableStroke<T extends { stroke: string; strokeWidth: number; opacity: number; fill?: string }>(
  style: T,
  fill?: 'fill',
): T {
  return {
    ...style,
    ...(fill ? { fill: asString(style.fill, 'none') } : null),
    stroke: asString(style.stroke, 'none'),
    strokeWidth: length(style.strokeWidth, 1),
    ...((style as { lineWeight?: unknown }).lineWeight === undefined
      ? null
      : { lineWeight: length((style as { lineWeight?: unknown }).lineWeight) }),
    opacity: opacity(style.opacity),
  }
}

/** The box in canvas coordinates around what an element paints, rotation and stroke included. */
function getDrawnBounds(element: EditorElement): Box2 | null {
  const radians = (element.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const centerX = element.width / 2
  const centerY = element.height / 2
  const toCanvas = toCanvasPoint(element)
  const around = (points: readonly Vec2[], margin: number): Box2 | null => {
    if (points.length === 0) return null
    const placed = points.map(toCanvas)
    return unionBoxes(placed.map(({ x, y }) => ({ x: x - margin, y: y - margin, width: margin * 2, height: margin * 2 })))
  }
  const corners = (x: number, y: number, width: number, height: number): Vec2[] => [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ]

  switch (element.type) {
    case 'rectangle': {
      if (element.width === 0 || element.height === 0) return null
      const half = strokeReach(element.style)
      return around(corners(-half, -half, element.width + half * 2, element.height + half * 2), 0)
    }
    case 'ellipse': {
      if (element.width === 0 || element.height === 0) return null
      const radiusX = centerX + strokeReach(element.style)
      const radiusY = centerY + strokeReach(element.style)
      const halfWidth = Math.hypot(radiusX * cos, radiusY * sin)
      const halfHeight = Math.hypot(radiusX * sin, radiusY * cos)
      const center = toCanvas({ x: centerX, y: centerY })
      return { x: center.x - halfWidth, y: center.y - halfHeight, width: halfWidth * 2, height: halfHeight * 2 }
    }
    case 'polygon':
      // A mitred corner reaches at most four half stroke widths (the default miter limit).
      return around(element.points, strokeReach(element.style) * 4)
    case 'polyline': {
      if (element.points.length < 2) return null
      const half = strokeReach(element.style)
      const outline = getPolylineSegments(drawnPoints(element), element.closed).flatMap(({ start, end, arc }) =>
        // Short chords along an arc are enough for a box, and they turn with the element.
        arc ? Array.from({ length: 33 }, (_, index) => pointOnArc(arc, index / 32)) : [start, end],
      )
      return around(outline, half)
    }
    case 'line':
    case 'freehand': {
      const points = element.type === 'line' ? [element.start, element.end] : element.points
      // A path with a single point paints nothing.
      if (points.length < 2) return null
      const { style } = element
      const arrows = [
        ...(style.startArrow === 'arrow' ? arrowCorners(points[0], points[1], strokeWidthOf(style)) : []),
        ...(style.endArrow === 'arrow' ? arrowCorners(points[points.length - 1], points[points.length - 2], strokeWidthOf(style)) : []),
      ]
      const line = around(points, strokeReach(style))!
      const heads = around(arrows, 0)
      return heads ? unionBoxes([line, heads]) : line
    }
    case 'text': {
      if (element.text.trim() === '') return null
      const { fontSize } = element.style
      // A text laid out in lines has a box that holds it; a single line may run past the box it was given.
      const wide = isTextBlock(element) ? element.width : Math.max(element.width, estimateTextWidth(element.text, fontSize))
      return around(corners(0, 0, wide, Math.max(element.height, fontSize * 1.3)), 0)
    }
    case 'dimension': {
      const { line, arc, extensions, arrows, textAngle, runs } = getDimensionGeometry(element)
      const drawn = arc ? Array.from({ length: 33 }, (_, index) => pointOnArc(arc, index / 32)) : (line ?? [])
      const lines = around([...drawn, ...extensions.flat()], strokeReach(element.style))
      const heads = arrows.length > 0 ? [around(arrows.flat(), 0)!] : []
      const radians = (textAngle * Math.PI) / 180
      // Each piece's box, turned about the middle of its baseline.
      const textBox = runs.flatMap(({ text, at, size }) => {
        const half = estimateTextWidth(text, size) / 2
        return corners(-half, -size, half * 2, size * 1.3).map(({ x, y }) => ({
          x: at.x + x * Math.cos(radians) - y * Math.sin(radians),
          y: at.y + x * Math.sin(radians) + y * Math.cos(radians),
        }))
      })
      return unionBoxes([...(lines ? [lines] : []), ...heads, around(textBox, 0)!])
    }
    case 'leader': {
      if (element.points.length < 2) return null
      const { path, arrow, textCorners, branches } = getLeaderGeometry(element)
      const lines = [path, ...branches.map((branch) => branch.path)].map((line) => around(line, strokeReach(element.style))!)
      const rest = [arrow, textCorners, ...branches.map((branch) => branch.arrow)]
      return unionBoxes([...lines, ...rest.flatMap((corners) => (corners ? [around(corners, 0)!] : []))])
    }
    case 'point':
      return around([{ x: 0, y: 0 }], strokeReach(element.style))
    case 'table': {
      const { x, y, width, height } = getTableExtent(element)
      const half = strokeReach(element.style)
      return around(corners(x - half, y - half, width + half * 2, height + half * 2), 0)
    }
    default:
      // Construction lines add nothing to the bounds.
      return null
  }
}

function strokeReach(style: { stroke: string; strokeWidth: number; lineWeight?: number }): number {
  return style.stroke === 'none' ? 0 : strokeWidthOf(style) / 2
}

/** The corners of the arrowhead at `tip` of a segment coming from `from`. */
function arrowCorners(tip: Vec2, from: Vec2, strokeWidth: number): Vec2[] {
  const distance = Math.hypot(tip.x - from.x, tip.y - from.y)
  const ux = distance === 0 ? 1 : (tip.x - from.x) / distance
  const uy = distance === 0 ? 0 : (tip.y - from.y) / distance
  const { viewBoxSize, refX, markerWidth, markerHeight } = ARROW_MARKER
  const unit = (markerWidth / viewBoxSize) * strokeWidth
  const ahead = (viewBoxSize - refX) * unit
  const behind = refX * unit
  const side = (markerHeight / 2) * strokeWidth
  return [
    { x: tip.x + ux * ahead, y: tip.y + uy * ahead },
    { x: tip.x - ux * behind - uy * side, y: tip.y - uy * behind + ux * side },
    { x: tip.x - ux * behind + uy * side, y: tip.y - uy * behind - ux * side },
  ]
}
