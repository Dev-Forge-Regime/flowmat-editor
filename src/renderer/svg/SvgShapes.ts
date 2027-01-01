import { allowedImageUrl, type ImageUrls } from './ImageUrls'
import { getTableGeometry } from '../../geometry/Table'
import { drawnPoints } from '../../geometry/Spline'
import { boxFromPoints, type Box2 } from '../../geometry/Box2'
import { clipConstruction, isConstructionLine } from '../../geometry/Construction'
import { isTextBlock, layoutText } from '../../elements/TextLayout'
import { pointOnArc, type Arc } from '../../geometry/Arc'
import { getLeaderGeometry } from '../../geometry/Leader'
import { getDimensionGeometry } from '../../geometry/Dimension'
import { strokeWidthOf, type ImageElement, type DimensionElement, LeaderElement, ConstructionLineElement, PointElement, TableElement, EditorElement, LineStyle, Hatch, ShapeStyle, TextElement } from '../../model/EditorElement'
import { formatNumber, freehandPointsToPath, getLineMarkerAttrs, getShapeStrokeDashArray, pointsToSvgPoints, polylineToPath } from './SvgRenderer'

/**
 * What one element draws, independent of who draws it. The React binding renders it on screen and the SVG export writes
 * it as text, so both follow the same rules.
 */
export interface SvgShape {
  tag: 'rect' | 'ellipse' | 'circle' | 'image' | 'polygon' | 'line' | 'path' | 'text' | 'g' | 'defs' | 'pattern' | 'polyline'
  /** Keyed by React prop name. Coordinates are local to the element. */
  attrs: Record<string, string | number | undefined>
  /** Text content, for `text` only. */
  text?: string
  /** For `g` only. */
  children?: readonly SvgShape[]
}

/** Geometry of the arrowhead marker, shared by the screen and the export. `refX` is where the line ends. */
export const ARROW_MARKER = Object.freeze({
  viewBox: '0 0 10 10',
  viewBoxSize: 10,
  refX: 9,
  refY: 5,
  markerWidth: 6,
  markerHeight: 6,
  orient: 'auto-start-reverse',
  path: 'M 0 0 L 10 5 L 0 10 z',
})

/**
 * Returns null for elements that draw nothing themselves (groups, unknown types). A construction line is drawn across
 * `view`, in canvas units, or far out without one.
 */
export function getSvgElementShape(element: EditorElement, view?: Box2, images?: ImageUrls): SvgShape | null {
  const outline = isConstructionLine(element) ? getConstructionShape(element, view) : getPlainShape(element, images)
  const closed =
    element.type === 'rectangle' || element.type === 'ellipse' ||
    ((element.type === 'polygon' || element.type === 'polyline') && element.closed)
  return outline && closed && element.style.hatch ? hatched(outline, element.style, element.style.hatch) : outline
}

/** Lines closer than this would only paint a solid, slowly. */
const LEAST_SPACING = 0.5

/** The shape in three layers: its fill, the hatch over it, and its outline on top. */
function hatched(shape: SvgShape, style: ShapeStyle, hatch: Hatch): SvgShape {
  const spacing = Number.isFinite(hatch.spacing) ? Math.max(LEAST_SPACING, hatch.spacing) : 0
  if (!spacing) return shape
  const angle = Number.isFinite(hatch.angle) ? hatch.angle : 0
  const color = typeof hatch.color === 'string' ? hatch.color : style.stroke
  // The id says everything about the pattern, so equal ids are always the same pattern.
  const id = `flowmat-editor-hatch-${[hatch.pattern, formatNumber(angle), formatNumber(spacing), color].map(toIdPart).join('-')}`
  const size = formatNumber(spacing)
  const lines = hatch.pattern === 'cross' ? `M 0 0 H ${size} M 0 0 V ${size}` : `M 0 0 H ${size}`
  const layer = (attrs: SvgShape['attrs']): SvgShape => ({ ...shape, attrs: { ...shape.attrs, opacity: undefined, ...attrs } })

  return {
    tag: 'g',
    // Once for the whole, so that the layers do not show through each other.
    attrs: { opacity: style.opacity },
    children: [
      {
        tag: 'defs',
        attrs: {},
        children: [
          {
            tag: 'pattern',
            attrs: { id, width: spacing, height: spacing, patternUnits: 'userSpaceOnUse', patternTransform: `rotate(${formatNumber(angle)})` },
            // The line runs along the tile's edge, where half of it shows: twice the width draws it. It is one unit, or more
            // where the lines stand far apart, as in a drawing in millimetres.
            children: [{ tag: 'path', attrs: { d: lines, stroke: color, strokeWidth: 2 * Math.max(1, spacing / 24), fill: 'none' } }],
          },
        ],
      },
      layer({ stroke: 'none' }),
      layer({ stroke: 'none', fill: `url(#${id})` }),
      layer({ fill: 'none' }),
    ],
  }
}

