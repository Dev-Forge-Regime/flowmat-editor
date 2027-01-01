import { DEFAULT_LINE_STYLE, type ByLayer, type ImageElement, type LineStyle } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { createBaseElement } from './elementDefaults'

export interface CreateImageElementInput {
  id: ElementId
  /** What the host finds the file by, and its name. */
  source: ImageElement['source']
  /** The size of the original. */
  pixels: ImageElement['pixels']
  /** The top left corner, in canvas coordinates. */
  x: number
  y: number
  /** On the canvas; the height follows the picture's own shape. */
  width: number
  rotation?: number
  opacity?: number
  parentId?: ElementId | null
  locked?: boolean
  hidden?: boolean
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  style?: Partial<LineStyle>
}

/** An underlay: a picture the host keeps, placed in the drawing. */
export function createImageElement(input: CreateImageElementInput): ImageElement {
  const { pixels, width } = input
  if (!(pixels.width > 0 && pixels.height > 0 && width > 0)) throw new Error('An underlay needs a size.')
  return {
    ...createBaseElement({ ...input, height: (width * pixels.height) / pixels.width }),
    type: 'image',
    source: { ...input.source },
    pixels: { width: pixels.width, height: pixels.height },
    style: { ...DEFAULT_LINE_STYLE, ...input.style },
  }
}
