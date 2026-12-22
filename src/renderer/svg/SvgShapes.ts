import type { EditorElement, LineStyle, ShapeStyle } from '../../model/EditorElement'
import { freehandPointsToPath, getLineMarkerAttrs, getShapeStrokeDashArray, pointsToSvgPoints } from './SvgRenderer'

/**
 * What one element draws, independent of who draws it. The React binding renders it on screen and the SVG export writes
 * it as text, so both follow the same rules.
 */
export interface SvgShape {
  tag: 'rect' | 'ellipse' | 'polygon' | 'line' | 'path' | 'text'
  /** Keyed by React prop name. Coordinates are local to the element. */
  attrs: Record<string, string | number | undefined>
  /** Text content, for `text` only. */
  text?: string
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
    default:
      return null
  }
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
