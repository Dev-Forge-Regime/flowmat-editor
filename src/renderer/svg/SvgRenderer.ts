import { explodeInserts, type BlockDefinition } from '../../model/Block'
import { applyLayers, type EditorLayer } from '../../model/EditorLayer'
import { getPolylineSegments, type PolylineVertex } from '../../geometry/Arc'
import type { Vec2 } from '../../geometry/Vec2'
import type { EditorElement, LineStyle, ShapeStyle } from '../../model/EditorElement'

export interface SvgElementRenderNode {
  id: string
  element: EditorElement
  transform: string
}

export function toSvgRenderNodes(
  elements: readonly EditorElement[],
  layers?: readonly EditorLayer[],
  blocks?: readonly BlockDefinition[],
): SvgElementRenderNode[] {
  const shown = applyLayers(elements, layers)
    .filter((element) => !element.hidden)
    .slice()
    .sort((a, b) => a.order - b.order)
  // An insert draws the elements of its block, each under the insert's id.
  return explodeInserts(shown, blocks, layers).map((element, index, all) => ({
    // Unique among the nodes, for renderers that need a key.
    id: index > 0 && all[index - 1].id === element.id ? `${element.id}/${index}` : element.id,
    element,
    transform: getElementSvgTransform(element),
  }))
}

export function getElementSvgTransform(element: EditorElement): string {
  const transforms = [`translate(${formatNumber(element.x)} ${formatNumber(element.y)})`]
  if (element.rotation !== 0) {
    transforms.push(
      `rotate(${formatNumber(element.rotation)} ${formatNumber(element.width / 2)} ${formatNumber(element.height / 2)})`,
    )
  }
  return transforms.join(' ')
}

export function pointsToSvgPoints(points: readonly Vec2[]): string {
  return points.map((point) => `${formatNumber(point.x)},${formatNumber(point.y)}`).join(' ')
}

export function freehandPointsToPath(points: readonly Vec2[]): string {
  if (points.length === 0) return ''
  const [first, ...rest] = points
  return [`M ${formatNumber(first.x)} ${formatNumber(first.y)}`, ...rest.map((point) => `L ${formatNumber(point.x)} ${formatNumber(point.y)}`)].join(' ')
}

export function getShapeStrokeDashArray(style: Pick<ShapeStyle | LineStyle, 'strokeStyle'>): string | undefined {
  if (style.strokeStyle === 'dashed') return '8 6'
  if (style.strokeStyle === 'dotted') return '2 5'
  if (style.strokeStyle === 'dashdot') return '12 4 2 4'
  return undefined
}

export const CONNECTOR_ARROW_MARKER_ID = 'flowmat-editor-arrow'

export function getLineMarkerAttrs(
  style: Pick<LineStyle, 'startArrow' | 'endArrow'>,
): { markerStart?: string; markerEnd?: string } {
  return {
    markerStart: style.startArrow === 'arrow' ? `url(#${CONNECTOR_ARROW_MARKER_ID})` : undefined,
    markerEnd: style.endArrow === 'arrow' ? `url(#${CONNECTOR_ARROW_MARKER_ID})` : undefined,
  }
}

export function formatNumber(value: number): string {
  if (Object.is(value, -0)) return '0'
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

export function polylineToPath(points: readonly PolylineVertex[], closed: boolean): string {
  const segments = getPolylineSegments(points, closed)
  if (segments.length === 0) return ''
  const commands = [`M ${formatNumber(points[0].x)} ${formatNumber(points[0].y)}`]
  for (const { end, arc } of segments) {
    const to = `${formatNumber(end.x)} ${formatNumber(end.y)}`
    if (!arc) {
      commands.push(`L ${to}`)
      continue
    }
    const radius = formatNumber(arc.radius)
    const large = Math.abs(arc.sweep) > Math.PI ? 1 : 0
    commands.push(`A ${radius} ${radius} 0 ${large} ${arc.sweep > 0 ? 1 : 0} ${to}`)
  }
  if (closed) commands.push('Z')
  return commands.join(' ')
}
