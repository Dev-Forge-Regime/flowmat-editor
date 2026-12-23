import { isTextBlock, layoutText } from '../../elements/TextLayout'
import { pointOnArc, type Arc } from '../../geometry/Arc'
import { getLeaderGeometry } from '../../geometry/Leader'
import { getDimensionGeometry } from '../../geometry/Dimension'
import { strokeWidthOf, type DimensionElement, LeaderElement, EditorElement, LineStyle, Hatch, ShapeStyle, TextElement } from '../../model/EditorElement'
import { formatNumber, freehandPointsToPath, getLineMarkerAttrs, getShapeStrokeDashArray, pointsToSvgPoints, polylineToPath } from './SvgRenderer'

/**
 * What one element draws, independent of who draws it. The React binding renders it on screen and the SVG export writes
 * it as text, so both follow the same rules.
 */
export interface SvgShape {
  tag: 'rect' | 'ellipse' | 'polygon' | 'line' | 'path' | 'text' | 'g' | 'defs' | 'pattern' | 'polyline'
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

/** Returns null for elements that draw nothing themselves (groups, unknown types). */
export function getSvgElementShape(element: EditorElement): SvgShape | null {
  const outline = getPlainShape(element)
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

function getPlainShape(element: EditorElement): SvgShape | null {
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
          d: polylineToPath(element.points, element.closed),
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
    default:
      return null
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
  const { path, arrow, lines, textAt, textAngle, anchor, lineHeight } = getLeaderGeometry(element)
  const turn = textAngle === 0 ? undefined : `rotate(${textAngle} ${formatNumber(textAt.x)} ${formatNumber(textAt.y)})`
  return {
    tag: 'g',
    attrs: { opacity: style.opacity },
    children: [
      {
        tag: 'polyline',
        attrs: {
          points: pointsToSvgPoints(path),
          fill: 'none',
          stroke: style.stroke,
          strokeWidth: strokeWidthOf(style),
          strokeDasharray: getShapeStrokeDashArray(style),
          vectorEffect: 'non-scaling-stroke',
        },
      },
      ...(arrow ? [{ tag: 'polygon', attrs: { points: pointsToSvgPoints(arrow), fill: style.stroke } } satisfies SvgShape] : []),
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
  const { line, arc, extensions, arrows, textAt, textAngle, text } = getDimensionGeometry(element)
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
      {
        tag: 'text',
        attrs: {
          x: textAt.x,
          y: textAt.y,
          transform:
            textAngle === 0 ? undefined : `rotate(${formatNumber(textAngle)} ${formatNumber(textAt.x)} ${formatNumber(textAt.y)})`,
          textAnchor: 'middle',
          fill: style.color,
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
        },
        text,
      },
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
