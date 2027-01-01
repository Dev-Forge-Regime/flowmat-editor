import { TOLERANCE_TEXT_RATIO } from '../geometry/Unverified'
import { explodeTable } from '../model/Table'
import { getSpline, splineCurve } from '../geometry/Spline'
import { isConstructionLine } from '../geometry/Construction'
import { getElementPath } from '../edit/Path'
import type { PolylineVertex } from '../geometry/Arc'
import { getElementBounds } from '../geometry/Bounds'
import { boxFromPoints, unionBoxes, type Box2 } from '../geometry/Box2'
import { getDimensionGeometry, triangles, getDimensionLine, tolerancePlaces } from '../geometry/Dimension'
import { getLeaderGeometry } from '../geometry/Leader'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import { CAP_TOP, isTextBlock, layoutText } from '../elements/TextLayout'
import { getBlockById, getInsertionPoint, placeAttributes, type AttributeDefinition, type BlockDefinition } from '../model/Block'
import type { EditorDocument } from '../model/EditorDocument'
import { fromPaper } from '../model/PaperSize'
import { paperSizeOf } from '../model/Layout'
import { translateElement } from '../geometry/Transform'
import { PIXELS_PER_MILLIMETRE, type ByLayer, type DimensionElement, type EditorElement, type Hatch, type InsertElement, type LeaderElement, type PolylineElement, type SplineDefinition, type TableElement, type TextElement } from '../model/EditorElement'
import type { EditorLayer } from '../model/EditorLayer'
import { arcToAngles, CAP_HEIGHT, colorIndex, LINE_TYPES, UNIT_CODES, Writer } from './DxfWriter'

/** Why something is not in a drawing as it was. */
export type DxfNoteReason =
  | 'left-out'
  | 'hidden-left-out'
  | 'group-left-out'
  | 'arrowhead-left-out'
  | 'opacity-left-out'
  | 'attribute-name-changed'
  /** `id` is the layer's. */
  | 'layer-renamed'
  /** A table is written as a block of its lines and texts. */
  | 'table-as-block'
  /** The colour behind a table is not drawn. */
  | 'table-fill-left-out'
  /** An underlay's file is not in the DXF, only its name: it has to be handed over beside it. */
  | 'image-file-separate'

export interface DxfNote {
  id: string
  reason: DxfNoteReason
}

/** The application id of the extended data that ties a hatch to the outline it fills. */
export const APP_ID = 'FLOWMAT'

/** Line weights DXF knows, in hundredths of a millimetre. */
const WEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211]
const DEFAULT_WEIGHT = -3
const INK = new Set(['#000', '#000000', '#111827', 'black'])
const WHITE = new Set(['#fff', '#ffffff', 'white'])
const NINE = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#000000', '#808080', '#c0c0c0']
/** Objects whose handles are fixed; the rest are numbered after them. */
const FIXED = { root: 'A', groups: 'B', layouts: 'C', model: 'D', paper: 'E', modelLayout: 'F', paperLayout: '10' }

const weightOf = (millimetres: number | undefined) =>
  millimetres === undefined
    ? DEFAULT_WEIGHT
    : WEIGHTS.reduce((best, weight) => (Math.abs(weight - millimetres * 100) < Math.abs(best - millimetres * 100) ? weight : best))

/**
 * The width an element's own style draws at, in millimetres: its `lineWeight`, else its `strokeWidth`, which is in CSS
 * pixels and prints at that size. The usual width of 1 is left to the reader's default.
 */
function millimetresOf({ lineWeight, strokeWidth }: { lineWeight?: number; strokeWidth: number }): number | undefined {
  if (lineWeight !== undefined) return lineWeight
  return strokeWidth === 1 || !(strokeWidth >= 0) ? undefined : strokeWidth / PIXELS_PER_MILLIMETRE
}

/** A colour as its index and, where the nine standard ones cannot say it, itself. */
function writeColor(out: Writer, color: string | undefined): void {
  const value = (color ?? '').trim().toLowerCase()
  if (value === '' || INK.has(value)) {
    out.pair(62, 7)
    return
  }
  out.pair(62, colorIndex(value))
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value)?.[1]
  if (hex && !NINE.includes(value)) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex
    out.pair(420, parseInt(full, 16))
  }
}

interface Look {
  layer: string
  color: string
  lineType: string
  weight: number
  byLayer?: ByLayer
}

interface Target {
  out: Writer
  /** The block record the entities belong to. */
  owner: string
  /** On a layout's paper, not in the model. */
  paper?: boolean
}