/** Encodes to characters that are safe in an id and inside `url(#…)`; different inputs stay different. */
export function toIdPart(value: string): string {
  return value.replace(/[^A-Za-z0-9-]/gu, (char) => `_${char.codePointAt(0)!.toString(16)}_`)
}

function getPlainShape(element: EditorElement, images?: ImageUrls): SvgShape | null {
  switch (element.type) {
    case 'rectangle':
      return {
        tag: 'rect',
        attrs: {
          x: 0,
          y: 0,
          width: element.width,
          height: element.height,
          rx: element.cornerRadius,
          ry: element.cornerRadius,
          ...shapeStyleAttrs(element.style),
        },
      }
    case 'ellipse':
      return {
        tag: 'ellipse',
        attrs: {
          cx: element.width / 2,
          cy: element.height / 2,
          rx: element.width / 2,
          ry: element.height / 2,
          ...shapeStyleAttrs(element.style),
        },
      }
    case 'polygon':
      return {
        // An open one is not joined back to its start.
        tag: element.closed ? 'polygon' : 'polyline',
        attrs: { points: pointsToSvgPoints(element.points), ...shapeStyleAttrs(element.style) },
      }
    case 'polyline':
      return {
        tag: 'path',
        attrs: {
          d: polylineToPath(drawnPoints(element), element.closed),
          ...shapeStyleAttrs(element.style),
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        },
      }
    case 'line':
      return {
        tag: 'line',
        attrs: {
          x1: element.start.x,
          y1: element.start.y,
          x2: element.end.x,
          y2: element.end.y,
          ...lineStyleAttrs(element.style),
        },
      }
    case 'freehand':
      return {
        tag: 'path',
        attrs: { d: freehandPointsToPath(element.points), fill: 'none', ...lineStyleAttrs(element.style) },
      }
    case 'text':
      return getTextShape(element)
    case 'dimension':
      return getDimensionShape(element)
    case 'leader':
      return getLeaderShape(element)
    case 'point':
      return getPointShape(element)
    case 'table':
      return getTableShape(element)
    // The background over what is behind it, with or without its outline.
    case 'wipeout':
      return {
        tag: 'polygon',
        attrs: {
          points: pointsToSvgPoints(element.points),
          ...(element.frame ? lineStyleAttrs(element.style) : { stroke: 'none' }),
          fill: WIPEOUT_FILL,
        },
      }
    case 'image':
      return getImageShape(element, images)
    default:
      return null
  }
}

/** What a wipeout is filled with on screen: whatever is behind the drawing. A file is given a colour instead. */
export const WIPEOUT_FILL = 'var(--flowmat-background, var(--surface, #ffffff))'

/** An underlay's picture; where it is not shown, its frame and the file's name. */
function getImageShape(element: ImageElement, images?: ImageUrls): SvgShape {
  const { width, height, style, source } = element
  const url = images?.(source)
  if (url && allowedImageUrl(url)) return { tag: 'image', attrs: { href: url, x: 0, y: 0, width, height, preserveAspectRatio: 'none' } }
  const size = Math.min(width / Math.max(8, source.name.length * 0.7), height / 4)
  return {
    tag: 'g',
    attrs: {},
    children: [
      { tag: 'rect', attrs: { x: 0, y: 0, width, height, ...lineStyleAttrs(style), fill: 'none' } },
      {
        tag: 'text',
        attrs: { x: width / 2, y: height / 2, fontSize: size, textAnchor: 'middle', fill: style.stroke, stroke: 'none' },
        text: source.name,
      },
    ],
  }
}

