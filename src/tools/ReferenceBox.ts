import { createRectangleElement } from '../elements/RectangleElement'
import type { RectangleElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'

/**
 * A box the host shows in the drawing, such as a process on a flow: something to snap and dimension to, in canvas units.
 * It is not part of the document, so it is never saved, selected, edited or exported.
 */
export interface ReferenceBox {
  id: string
  x: number
  y: number
  width: number
  height: number
  /** Degrees clockwise about the box's centre. */
  rotation?: number
}

/** The boxes as outlines that snapping and dimensioning understand. */
export function toReferenceElements(boxes: readonly ReferenceBox[]): RectangleElement[] {
  return boxes.map((box) =>
    createRectangleElement({
      id: toElementId(`reference-${box.id}`),
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      rotation: box.rotation,
    }),
  )
}