/** Names as DXF allows them: without the characters it forbids, and unlike each other whatever their case. */
function uniqueName(name: string, taken: Set<string>, fallback: string): string {
  const base = name.replace(/[<>/\\":;?*|=`\u0000-\u001F\u007F]/g, '_').trim().slice(0, 240) || fallback
  let unique = base
  for (let copy = 2; taken.has(unique.toUpperCase()) || unique.startsWith('*'); copy += 1) {
    unique = `${base.replace(/^\*+/, '_')}_${copy}`
  }
  taken.add(unique.toUpperCase())
  return unique
}

/** One line of text, as it is: from release 2007 a DXF file is UTF-8. Control characters would break its lines. */
const text = (value: string) => value.replace(/[\u0000-\u001F\u007F]+/g, ' ')

/** AutoCAD's own stroke font has no Hangul; a drawing with Korean in it asks for one that does. */
const fontFor = (document: EditorDocument) => (/[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/.test(JSON.stringify(document)) ? 'malgun.ttf' : 'txt')

export const hasFill = ({ style }: TableElement) => style.fill !== undefined && style.fill !== 'none' && style.fill !== 'transparent'

/** The most extended data an object may carry is 16 KB; some of it is the application's name and codes. */
const MOST_XDATA = 16_000
/** A string of extended data holds 255 bytes. */
const XDATA_STRING = 250

/** A string in pieces that extended data can hold, or null when it is too long for it. */
function xdataPieces(value: string): string[] | null {
  const encoder = new TextEncoder()
  const pieces = ['']
  let held = 0
  let total = 0
  // JSON leaves a delete character as it is, and a DXF line should not hold one.
  for (const char of value.replace(/\u007F/g, '\\u007f')) {
    const bytes = encoder.encode(char).length
    if (held + bytes > XDATA_STRING) {
      pieces.push('')
      held = 0
    }
    pieces[pieces.length - 1] += char
    held += bytes
    total += bytes
  }
  // Each string also takes its group code.
  return total + pieces.length * 3 <= MOST_XDATA ? pieces : null
}

/** MTEXT reads braces and backslashes as formatting. */
const mtext = (value: string) => text(value).replace(/[\\{}]/g, (char) => `\\${char}`)
/** A caret begins a code too: with a space after it, it is a caret. */
const letters = (value: string) => mtext(value).replace(/\^/g, '^ ')

/**
 * DIMPOST: `<>` marks where the value goes. It is read as MTEXT is, so the words are written as letters, not codes, and a
 * `<>` in the prefix is parted so that it is not taken for the mark. Empty where there is nothing to add.
 */
function dimensionPost({ prefix, suffix }: { prefix?: string; suffix?: string }): string {
  if (!prefix && !suffix) return ''
  return `${letters(prefix ?? '').replace(/<>/g, '<{}>')}<>${letters(suffix ?? '')}`
}

/**
 * The document as an AutoCAD 2007 drawing (AC1021), UTF-8: layers, blocks and their attributes, hatching and fills, line weights,
 * true colours and dimensions that stay dimensions.
 */
export function writeModernDxf(document: EditorDocument): { dxf: string; notes: DxfNote[] } {
  const notes: DxfNote[] = []
  const note = (id: string, reason: DxfNoteReason) => {
    if (!notes.some((entry) => entry.id === id && entry.reason === reason)) notes.push({ id, reason })
  }
  let next = 0x100
  const handle = () => (next += 1).toString(16).toUpperCase()

  const layerTaken = new Set(['0', 'DEFPOINTS'])
  const layerNames = new Map((document.layers ?? []).map((layer) => [layer.id, uniqueName(layer.name, layerTaken, 'LAYER')]))
  const layers = new Map((document.layers ?? []).map((layer) => [layer.id, layer]))
  const blockTaken = new Set<string>(['_DOT', '_NONE'])
  const blockNames = new Map((document.blocks ?? []).map((block) => [block.id, uniqueName(block.name, blockTaken, 'BLOCK')]))

  const styleTaken = new Set(['STANDARD'])
  const styleNames = new Map((document.dimensionStyles ?? []).map((style) => [style.id, uniqueName(style.name, styleTaken, 'STYLE')]))
  const styleNameOf = (element: DimensionElement | LeaderElement) => (element.styleId && styleNames.get(element.styleId)) || 'Standard'

  /** The variables of an element's lettering beside its height, among what it sets over its style. */
  function writeStyleLengths(out: Writer, element: DimensionElement | LeaderElement) {
    const { style } = element
    const size = style.fontSize
    const arrow = style.arrowSize ?? size * 0.7
    out.pair(1070, 41).pair(1040, arrow)
    const tick = style.arrow === 'tick' ? arrow : 0
    if (tick > 0 || element.styleId !== undefined) out.pair(1070, 142).pair(1040, tick)
    // With the scale set to 1 here, the style's own lengths would be read at 1:1: in a style, all are said.
    for (const [code, value, usual] of [
      [42, style.extensionOffset, size * 0.15], [43, style.baselineSpacing, 1.5 * CAP_HEIGHT * size],
      [44, style.extensionBeyond, size * 0.25], [147, style.textGap, size * 0.3],
    ] as const) {
      if (value !== undefined || element.styleId !== undefined) out.pair(1070, code).pair(1040, value ?? usual)
    }
    // Said where the element has a dot or nothing, or a usual arrow where its style has one of those.
    const named = document.dimensionStyles?.find((entry) => entry.id === element.styleId)
    if (element.type === 'dimension' && element.kind !== 'angular') {
      // Said where the style says otherwise too, or a reader would take the style's.
      if (element.style.factor !== undefined || named?.factor !== undefined) out.pair(1070, 144).pair(1040, element.style.factor ?? 1)
      const post = dimensionPost(element.style)
      if (post || (named && dimensionPost(named))) out.pair(1070, 3).pair(1000, text(post))
      const tolerance = element.style.tolerance
      if (tolerance || named?.tolerance) {
        out.pair(1070, 71).pair(1070, tolerance && !tolerance.limits ? 1 : 0).pair(1070, 72).pair(1070, tolerance?.limits ? 1 : 0)
        out.pair(1070, 47).pair(1040, tolerance?.upper ?? 0).pair(1070, 48).pair(1040, tolerance?.lower ?? 0)
        out.pair(1070, 272).pair(1070, tolerance ? tolerancePlaces(tolerance, element.precision) : (element.precision ?? 2)).pair(1070, 146).pair(1040, TOLERANCE_TEXT_RATIO)
      }
    }
    const own = headHandle(style.arrow)
    const inStyle = headHandle(document.dimensionStyles?.find((entry) => entry.id === element.styleId)?.arrow)
    if (own !== '0' || inStyle !== '0') out.pair(1070, element.type === 'leader' ? 341 : 342).pair(1005, own)
  }

  // A dot and no arrowhead are blocks that DXF knows by name; a style or an element points at one by its handle.
  const annotations = [...document.elements, ...(document.blocks ?? []).flatMap((block) => block.elements)]
  const heads = new Set(
    [
      ...(document.dimensionStyles ?? []).map((style) => style.arrow),
      ...annotations.map((element) => (element.type === 'dimension' || element.type === 'leader' ? element.style.arrow : undefined)),
    ].filter((arrow): arrow is 'dot' | 'none' => arrow === 'dot' || arrow === 'none'),
  )
  const arrowRecords = new Map([...heads].map((arrow) => [arrow, handle()]))
  /** The handle of the arrowhead's block; 0 is the usual arrow. */
  const headHandle = (arrow: string | undefined) => (arrow === 'dot' || arrow === 'none' ? arrowRecords.get(arrow)! : '0')

  /** The blocks written for tables. */
  const tableBlocks: { name: string; record: string; body: Writer }[] = []
  /** The blocks written for dimensions, which hold what each shows. */
  const pictures: { name: string; record: string; body: Writer }[] = []

  function lookOf(element: EditorElement, color: string, lineType: string, weight: number | undefined): Look {
    const layer: EditorLayer | undefined = element.layerId != null ? layers.get(element.layerId) : undefined
    return {
      layer: (layer && layerNames.get(layer.id)) || '0',
      color,
      lineType,
      weight: weightOf(weight),
      byLayer: element.byLayer,
    }
  }

  function head({ out, owner, paper }: Target, type: string, look: Look, subclass?: string, id = handle()): Writer {
    out.pair(0, type).pair(5, id).pair(330, owner).pair(100, 'AcDbEntity')
    if (paper) out.pair(67, 1)
    out.pair(8, text(look.layer))
    out.pair(6, look.byLayer?.lineType ? 'BYLAYER' : look.lineType)
    if (look.byLayer?.color) out.pair(62, 256)
    else writeColor(out, look.color)
    out.pair(370, look.byLayer?.lineWeight ? -1 : look.weight)
    if (subclass) out.pair(100, subclass)
    return out
  }

  function writeText(target: Target, look: Look, at: Vec2, height: number, value: string, rotation: number, centred = false) {
    const out = head(target, 'TEXT', look, 'AcDbText')
    out.point(at).pair(40, height).pair(1, text(value)).pair(50, rotation).pair(7, 'Standard')
    if (centred) out.pair(72, 1).point(at, 11)
    out.pair(100, 'AcDbText')
  }

  /** Lines of text as one MTEXT, which breaks them at its width itself. */
  function writeTextBlock(target: Target, element: TextElement) {
    const { x } = layoutText(element)
    // Placed by the top of its first capitals.
    const at = toCanvasPoint(element)({ x, y: element.style.fontSize * CAP_TOP })
    const out = head(target, 'MTEXT', lookOf(element, element.style.color, 'CONTINUOUS', undefined), 'AcDbMText')
    out.point(at).pair(40, element.style.fontSize * CAP_HEIGHT).pair(41, element.wrapWidth ?? 0)
    out.pair(71, { left: 1, center: 2, right: 3 }[element.align ?? 'left'])
    writeParagraphs(out, element.text)
    out.pair(7, 'Standard').pair(50, -element.rotation)
    out.pair(73, 1).pair(44, element.lineSpacing ?? 1)
  }

  /** MTEXT's content: `\P` between lines. A long one is given in pieces of 250, the last under its own code. */
  function writeParagraphs(out: Writer, value: string) {
    const whole = value.split('\n').map(letters).join('\\P')
    const pieces = whole.match(/[\s\S]{1,250}/g) ?? ['']
    for (const piece of pieces.slice(0, -1)) out.pair(3, piece)
    out.pair(1, pieces[pieces.length - 1])
  }

  function writeOutline(target: Target, look: Look, points: readonly PolylineVertex[], closed: boolean, id?: string) {
    const out = head(target, 'LWPOLYLINE', look, 'AcDbPolyline', id)
    out.pair(90, points.length).pair(70, closed ? 1 : 0)
    for (const vertex of points) {
      out.pair(10, vertex.x).pair(20, -vertex.y)
      if (vertex.bulge) out.pair(42, vertex.bulge)
    }
  }

  /** One HATCH over an outline: solid, or lines; `outline` is the handle of the entity it fills, if that is written. */
  function writeHatch(
    target: Target,
    element: Extract<EditorElement, { type: 'rectangle' | 'ellipse' | 'polygon' | 'polyline' }>,
    look: Look,
    fill: { color: string } | { hatch: Hatch },
    outline: string | null,
  ) {
    const hatch = 'hatch' in fill ? fill.hatch : null
    const color = hatch ? (hatch.color ?? element.style.stroke) : (fill as { color: string }).color
    const out = head(target, 'HATCH', { ...look, color, byLayer: { ...look.byLayer, color: look.byLayer?.color && !hatch?.color && Boolean(hatch) } }, 'AcDbHatch')
    out.pair(10, 0).pair(20, 0).pair(30, 0).pair(210, 0).pair(220, 0).pair(230, 1)
    out.pair(2, hatch ? '_USER' : 'SOLID').pair(70, hatch ? 0 : 1).pair(71, 0).pair(91, 1)
    const place = toCanvasPoint(element)
    if (element.type === 'ellipse') {
      const along = element.width >= element.height
      const long = Math.max(element.width, element.height) / 2
      const center = place({ x: element.width / 2, y: element.height / 2 })
      const radians = (((element.rotation + (along ? 0 : 90)) % 360) * Math.PI) / 180
      out.pair(92, 1).pair(93, 1).pair(72, 3).pair(10, center.x).pair(20, -center.y)
      out.pair(11, Math.cos(radians) * long).pair(21, -Math.sin(radians) * long)
      out.pair(40, Math.min(element.width, element.height) / 2 / long).pair(50, 0).pair(51, 360).pair(73, 1)
    } else {
      const points = getElementPath(element)!.points
      const bulged = points.some((point) => point.bulge)
      out.pair(92, 3).pair(72, bulged ? 1 : 0).pair(73, 1).pair(93, points.length)
      for (const vertex of points) {
        out.pair(10, vertex.x).pair(20, -vertex.y)
        if (bulged) out.pair(42, vertex.bulge ?? 0)
      }
    }
    out.pair(97, 0).pair(75, 0).pair(76, hatch ? 0 : 1)
    if (hatch) {
      // Pattern lines turn with the shape, and DXF measures the other way round.
      const angle = -(hatch.angle + element.rotation)
      const lines = hatch.pattern === 'cross' ? [angle, angle + 90] : [angle]
      out.pair(52, angle).pair(41, hatch.spacing).pair(77, hatch.pattern === 'cross' ? 1 : 0).pair(78, lines.length)
      for (const line of lines) {
        const radians = (line * Math.PI) / 180
        out.pair(53, line).pair(43, 0).pair(44, 0)
        out.pair(45, -Math.sin(radians) * hatch.spacing).pair(46, Math.cos(radians) * hatch.spacing).pair(79, 0)
      }
    }
    out.pair(98, 0)
    if (outline) out.pair(1001, APP_ID).pair(1005, outline)
  }

  /** A SPLINE with its knots and control points, and its fit points where it has them. */
  function writeSpline(target: Target, look: Look, element: PolylineElement, spline: SplineDefinition, id: string) {
    const place = toCanvasPoint(element)
    const curve = splineCurve(spline, element.closed)!
    const fit = spline.fit ?? []
    const out = head(target, 'SPLINE', look, 'AcDbSpline', id)
    out.pair(210, 0).pair(220, 0).pair(230, 1)
    // Flags: 1 closed, 4 rational, 8 planar.
    out.pair(70, 8 | (element.closed ? 1 : 0) | (curve.weights.length ? 4 : 0)).pair(71, curve.degree)
    out.pair(72, curve.knots.length).pair(73, curve.points.length).pair(74, fit.length).pair(42, 1e-9).pair(43, 1e-10)
    for (const knot of curve.knots) out.pair(40, knot)
    for (const weight of curve.weights) out.pair(41, weight)
    for (const point of curve.points) out.point(place(point))
    for (const point of fit) out.point(place(point), 11)
  }

  function writeShape(target: Target, element: Extract<EditorElement, { type: 'rectangle' | 'ellipse' | 'polygon' | 'polyline' }>) {
    const { style } = element
    const stroked = style.stroke !== 'none'
    const look = lookOf(element, style.stroke, LINE_TYPES[style.strokeStyle] ?? 'CONTINUOUS', millimetresOf(style))
    const closed = element.type === 'rectangle' || element.type === 'ellipse' || element.closed
    const path = element.type === 'ellipse' ? null : getElementPath(element)
    if (element.type === 'ellipse' ? !(element.width > 0 && element.height > 0) : !path || path.points.length < 2) {
      note(element.id, 'left-out')
      return
    }

    const outline = stroked ? handle() : null
    const fill = style.fill.trim().toLowerCase()
    // Fills and hatching come first, so that the outline is drawn over them. A white fill would print as black.
    if (closed && fill !== 'none' && fill !== 'transparent' && !WHITE.has(fill)) {
      writeHatch(target, element, look, { color: style.fill }, outline)
    }
    if (closed && style.hatch && style.hatch.spacing > 0) writeHatch(target, element, look, { hatch: style.hatch }, outline)
    if (!outline) return

    const spline = element.type === 'polyline' ? getSpline(element) : null
    if (spline) {
      writeSpline(target, look, element as PolylineElement, spline, outline)
      return
    }
    if (element.type !== 'ellipse') {
      writeOutline(target, look, path!.points, path!.closed, outline)
      return
    }
    const place = toCanvasPoint(element)
    const center = place({ x: element.width / 2, y: element.height / 2 })
    if (element.width === element.height) {
      head(target, 'CIRCLE', look, 'AcDbCircle', outline).point(center).pair(40, element.width / 2)
      return
    }
    const along = element.width > element.height
    const long = Math.max(element.width, element.height) / 2
    const radians = ((element.rotation + (along ? 0 : 90)) * Math.PI) / 180
    const out = head(target, 'ELLIPSE', look, 'AcDbEllipse', outline)
    out.point(center).pair(11, Math.cos(radians) * long).pair(21, -Math.sin(radians) * long).pair(31, 0)
    out.pair(40, Math.min(element.width, element.height) / 2 / long).pair(41, 0).pair(42, 2 * Math.PI)
  }

  function writeDimension(target: Target, element: DimensionElement) {
    const { style } = element
    const place = toCanvasPoint(element)
    const geometry = getDimensionGeometry(element)
    const look = lookOf(element, style.stroke, 'CONTINUOUS', millimetresOf(style))
    const textLook = { ...look, color: style.color }

    const name = `*D${pictures.length + 1}`
    const picture = { name, record: handle(), body: new Writer() }
    pictures.push(picture)
    const drawn: Target = { out: picture.body, owner: picture.record }
    for (const [a, b] of [...(geometry.line ? [geometry.line] : []), ...geometry.extensions]) {
      head(drawn, 'LINE', look, 'AcDbLine').point(place(a)).point(place(b), 11)
    }
    if (geometry.arc) {
      const { arc } = geometry
      const [center, from, to] = arcToAngles({ ...arc, center: place(arc.center), startAngle: arc.startAngle + (element.rotation * Math.PI) / 180 })
      head(drawn, 'ARC', look, 'AcDbCircle').point(center).pair(40, arc.radius).pair(100, 'AcDbArc').pair(50, from).pair(51, to)
    }
    for (const [a, b, c] of geometry.arrows.flatMap((corners) => triangles(corners.map(place)))) {
      head(drawn, 'SOLID', look, 'AcDbTrace').point(a).point(b, 11).point(c, 12).point(c, 13)
    }
    const at = place(geometry.textAt)
    const turn = -(geometry.textAngle + element.rotation)
    // Each piece placed by the middle of its baseline.
    for (const run of geometry.runs) {
      head(drawn, 'MTEXT', textLook, 'AcDbMText')
        .point(place(run.at)).pair(40, run.size * CAP_HEIGHT).pair(41, 0).pair(71, 8).pair(1, letters(run.text)).pair(50, turn)
    }

    const out = head(target, 'DIMENSION', textLook, 'AcDbDimension')
    const types = { linear: 0, aligned: 1, angular: 5, radius: 4, diameter: 3, ordinate: 6 }
    const [from, to] = [place(element.from), place(element.to)]
    const vertex = element.vertex ? place(element.vertex) : from
    const definition =
      element.kind === 'radius'
        ? from
        : element.kind === 'diameter'
          ? place({ x: 2 * element.from.x - element.to.x, y: 2 * element.from.y - element.to.y })
        : element.kind === 'ordinate'
          ? vertex
        : element.kind === 'angular'
          ? place({
              x: geometry.arc!.center.x + geometry.arc!.radius * Math.cos(geometry.arc!.startAngle + geometry.arc!.sweep / 2),
              y: geometry.arc!.center.y + geometry.arc!.radius * Math.sin(geometry.arc!.startAngle + geometry.arc!.sweep / 2),
            })
          : place(getDimensionLine(element)[1])
    // 64 says an ordinate writes how far across.
    const across = element.kind === 'ordinate' && element.axis !== 'vertical' ? 64 : 0
    out.pair(2, name).point(definition).point(at, 11).pair(70, 32 | across | types[element.kind]).pair(71, 8)
    if (element.text !== undefined) out.pair(1, letters(element.text))
    out.pair(3, text(styleNameOf(element)))
    // A turned ordinate measures along turned axes: 51 is how far the drawing's x axis is from them, as DXF has it.
    const axes = ((element.rotation % 360) + 360) % 360
    if (element.kind === 'ordinate' && axes > 1e-9) out.pair(51, axes)
    if (element.kind === 'radius') {
      out.pair(100, 'AcDbRadialDimension').point(to, 15).pair(40, 0)
    } else if (element.kind === 'diameter') {
      out.pair(100, 'AcDbDiametricDimension').point(to, 15).pair(40, 0)
    } else if (element.kind === 'ordinate') {
      out.pair(100, 'AcDbOrdinateDimension').point(from, 13).point(to, 14)
    } else if (element.kind === 'angular') {
      out.pair(100, 'AcDb3PointAngularDimension').point(from, 13).point(to, 14).point(vertex, 15)
    } else {
      out.pair(100, 'AcDbAlignedDimension').point(from, 13).point(to, 14)
      if (element.kind === 'linear') {
        out.pair(50, -(element.rotation + (element.axis === 'vertical' ? 90 : 0))).pair(100, 'AcDbRotatedDimension')
      }
    }
    // What this dimension has of its own, over its style: the scale and text height, and its decimal places.
    out.pair(1001, 'ACAD').pair(1000, 'DSTYLE').pair(1002, '{')
    out.pair(1070, 40).pair(1040, 1).pair(1070, 140).pair(1040, style.fontSize * CAP_HEIGHT)
    writeStyleLengths(out, element)
    if (element.precision !== undefined) out.pair(1070, 271).pair(1070, element.precision)
    out.pair(1002, '}')
  }

  /** A tag as DXF takes it: without spaces. */
  function tagOf(name: string, id: string): string {
    const tag = name.replace(/\s+/g, '_')
    if (tag !== name) note(id, 'attribute-name-changed')
    return text(tag)
  }

  /** A LEADER with its note as an MTEXT it names; the landing is written as its last piece. */
  function writeLeader(target: Target, element: LeaderElement) {
    const { style } = element
    const place = toCanvasPoint(element)
    const geometry = getLeaderGeometry(element)
    const look = lookOf(element, style.stroke, LINE_TYPES[style.strokeStyle] ?? 'CONTINUOUS', millimetresOf(style))
    const noted = geometry.lines.length > 0
    const height = style.fontSize * CAP_HEIGHT
    const noteId = noted ? handle() : null

    const leaderId = handle()
    const writeLine = (id: string, path: readonly Vec2[], arrow: boolean, annotation: string | null, tag: string[]) => {
      const out = head(target, 'LEADER', look, 'AcDbLeader', id)
      out.pair(3, text(styleNameOf(element))).pair(71, arrow ? 1 : 0).pair(72, 0).pair(73, annotation ? 0 : 3).pair(74, 1).pair(75, 0)
      out.pair(40, height).pair(41, 0).pair(76, path.length)
      for (const point of path) out.point(place(point))
      if (annotation) out.pair(340, annotation)
      out.pair(1001, 'ACAD').pair(1000, 'DSTYLE').pair(1002, '{')
      out.pair(1070, 40).pair(1040, 1).pair(1070, 140).pair(1040, height)
      writeStyleLengths(out, element)
      out.pair(1002, '}')
      // Other programs see leaders of their own; this says whose they are.
      if (tag.length > 0) {
        out.pair(1001, APP_ID).pair(1000, tag[0])
        if (tag[1]) out.pair(1005, tag[1])
      }
    }
    writeLine(leaderId, geometry.path, geometry.arrow !== null, noteId, geometry.balloon ? ['BALLOON'] : [])
    // Each further line is a leader of its own to other programs, without a note.
    for (const branch of geometry.branches) writeLine(handle(), branch.path, branch.arrow !== null, null, ['BRANCH', leaderId])
    if (geometry.balloon) {
      const circle = head(target, 'CIRCLE', look, 'AcDbCircle')
      circle.point(place(geometry.balloon.center)).pair(40, geometry.balloon.radius)
      circle.pair(1001, APP_ID).pair(1000, 'BALLOON-CIRCLE').pair(1005, leaderId)
    }
    if (!noteId) return

    // Placed by the top of its first capitals, at the end it starts or ends by.
    const radians = (geometry.textAngle * Math.PI) / 180
    const at = place({ x: geometry.textAt.x + height * Math.sin(radians), y: geometry.textAt.y - height * Math.cos(radians) })
    const words = head(target, 'MTEXT', { ...look, color: style.color }, 'AcDbMText', noteId)
    words.point(at).pair(40, height).pair(41, 0).pair(71, { start: 1, middle: 2, end: 3 }[geometry.anchor])
    writeParagraphs(words, geometry.lines.join('\n'))
    words.pair(7, 'Standard').pair(50, -(element.rotation + geometry.textAngle)).pair(73, 1).pair(44, 1)
  }

  /**
   * No ACAD_TABLE, which a reader needs a table style for: a block of the table's lines and texts, and an insert of it.
   * The definition goes along as extended data where that can hold it, for this editor to read the table again.
   */
  function writeTable(target: Target, element: TableElement) {
    const name = uniqueName(`FLOWMAT_TABLE_${tableBlocks.length + 1}`, blockTaken, 'FLOWMAT_TABLE')
    const table = { name, record: handle(), body: new Writer() }
    tableBlocks.push(table)
    writeElements({ out: table.body, owner: table.record }, explodeTable(element))

    const look = lookOf(element, element.style.stroke, 'CONTINUOUS', undefined)
    const out = head(target, 'INSERT', { ...look, byLayer: { color: true, lineType: true, lineWeight: true } }, 'AcDbBlockReference')
    // DXF turns a block about its insertion point, so that is where the turned top left corner is.
    out.pair(2, text(name)).point(toCanvasPoint(element)({ x: 0, y: 0 }))
    out.pair(41, 1).pair(42, 1).pair(43, 1).pair(50, -element.rotation)
    note(element.id, 'table-as-block')
    if (hasFill(element)) note(element.id, 'table-fill-left-out')

    const { columns, rows, cells, style, byLayer } = element
    const pieces = xdataPieces(JSON.stringify({ columns, rows, cells, style, byLayer }))
    if (!pieces) return
    out.pair(1001, APP_ID).pair(1000, 'TABLE')
    for (const piece of pieces) out.pair(1000, piece)
  }

  function writeInsert(target: Target, element: InsertElement, block: BlockDefinition) {
    const look = lookOf(element, '', 'CONTINUOUS', undefined)
    const id = handle()
    const definitions = block.attributeDefinitions ?? []
    const placed = placeAttributes(element, block)
    // Values the block has no definition for are kept with the insert, unseen.
    const others = Object.entries(element.attributes ?? {}).filter(([name]) => !definitions.some((each) => each.tag === name))
    const count = definitions.length + others.length
    const out = head(target, 'INSERT', { ...look, byLayer: { color: true, lineType: true, lineWeight: true } }, 'AcDbBlockReference', id)
    if (count) out.pair(66, 1)
    const at = getInsertionPoint(element, block)
    out.pair(2, text(blockNames.get(block.id)!)).point(at)
    out.pair(41, element.mirrored ? -element.scale : element.scale).pair(42, element.scale).pair(43, element.scale)
    out.pair(50, -element.rotation)
    if (!count) return

    const attribute = (where: Vec2, height: number, value: string, rotation: number, name: string, visible: boolean) => {
      const part = head({ out, owner: id, paper: target.paper }, 'ATTRIB', look, 'AcDbText')
      part.point(where).pair(40, height).pair(1, text(value)).pair(50, rotation)
      part.pair(100, 'AcDbAttribute').pair(2, tagOf(name, element.id)).pair(70, visible ? 0 : 1)
    }
    definitions.forEach((definition, index) => {
      const shown = placed[index]
      const baseline = toCanvasPoint(shown)({ x: 0, y: shown.style.fontSize })
      attribute(baseline, shown.style.fontSize * CAP_HEIGHT, shown.text, -shown.rotation, definition.tag, definition.visible)
    })
    const height = (element.height || 1) / 10
    others.forEach(([name, value], index) => attribute({ x: at.x, y: at.y + index * height * 1.5 }, height, value, 0, name, false))
    out.pair(0, 'SEQEND').pair(5, handle()).pair(330, id).pair(100, 'AcDbEntity')
    if (target.paper) out.pair(67, 1)
    out.pair(8, text(look.layer))
  }

  function writeDefinition(target: Target, block: BlockDefinition, definition: AttributeDefinition) {
    const look: Look = { layer: '0', color: '', lineType: 'CONTINUOUS', weight: DEFAULT_WEIGHT, byLayer: { color: true } }
    const out = head(target, 'ATTDEF', look, 'AcDbText')
    out.point(definition.at).pair(40, definition.fontSize * CAP_HEIGHT).pair(1, text(definition.default ?? ''))
    out.pair(50, -(definition.rotation ?? 0))
    out.pair(100, 'AcDbAttributeDefinition').pair(3, text(definition.prompt ?? ''))
    out.pair(2, tagOf(definition.tag, block.id)).pair(70, definition.visible ? 0 : 1)
  }

  /** Whether each wipeout written has its outline; the file says it once, for all of them. */
  const wipeoutFrames: boolean[] = []

  /**
   * A WIPEOUT is laid out as a picture one pixel across is: its lower left corner, a side along and a side up, and the
   * corners as parts of those, from the middle and downwards.
   */
  function writeWipeout(target: Target, element: Extract<EditorElement, { type: 'wipeout' }>) {
    const { style } = element
    const corners = element.points.map(toCanvasPoint(element)).map(({ x, y }) => ({ x, y: -y }))
    const box = boxFromPoints(corners)
    if (!(box.width > 0 && box.height > 0)) return note(element.id, 'left-out')
    wipeoutFrames.push(element.frame === true)
    const look = lookOf(element, style.stroke, LINE_TYPES[style.strokeStyle] ?? 'CONTINUOUS', millimetresOf(style))
    const out = head(target, 'WIPEOUT', look, 'AcDbWipeout')
    out.pair(90, 0)
    out.pair(10, box.x).pair(20, box.y).pair(30, 0)
    out.pair(11, box.width).pair(21, 0).pair(31, 0)
    out.pair(12, 0).pair(22, box.height).pair(32, 0)
    out.pair(13, 1).pair(23, 1).pair(340, 0)
    // Shown, also when unaligned, and cut to its outline.
    out.pair(70, 7).pair(280, 1).pair(281, 50).pair(282, 50).pair(283, 0).pair(360, 0)
    out.pair(71, 2).pair(91, corners.length + 1)
    for (const { x, y } of [...corners, corners[0]]) out.pair(14, (x - box.x) / box.width - 0.5).pair(24, 0.5 - (y - box.y) / box.height)
    out.pair(290, 0)
  }

  /** The file definitions of the pictures written, one for each file, and each picture's tie to its own. */
  const imageDefinitions = new Map<string, ImageDefinition>()

  /** IMAGE: its lower left corner and the two sides of one pixel, over the file's definition. */
  function writeImage(target: Target, element: Extract<EditorElement, { type: 'image' }>) {
    const { source, pixels, width, height } = element
    // A page of a PDF is another entity, which is not written.
    if (source.page !== undefined) return note(element.id, 'left-out')
    const place = toCanvasPoint(element)
    const up = (point: Vec2) => ({ x: point.x, y: -point.y })
    const [corner, right, top] = [{ x: 0, y: height }, { x: width, y: height }, { x: 0, y: 0 }].map((point) => up(place(point)))
    const key = JSON.stringify([source.id, pixels.width, pixels.height])
    let definition = imageDefinitions.get(key)
    if (!definition) {
      // The name alone, without a folder: the file is looked for beside the drawing.
      const file = text(source.name.split(/[\\/]/).pop() || 'image')
      const taken = new Set([...imageDefinitions.values()].map((entry) => entry.name.toUpperCase()))
      definition = { id: handle(), name: uniqueName(file.replace(/\.[^.]*$/, ''), taken, 'IMAGE'), file, pixels, uses: [] }
      imageDefinitions.set(key, definition)
    }
    const use = { image: handle(), reactor: handle() }
    definition.uses.push(use)
    const { style } = element
    const look = lookOf(element, style.stroke, 'CONTINUOUS', millimetresOf(style))
    const out = head(target, 'IMAGE', look, 'AcDbRasterImage', use.image)
    out.pair(90, 0)
    out.pair(10, corner.x).pair(20, corner.y).pair(30, 0)
    out.pair(11, (right.x - corner.x) / pixels.width).pair(21, (right.y - corner.y) / pixels.width).pair(31, 0)
    out.pair(12, (top.x - corner.x) / pixels.height).pair(22, (top.y - corner.y) / pixels.height).pair(32, 0)
    out.pair(13, pixels.width).pair(23, pixels.height).pair(340, definition.id)
    const fade = Math.round((1 - Math.min(1, Math.max(0, element.opacity * style.opacity))) * 100)
    // Shown, also when turned; the whole picture.
    out.pair(70, 3).pair(280, 0).pair(281, 50).pair(282, 50).pair(283, fade).pair(360, use.reactor)
    out.pair(71, 1).pair(91, 2).pair(14, -0.5).pair(24, -0.5).pair(14, pixels.width - 0.5).pair(24, pixels.height - 0.5)
    note(element.id, 'image-file-separate')
  }

  function writeElements(target: Target, elements: readonly EditorElement[]) {
    for (const element of [...elements].sort((a, b) => a.order - b.order)) {
      if (element.type === 'group') {
        note(element.id, 'group-left-out')
        continue
      }
      if (element.hidden) {
        note(element.id, 'hidden-left-out')
        continue
      }
      // A picture says how strongly it shows.
      if (element.type !== 'insert' && element.type !== 'image' && element.opacity * element.style.opacity < 1) note(element.id, 'opacity-left-out')
      // Written from the releases that bring their tools; until then they are said to be left out.
      switch (element.type) {
        case 'text': {
          if (element.text.trim() === '') break
          if (isTextBlock(element)) {
            writeTextBlock(target, element)
            break
          }
          const at = toCanvasPoint(element)({ x: 0, y: element.style.fontSize })
          writeText(target, lookOf(element, element.style.color, 'CONTINUOUS', undefined), at, element.style.fontSize * CAP_HEIGHT, element.text, -element.rotation)
          break
        }
        case 'dimension':
          writeDimension(target, element)
          break
        case 'leader':
          writeLeader(target, element)
          break
        case 'table':
          writeTable(target, element)
          break
        case 'wipeout':
          writeWipeout(target, element)
          break
        case 'image':
          writeImage(target, element)
          break
        case 'point': {
          const look = lookOf(element, element.style.stroke, 'CONTINUOUS', millimetresOf(element.style))
          head(target, 'POINT', look, 'AcDbPoint').point(toCanvasPoint(element)({ x: 0, y: 0 }))
          break
        }
        case 'xline':
        case 'ray': {
          const { style } = element
          const look = lookOf(element, style.stroke, LINE_TYPES[style.strokeStyle] ?? 'CONTINUOUS', millimetresOf(style))
          const [base, through] = element.points.map(toCanvasPoint(element))
          const length = Math.hypot(through.x - base.x, through.y - base.y)
          const out = head(target, element.type === 'xline' ? 'XLINE' : 'RAY', look, element.type === 'xline' ? 'AcDbXline' : 'AcDbRay')
          // The base and a direction of length 1.
          out.point(base).point({ x: (through.x - base.x) / length, y: (through.y - base.y) / length }, 11)
          break
        }
        case 'insert': {
          const block = getBlockById(document.blocks, element.blockId)
          if (block) writeInsert(target, element, block)
          else note(element.id, 'left-out')
          break
        }
        case 'rectangle':
        case 'ellipse':
        case 'polygon':
        case 'polyline':
          writeShape(target, element)
          break
        case 'line':
        case 'freehand': {
          const { style } = element
          if (style.startArrow === 'arrow' || style.endArrow === 'arrow') note(element.id, 'arrowhead-left-out')
          const look = lookOf(element, style.stroke, LINE_TYPES[style.strokeStyle] ?? 'CONTINUOUS', millimetresOf(style))
          const path = getElementPath(element)
          if (!path || path.points.length < 2) note(element.id, 'left-out')
          else if (element.type === 'line') head(target, 'LINE', look, 'AcDbLine').point(path.points[0]).point(path.points[1], 11)
          else writeOutline(target, look, path.points, path.closed)
        }
      }
    }
  }

  const modelRecord = handle()
  const paperRecord = handle()
  const blockRecords = new Map((document.blocks ?? []).map((block) => [block.id, handle()]))

  const entities = new Writer()
  writeElements({ out: entities, owner: modelRecord }, document.elements)

  // The first layout is the paper space DXF always has; each other one is a paper space block of its own.
  const unit = fromPaper({ units: document.units, drawingScale: 1 }, 1)!
  const layoutTaken = new Set(['MODEL'])
  const papers = (document.layouts ?? []).map((layout, index) => ({
    layout,
    name: uniqueName(layout.name, layoutTaken, 'Layout'),
    block: index === 0 ? '*Paper_Space' : `*Paper_Space${index - 1}`,
    record: index === 0 ? paperRecord : handle(),
    id: index === 0 ? FIXED.paperLayout : handle(),
    body: new Writer(),
    ...paperSizeOf(layout),
  }))
  const layerHandles = new Map((document.layers ?? []).map((layer) => [layer.id, handle()]))
  // Viewports lie on a layer that is not printed, so that their borders are not.
  const viewportLayer = papers.length > 0 ? uniqueName('VIEWPORTS', layerTaken, 'VIEWPORTS') : null
  papers.forEach((paper, index) => {
    const target: Target = { out: index === 0 ? entities : paper.body, owner: paper.record, paper: true }
    // The paper as a whole, which every layout has for its first viewport.
    writeViewport(target, {
      number: 1,
      at: { x: paper.width / 2, y: paper.height / 2 },
      size: { width: paper.width * 1.1, height: paper.height * 1.1 },
      view: { x: paper.width / 2, y: paper.height / 2 },
      viewHeight: paper.height * 1.1,
      flags: 0,
      frozen: [],
    })
    paper.layout.viewports.forEach((viewport, order) => {
      writeViewport(target, {
        number: order + 2,
        at: { x: viewport.x + viewport.width / 2, y: paper.height - viewport.y - viewport.height / 2 },
        size: viewport,
        view: { x: viewport.center.x, y: -viewport.center.y },
        // As much of the model as the window is high at its scale.
        viewHeight: viewport.height * viewport.scale * unit,
        flags: viewport.locked ? 0x4000 : 0,
        frozen: (viewport.hiddenLayerIds ?? []).flatMap((id) => layerHandles.get(id) ?? []),
      })
    })
    // Paper millimetres with y down become DXF's, up from the lower edge.
    writeElements(target, paper.layout.elements.map((element) => translateElement(element, { x: 0, y: -paper.height })))
  })

  function writeViewport(
    { out, owner }: Target,
    viewport: { number: number; at: Vec2; size: { width: number; height: number }; view: Vec2; viewHeight: number; flags: number; frozen: readonly string[] },
  ) {
    out.pair(0, 'VIEWPORT').pair(5, handle()).pair(330, owner).pair(100, 'AcDbEntity').pair(67, 1).pair(8, text(viewportLayer!))
    out.pair(100, 'AcDbViewport').pair(10, viewport.at.x).pair(20, viewport.at.y).pair(30, 0)
    out.pair(40, viewport.size.width).pair(41, viewport.size.height).pair(68, viewport.number).pair(69, viewport.number)
    out.pair(12, viewport.view.x).pair(22, viewport.view.y).pair(13, 0).pair(23, 0).pair(14, 10).pair(24, 10).pair(15, 10).pair(25, 10)
    out.pair(16, 0).pair(26, 0).pair(36, 1).pair(17, 0).pair(27, 0).pair(37, 0)
    out.pair(42, 50).pair(43, 0).pair(44, 0).pair(45, viewport.viewHeight).pair(50, 0).pair(51, 0).pair(72, 100)
    for (const layer of viewport.frozen) out.pair(331, layer)
    out.pair(90, viewport.flags).pair(1, '').pair(281, 0).pair(71, 0).pair(74, 0)
  }
  const definitions = (document.blocks ?? []).map((block) => {
    const body = new Writer()
    const target = { out: body, owner: blockRecords.get(block.id)! }
    writeElements(target, block.elements)
    for (const definition of block.attributeDefinitions ?? []) writeDefinition(target, block, definition)
    // Flag 2: the block has attributes to fill in.
    const flags = block.attributeDefinitions?.length ? 2 : 0
    return { name: blockNames.get(block.id)!, record: blockRecords.get(block.id)!, base: block.base, body, flags }
  })
  const blocks = [
    { name: '*Model_Space', record: modelRecord, base: { x: 0, y: 0 }, body: new Writer(), flags: 0 },
    { name: '*Paper_Space', record: paperRecord, base: { x: 0, y: 0 }, body: new Writer(), flags: 0 },
    ...papers.slice(1).map((paper) => ({ name: paper.block, record: paper.record, base: { x: 0, y: 0 }, body: paper.body, flags: 0 })),
    ...[...arrowRecords].map(([arrow, record]) => ({
      name: arrow === 'dot' ? '_DOT' : '_NONE', record, base: { x: 0, y: 0 }, body: arrow === 'dot' ? dotBlock(record, handle) : new Writer(), flags: 0,
    })),
    ...definitions,
    ...pictures.map((picture) => ({ ...picture, base: { x: 0, y: 0 }, flags: 1 })),
    ...tableBlocks.map((table) => ({ ...table, base: { x: 0, y: 0 }, flags: 0 })),
  ]

  // Construction lines say nothing about how large the drawing is.
  const drawn = document.elements.filter((element) => !isConstructionLine(element))
  const bounds: Box2 =
    drawn.length > 0
      ? unionBoxes(drawn.map(getElementBounds))!
      : boxFromPoints([{ x: 0, y: 0 }, { x: 420, y: 297 }])

  const tables = new Writer()
  writeTables(tables, document, layerNames, styleNames, arrowRecords, blocks, bounds, handle, {
    handles: layerHandles,
    viewports: viewportLayer,
    paperLayouts: new Map(papers.map((paper) => [paper.block, paper.id])),
  })

  const blockSection = new Writer()
  for (const block of blocks) {
    blockSection.pair(0, 'BLOCK').pair(5, handle()).pair(330, block.record).pair(100, 'AcDbEntity').pair(8, '0')
    blockSection.pair(100, 'AcDbBlockBegin').pair(2, text(block.name)).pair(70, block.flags)
    blockSection.point(block.base).pair(3, text(block.name)).pair(1, '')
    blockSection.append(block.body)
    blockSection.pair(0, 'ENDBLK').pair(5, handle()).pair(330, block.record).pair(100, 'AcDbEntity').pair(8, '0').pair(100, 'AcDbBlockEnd')
  }

  const objects = new Writer()
  const wipeoutVariables = wipeoutFrames.length > 0 ? { id: handle(), frame: wipeoutFrames.includes(true) } : null
  const images = imageDefinitions.size > 0 ? { variables: handle(), dictionary: handle(), definitions: [...imageDefinitions.values()] } : null
  writeObjects(objects, modelRecord, paperRecord, papers, wipeoutVariables, images)

  const out = new Writer()
  out.section('HEADER', () => {
    out.pair(9, '$ACADVER').pair(1, 'AC1021')
    out.pair(9, '$DWGCODEPAGE').pair(3, 'ANSI_1252')
    out.pair(9, '$INSUNITS').pair(70, UNIT_CODES[document.units ?? 'none'])
    out.pair(9, '$EXTMIN').point({ x: bounds.x, y: bounds.y + bounds.height })
    out.pair(9, '$EXTMAX').point({ x: bounds.x + bounds.width, y: bounds.y })
    out.pair(9, '$HANDSEED').pair(5, handle())
  })
  out.section('CLASSES', () => {
    out.pair(0, 'CLASS').pair(1, 'LAYOUT').pair(2, 'AcDbLayout').pair(3, 'ObjectDBXClasses').pair(90, 0).pair(280, 0).pair(281, 0)
    if (images) {
      out.pair(0, 'CLASS').pair(1, 'RASTERVARIABLES').pair(2, 'AcDbRasterVariables').pair(3, 'ISM').pair(90, 0).pair(280, 0).pair(281, 0)
      out.pair(0, 'CLASS').pair(1, 'IMAGE').pair(2, 'AcDbRasterImage').pair(3, 'ISM').pair(90, 2175).pair(280, 0).pair(281, 1)
      out.pair(0, 'CLASS').pair(1, 'IMAGEDEF').pair(2, 'AcDbRasterImageDef').pair(3, 'ISM').pair(90, 0).pair(280, 0).pair(281, 0)
      out.pair(0, 'CLASS').pair(1, 'IMAGEDEF_REACTOR').pair(2, 'AcDbRasterImageDefReactor').pair(3, 'ISM').pair(90, 1).pair(280, 0).pair(281, 0)
    }
    if (!wipeoutVariables) return
    out.pair(0, 'CLASS').pair(1, 'WIPEOUT').pair(2, 'AcDbWipeout').pair(3, 'WipeOut').pair(90, 127).pair(280, 0).pair(281, 1)
    out.pair(0, 'CLASS').pair(1, 'WIPEOUTVARIABLES').pair(2, 'AcDbWipeoutVariables').pair(3, 'WipeOut').pair(90, 0).pair(280, 0).pair(281, 0)
  })
  out.section('TABLES', () => out.append(tables))
  out.section('BLOCKS', () => out.append(blockSection))
  out.section('ENTITIES', () => out.append(entities))
  out.section('OBJECTS', () => out.append(objects))
  out.pair(0, 'EOF')
  return { dxf: out.toString(), notes }
}

/**
 * The `_DOT` arrowhead as other programs define it, one unit across with its tip at the origin and its line running back
 * from the dot to where the dimension line stops.
 */
function dotBlock(owner: string, handle: () => string): Writer {
  const out = new Writer()
  const start = (type: string, subclass: string) =>
    out.pair(0, type).pair(5, handle()).pair(330, owner).pair(100, 'AcDbEntity').pair(8, '0').pair(6, 'ByBlock').pair(62, 0).pair(100, subclass)
  start('LINE', 'AcDbLine').pair(10, -0.5).pair(20, 0).pair(30, 0).pair(11, -1).pair(21, 0).pair(31, 0)
  // A circle drawn so wide that it is filled.
  start('LWPOLYLINE', 'AcDbPolyline').pair(90, 2).pair(70, 1).pair(43, 0.5)
    .pair(10, -0.25).pair(20, 0).pair(42, 1).pair(10, 0.25).pair(20, 0).pair(42, 1)
  return out
}

function writeTables(
  out: Writer,
  document: EditorDocument,
  layerNames: ReadonlyMap<string, string>,
  styleNames: ReadonlyMap<string, string>,
  arrowRecords: ReadonlyMap<string, string>,
  blocks: readonly { name: string; record: string }[],
  bounds: Box2,
  handle: () => string,
  layouts: { handles: ReadonlyMap<string, string>; viewports: string | null; paperLayouts: ReadonlyMap<string, string> },
): void {
  const table = (name: string, count: number, body: (owner: string) => void, subclass?: string) => {
    const owner = handle()
    out.pair(0, 'TABLE').pair(2, name).pair(5, owner).pair(330, '0').pair(100, 'AcDbSymbolTable').pair(70, count)
    if (subclass) out.pair(100, subclass)
    body(owner)
    out.pair(0, 'ENDTAB')
  }
  const record = (type: string, owner: string, subclass: string, name: string, id = handle()) =>
    out
      .pair(0, type).pair(type === 'DIMSTYLE' ? 105 : 5, id).pair(330, owner)
      .pair(100, 'AcDbSymbolTableRecord').pair(100, subclass).pair(2, text(name))

  table('VPORT', 1, (owner) => {
    const height = Math.max(bounds.height, bounds.width / 2, 1) * 1.1
    record('VPORT', owner, 'AcDbViewportTableRecord', '*Active').pair(70, 0)
    out.pair(10, 0).pair(20, 0).pair(11, 1).pair(21, 1)
    out.pair(12, bounds.x + bounds.width / 2).pair(22, -(bounds.y + bounds.height / 2))
    out.pair(13, 0).pair(23, 0).pair(14, 10).pair(24, 10).pair(15, 10).pair(25, 10)
    out.pair(16, 0).pair(26, 0).pair(36, 1).pair(17, 0).pair(27, 0).pair(37, 0)
    out.pair(40, height).pair(41, 2).pair(42, 50).pair(43, 0).pair(44, 0).pair(50, 0).pair(51, 0)
    out.pair(71, 0).pair(72, 1000).pair(73, 1).pair(74, 3).pair(75, 0).pair(76, 0).pair(77, 0).pair(78, 0)
  })

  // Pattern lengths follow the canvas: dashes 8 and 6, dots 2 and 5.
  const types: [string, string, number[]][] = [
    ['ByBlock', '', []],
    ['ByLayer', '', []],
    ['CONTINUOUS', 'Solid line', []],
    ['DASHED', '__ __ __', [8, -6]],
    ['DOTTED', '. . . .', [2, -5]],
    ['DASHDOT', '__ . __ .', [12, -4, 2, -4]],
  ]
  table('LTYPE', types.length, (owner) => {
    for (const [name, description, pattern] of types) {
      record('LTYPE', owner, 'AcDbLinetypeTableRecord', name).pair(70, 0).pair(3, description).pair(72, 65).pair(73, pattern.length)
      out.pair(40, pattern.reduce((sum, length) => sum + Math.abs(length), 0))
      for (const length of pattern) out.pair(49, length).pair(74, 0)
    }
  })

  const layers = document.layers ?? []
  table('LAYER', layers.length + (layouts.viewports ? 2 : 1), (owner) => {
    record('LAYER', owner, 'AcDbLayerTableRecord', '0').pair(70, 0).pair(62, 7).pair(6, 'CONTINUOUS').pair(370, DEFAULT_WEIGHT)
    for (const layer of layers) {
      record('LAYER', owner, 'AcDbLayerTableRecord', layerNames.get(layer.id)!, layouts.handles.get(layer.id)).pair(70, layer.locked ? 4 : 0)
      const color = new Writer()
      writeColor(color, layer.color)
      const [index, trueColor] = color.values()
      // A negative colour is a layer that is off.
      out.pair(62, layer.visible ? Number(index) : -Number(index))
      if (trueColor !== undefined) out.pair(420, Number(trueColor))
      out.pair(6, LINE_TYPES[layer.lineType ?? 'solid']).pair(370, weightOf(layer.lineWeight))
    }
    if (layouts.viewports) {
      // 290 0: not printed.
      record('LAYER', owner, 'AcDbLayerTableRecord', layouts.viewports).pair(70, 0).pair(62, 7).pair(6, 'CONTINUOUS').pair(290, 0).pair(370, DEFAULT_WEIGHT)
    }
  })

  table('STYLE', 1, (owner) => {
    record('STYLE', owner, 'AcDbTextStyleTableRecord', 'Standard')
      .pair(70, 0).pair(40, 0).pair(41, 1).pair(50, 0).pair(71, 0).pair(42, 2.5).pair(3, fontFor(document)).pair(4, '')
  })
  table('VIEW', 0, () => {})
  table('UCS', 0, () => {})
  table('APPID', 2, (owner) => {
    for (const name of ['ACAD', APP_ID]) record('APPID', owner, 'AcDbRegAppTableRecord', name).pair(70, 0)
  })
  const styles = document.dimensionStyles ?? []
  table(
    'DIMSTYLE',
    styles.length + 1,
    (owner) => {
      record('DIMSTYLE', owner, 'AcDbDimStyleTableRecord', 'Standard')
        .pair(70, 0).pair(40, 1).pair(41, 2.5).pair(42, 0.625).pair(44, 1.25).pair(140, 2.5).pair(144, 1).pair(147, 0.625).pair(78, 8)
      // The lengths of a style are paper millimetres: here in the drawing's units, and DIMSCALE holds the scale.
      const unit = fromPaper({ units: document.units, drawingScale: 1 }, 1)!
      for (const style of styles) {
        const height = style.textHeight * unit
        const size = height / CAP_HEIGHT
        const arrow = style.arrowSize === undefined ? size * 0.7 : style.arrowSize * unit
        const length = (value: number | undefined, usual: number) => (value === undefined ? usual : value * unit)
        record('DIMSTYLE', owner, 'AcDbDimStyleTableRecord', text(styleNames.get(style.id)!))
          .pair(70, 0).pair(40, document.drawingScale ?? 1).pair(41, arrow)
          .pair(42, length(style.extensionOffset, size * 0.15)).pair(43, length(style.baselineSpacing, 1.5 * height))
          .pair(44, length(style.extensionBeyond, size * 0.25)).pair(140, height).pair(142, style.arrow === 'tick' ? arrow : 0)
          .pair(144, style.factor ?? 1).pair(147, length(style.textGap, size * 0.3)).pair(78, 8)
        if (dimensionPost(style)) out.pair(3, text(dimensionPost(style)))
        const { tolerance } = style
        if (tolerance) {
          out.pair(71, tolerance.limits ? 0 : 1).pair(72, tolerance.limits ? 1 : 0).pair(47, tolerance.upper).pair(48, tolerance.lower)
          out.pair(146, TOLERANCE_TEXT_RATIO).pair(272, tolerancePlaces(tolerance, style.precision))
        }
        if (style.precision !== undefined) out.pair(271, style.precision)
        if (style.color !== undefined) out.pair(176, colorIndex(style.color))
        if (style.textColor !== undefined) out.pair(178, colorIndex(style.textColor))
        // Its arrowheads, for dimensions and for leaders.
        if (style.arrow === 'dot' || style.arrow === 'none') {
          const block = arrowRecords.get(style.arrow)!
          out.pair(173, 0).pair(341, block).pair(342, block)
        }
        // The indices above are only near these.
        const own = [
          ...(style.color === undefined ? [] : [`color:${text(style.color)}`]),
          ...(style.textColor === undefined ? [] : [`textColor:${text(style.textColor)}`]),
        ]
        if (own.length > 0) {
          out.pair(1001, APP_ID)
          for (const value of own) out.pair(1000, value)
        }
      }
    },
    'AcDbDimStyleTable',
  )
  table('BLOCK_RECORD', blocks.length, (owner) => {
    for (const block of blocks) {
      record('BLOCK_RECORD', owner, 'AcDbBlockTableRecord', block.name, block.record)
      if (block.name === '*Model_Space') out.pair(340, FIXED.modelLayout)
      const paperLayout = layouts.paperLayouts.get(block.name) ?? (block.name === '*Paper_Space' ? FIXED.paperLayout : undefined)
      if (paperLayout !== undefined) out.pair(340, paperLayout)
    }
  })
}

interface ImageDefinition {
  id: string
  name: string
  file: string
  pixels: { width: number; height: number }
  uses: { image: string; reactor: string }[]
}

/** The named object dictionary, its groups and the two layouts AutoCAD expects. */
function writeObjects(
  out: Writer,
  modelRecord: string,
  paperRecord: string,
  papers: readonly { id: string; name: string; record: string; width: number; height: number }[],
  wipeouts: { id: string; frame: boolean } | null,
  images: { variables: string; dictionary: string; definitions: readonly ImageDefinition[] } | null,
): void {
  // A drawing without layouts still has the one paper space.
  const sheets = papers.length > 0 ? papers : [{ id: FIXED.paperLayout, name: 'Layout1', record: paperRecord, width: 420, height: 297 }]
  const dictionary = (id: string, owner: string, entries: [string, string][]) => {
    out.pair(0, 'DICTIONARY').pair(5, id).pair(330, owner).pair(100, 'AcDbDictionary').pair(281, 1)
    for (const [name, value] of entries) out.pair(3, name).pair(350, value)
  }
  dictionary(FIXED.root, '0', [['ACAD_GROUP', FIXED.groups], ['ACAD_LAYOUT', FIXED.layouts], ...(wipeouts ? [['ACAD_WIPEOUT_VARS', wipeouts.id] as [string, string]] : []),
    ...(images ? ([['ACAD_IMAGE_VARS', images.variables], ['ACAD_IMAGE_DICT', images.dictionary]] as [string, string][]) : [])])
  dictionary(FIXED.groups, FIXED.root, [])
  if (images) {
    // No frames, good quality, no unit said for the pictures.
    out.pair(0, 'RASTERVARIABLES').pair(5, images.variables).pair(330, FIXED.root).pair(100, 'AcDbRasterVariables').pair(90, 0).pair(70, 0).pair(71, 1).pair(72, 0)
    dictionary(images.dictionary, FIXED.root, images.definitions.map((entry): [string, string] => [entry.name, entry.id]))
    for (const { id, file, pixels, uses } of images.definitions) {
      out.pair(0, 'IMAGEDEF').pair(5, id).pair(102, '{ACAD_REACTORS').pair(330, images.dictionary)
      for (const use of uses) out.pair(330, use.reactor)
      out.pair(102, '}').pair(330, images.dictionary).pair(100, 'AcDbRasterImageDef').pair(90, 0).pair(1, file)
      out.pair(10, pixels.width).pair(20, pixels.height).pair(11, 0.01).pair(21, 0.01).pair(280, 1).pair(281, 0)
      for (const use of uses) out.pair(0, 'IMAGEDEF_REACTOR').pair(5, use.reactor).pair(330, use.image).pair(100, 'AcDbRasterImageDefReactor').pair(90, 2).pair(330, use.image)
    }
  }
  if (wipeouts) out.pair(0, 'WIPEOUTVARIABLES').pair(5, wipeouts.id).pair(330, FIXED.root).pair(100, 'AcDbWipeoutVariables').pair(70, wipeouts.frame ? 1 : 0)
  dictionary(FIXED.layouts, FIXED.root, [['Model', FIXED.modelLayout], ...sheets.map((sheet): [string, string] => [sheet.name, sheet.id])])

  const layout = (id: string, name: string, order: number, record: string, size = { width: 420, height: 297 }, margins = [7.5, 20, 7.5, 20]) => {
    out.pair(0, 'LAYOUT').pair(5, id).pair(330, FIXED.layouts).pair(100, 'AcDbPlotSettings')
    out.pair(1, '').pair(4, size.width === 420 && size.height === 297 ? 'A3' : `${size.width}x${size.height}`).pair(6, '')
    out.pair(40, margins[0]).pair(41, margins[1]).pair(42, margins[2]).pair(43, margins[3]).pair(44, size.width).pair(45, size.height)
    out.pair(46, 0).pair(47, 0).pair(48, 0).pair(49, 0).pair(140, 0).pair(141, 0).pair(142, 1).pair(143, 1)
    out.pair(70, order === 0 ? 1024 : 0).pair(72, 1).pair(73, 0).pair(74, 5).pair(7, '').pair(75, 16).pair(76, 0)
    out.pair(77, 2).pair(78, 300).pair(147, 1).pair(148, 0).pair(149, 0)
    out.pair(100, 'AcDbLayout').pair(1, name).pair(70, 1).pair(71, order).pair(10, 0).pair(20, 0).pair(11, size.width).pair(21, size.height)
    out.pair(12, 0).pair(22, 0).pair(32, 0).pair(14, 0).pair(24, 0).pair(34, 0).pair(15, 0).pair(25, 0).pair(35, 0).pair(146, 0)
    out.pair(13, 0).pair(23, 0).pair(33, 0).pair(16, 1).pair(26, 0).pair(36, 0).pair(17, 0).pair(27, 1).pair(37, 0)
    out.pair(76, 1).pair(330, record)
  }
  layout(FIXED.modelLayout, 'Model', 0, modelRecord)
  if (papers.length === 0) layout(FIXED.paperLayout, 'Layout1', 1, paperRecord)
  // The paper of a layout is its own, with nothing kept off its edges.
  else papers.forEach((paper, index) => layout(paper.id, paper.name, index + 1, paper.record, paper, [0, 0, 0, 0]))
}