/** How far a construction line is drawn when nothing says what is in view. */
const UNSEEN_REACH = 1e5

function getConstructionShape(element: ConstructionLineElement, view: Box2 | undefined): SvgShape | null {
  const [base] = element.points
  let box = { x: base.x - UNSEEN_REACH, y: base.y - UNSEEN_REACH, width: UNSEEN_REACH * 2, height: UNSEEN_REACH * 2 }
  if (view) {
    // The view in the element's own coordinates: the box round its corners turned back.
    const radians = (-element.rotation * Math.PI) / 180
    const center = { x: element.x + element.width / 2, y: element.y + element.height / 2 }
    box = boxFromPoints(
      [0, 1, 2, 3].map((corner) => {
        const x = view.x + (corner === 1 || corner === 2 ? view.width : 0) - center.x
        const y = view.y + (corner > 1 ? view.height : 0) - center.y
        return {
          x: element.width / 2 + x * Math.cos(radians) - y * Math.sin(radians),
          y: element.height / 2 + x * Math.sin(radians) + y * Math.cos(radians),
        }
      }),
    )
  }
  const ends = clipConstruction(element, box)
  if (!ends) return null
  const [a, b] = ends
  const { startArrow: _, endArrow: __, ...style } = element.style
  return { tag: 'line', attrs: { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...lineStyleAttrs(style as LineStyle) } }
}

/** A dot: a line of no length with round ends, as wide on screen at any zoom. */
function getPointShape(element: PointElement): SvgShape {
  const { style } = element
  return {
    tag: 'line',
    attrs: {
      x1: 0,
      y1: 0,
      x2: 0,
      y2: 0.001,
      stroke: style.stroke,
      strokeWidth: Math.max(4, strokeWidthOf(style) * 4),
      strokeLinecap: 'round',
      vectorEffect: 'non-scaling-stroke',
      opacity: style.opacity,
    },
  }
}

function getTableShape(element: TableElement): SvgShape {
  const { style, width, height } = element
  const { lines, texts } = getTableGeometry(element)
  const d = lines.map(([a, b]) => `M ${formatNumber(a.x)} ${formatNumber(a.y)} L ${formatNumber(b.x)} ${formatNumber(b.y)}`).join(' ')
  const fill = typeof style.fill === 'string' && style.fill !== 'none' ? style.fill : null
  return {
    tag: 'g',
    attrs: { opacity: style.opacity },
    children: [
      ...(fill ? [{ tag: 'rect', attrs: { x: 0, y: 0, width, height, fill } } satisfies SvgShape] : []),
      {
        tag: 'path',
        attrs: {
          d,
          fill: 'none',
          stroke: style.stroke,
          strokeWidth: strokeWidthOf(style),
          strokeDasharray: getShapeStrokeDashArray(style),
          vectorEffect: 'non-scaling-stroke',
        },
      },
      ...texts.map(({ text, at, anchor }): SvgShape => ({
        tag: 'text',
        attrs: { x: at.x, y: at.y, textAnchor: anchor, fill: style.color, fontFamily: style.fontFamily, fontSize: style.fontSize },
        text,
      })),
    ],
  }
}

function getTextShape(element: TextElement): SvgShape {
  const { style } = element
  const look = { fill: style.color, fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight }
  if (!isTextBlock(element)) {
    return { tag: 'text', attrs: { x: 0, y: style.fontSize, ...look, opacity: style.opacity }, text: element.text }
  }
  const { lines, lineHeight, x, anchor } = layoutText(element)
  return {
    tag: 'g',
    attrs: { opacity: style.opacity },
    children: lines.flatMap((line, index): SvgShape[] =>
      line === ''
        ? []
        : [{ tag: 'text', attrs: { x, y: style.fontSize + index * lineHeight, ...look, textAnchor: anchor }, text: line }],
    ),
  }
}

