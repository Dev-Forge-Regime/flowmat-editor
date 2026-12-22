import type { Vec2 } from './Vec2'
import type { EditorElement } from '../model/EditorElement'

/** Maps an element's local coordinates to the canvas, as `getElementSvgTransform` draws it. */
export function toCanvasPoint(
  element: Pick<EditorElement, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
): (local: Vec2) => Vec2 {
  const radians = (element.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const centerX = element.width / 2
  const centerY = element.height / 2
  return ({ x, y }) => ({
    x: element.x + centerX + (x - centerX) * cos - (y - centerY) * sin,
    y: element.y + centerY + (x - centerX) * sin + (y - centerY) * cos,
  })
}
