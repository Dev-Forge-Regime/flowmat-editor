import { pointOnArc, type Arc } from '../../geometry/Arc'
import { getDimensionGeometry } from '../../geometry/Dimension'
import type { DimensionElement, EditorElement, LineStyle, ShapeStyle } from '../../model/EditorElement'
import { formatNumber, freehandPointsToPath, getLineMarkerAttrs, getShapeStrokeDashArray, pointsToSvgPoints, polylineToPath } from './SvgRenderer'

/**
 * What one element draws, independent of who draws it. The React binding renders it on screen and the SVG export writes
 * it as text, so both follow the same rules.
 */
export interface SvgShape {
  tag: 'rect' | 'ellipse' | 'polygon' | 'line' | 'path' | 'text' | 'g'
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
      return { tag: 'polygon', attrs: { points: pointsToSvgPoints(element.points), ...shapeStyleAttrs(element.style) } }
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
      return {
        tag: 'text',
        attrs: {
          x: 0,
          y: element.style.fontSize,
          fill: element.style.color,
          fontFamily: element.style.fontFamily,
          fontSize: element.style.fontSize,
          fontWeight: element.style.fontWeight,
          opacity: element.style.opacity,
        },
        text: element.text,
      }
    case 'dimension':
      return getDimensionShape(element)
    default:
      return null
  }
}

function getDimensionShape(element: DimensionElement): SvgShape {
  const { style } = element
  const { line, arc, extensions, arrows, textAt, textAngle, text } = getDimensionGeometry(element)
  const stroke = {
    stroke: style.stroke,
    strokeWidth: style.strokeWidth,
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
    strokeWidth: style.strokeWidth,
    strokeDasharray: getShapeStrokeDashArray(style),
    opacity: style.opacity,
    vectorEffect: 'non-scaling-stroke',
  }
}

function lineStyleAttrs(style: LineStyle) {
  return {
    stroke: style.stroke,
    strokeWidth: style.strokeWidth,
    strokeDasharray: getShapeStrokeDashArray(style),
    opacity: style.opacity,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    vectorEffect: 'non-scaling-stroke',
    ...getLineMarkerAttrs(style),
  }
}