function getLeaderShape(element: LeaderElement): SvgShape {
  const { style } = element
  const { path, arrow, branches, balloon, lines, textAt, textAngle, anchor, lineHeight } = getLeaderGeometry(element)
  const stroked = {
    fill: 'none',
    stroke: style.stroke,
    strokeWidth: strokeWidthOf(style),
    strokeDasharray: getShapeStrokeDashArray(style),
    vectorEffect: 'non-scaling-stroke',
  }
  const turn = textAngle === 0 ? undefined : `rotate(${textAngle} ${formatNumber(textAt.x)} ${formatNumber(textAt.y)})`
  return {
    tag: 'g',
    attrs: { opacity: style.opacity },
    children: [
      ...[{ path, arrow }, ...branches].flatMap((line): SvgShape[] => [
        { tag: 'polyline', attrs: { points: pointsToSvgPoints(line.path), ...stroked } },
        ...(line.arrow ? [{ tag: 'polygon', attrs: { points: pointsToSvgPoints(line.arrow), fill: style.stroke } } satisfies SvgShape] : []),
      ]),
      ...(balloon ? [{ tag: 'circle', attrs: { cx: balloon.center.x, cy: balloon.center.y, r: balloon.radius, ...stroked } } satisfies SvgShape] : []),
      ...lines.flatMap((line, index): SvgShape[] =>
        line === ''
          ? []
          : [{
              tag: 'text',
              attrs: {
                x: textAt.x,
                y: textAt.y + index * lineHeight,
                transform: turn,
                textAnchor: anchor,
                fill: style.color,
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
              },
              text: line,
            }],
      ),
    ],
  }
}

function getDimensionShape(element: DimensionElement): SvgShape {
  const { style } = element
  const { line, arc, extensions, arrows, textAngle, runs } = getDimensionGeometry(element)
  const stroke = {
    stroke: style.stroke,
    strokeWidth: strokeWidthOf(style),
    strokeDasharray: getShapeStrokeDashArray(style),
    vectorEffect: 'non-scaling-stroke',
  }
  return {
    tag: 'g',
    attrs: { opacity: style.opacity },
    children: [
      ...(arc
        ? [{ tag: 'path', attrs: { d: arcToPath(arc), fill: 'none', ...stroke } } satisfies SvgShape]
        : []),
      ...[...(line ? [line] : []), ...extensions].map(
        ([a, b]): SvgShape => ({ tag: 'line', attrs: { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...stroke } }),
      ),
      ...arrows.map((corners): SvgShape => ({ tag: 'polygon', attrs: { points: pointsToSvgPoints(corners), fill: style.stroke } })),
      ...runs.map(({ text, at, size }): SvgShape => ({
        tag: 'text',
        attrs: {
          x: at.x,
          y: at.y,
          transform: textAngle === 0 ? undefined : `rotate(${formatNumber(textAngle)} ${formatNumber(at.x)} ${formatNumber(at.y)})`,
          textAnchor: 'middle',
          fill: style.color,
          fontFamily: style.fontFamily,
          fontSize: size,
        },
        text,
      })),
    ],
  }
}

function arcToPath(arc: Arc): string {
  const [start, end] = [pointOnArc(arc, 0), pointOnArc(arc, 1)]
  const radius = formatNumber(arc.radius)
  return `M ${formatNumber(start.x)} ${formatNumber(start.y)} A ${radius} ${radius} 0 0 ${arc.sweep > 0 ? 1 : 0} ${formatNumber(end.x)} ${formatNumber(end.y)}`
}

function shapeStyleAttrs(style: ShapeStyle) {
  return {
    fill: style.fill,
    stroke: style.stroke,
    strokeWidth: strokeWidthOf(style),
    strokeDasharray: getShapeStrokeDashArray(style),
    opacity: style.opacity,
    vectorEffect: 'non-scaling-stroke',
  }
}

function lineStyleAttrs(style: LineStyle) {
  return {
    stroke: style.stroke,
    strokeWidth: strokeWidthOf(style),
    strokeDasharray: getShapeStrokeDashArray(style),
    opacity: style.opacity,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    vectorEffect: 'non-scaling-stroke',
    ...getLineMarkerAttrs(style),
  }
}
