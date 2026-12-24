import { createPointElement } from '../elements/ConstructionElements'
import type { PathPlace } from '../edit/Divide'
import { createInsertElement, getBlockById } from './Block'
import type { EditorDocument } from './EditorDocument'
import type { ByLayer, EditorElement } from './EditorElement'
import { createElementId } from './ElementId'

export interface PlacingOptions {
  /** A block of the document to put at each place; points when left out. */
  blockId?: string
  /** Turn each block to run the way the path does there. */
  align?: boolean
  layerId?: string | null
  byLayer?: ByLayer
}

/**
 * The document with a point, or a block, at each place, under new ids and on top. The document itself when there is
 * nothing to put or the block is not there.
 */
export function placeAlong(document: EditorDocument, places: readonly PathPlace[], options: PlacingOptions = {}): EditorDocument {
  const block = options.blockId === undefined ? null : getBlockById(document.blocks, options.blockId)
  if (places.length === 0 || (options.blockId !== undefined && !block)) return document
  const taken = new Set(document.elements.map((element) => element.id))
  let sequence = Math.max(1, document.nextElementSeq)
  let order = Math.max(0, ...document.elements.map((element) => element.order))
  const layer = {
    ...(options.layerId == null ? null : { layerId: options.layerId }),
    ...(options.byLayer === undefined ? null : { byLayer: options.byLayer }),
  }
  const made = places.map(({ at, angle }): EditorElement => {
    const kind = block ? 'insert' : 'shape'
    while (taken.has(createElementId(sequence, kind))) sequence += 1
    const id = createElementId(sequence, kind)
    taken.add(id)
    order += 1
    return block
      ? { ...createInsertElement(block, { id, at, order, rotation: options.align ? angle : 0 }, document.blocks), ...layer }
      : createPointElement({ id, at, order, ...layer })
  })
  return { ...document, elements: [...document.elements, ...made], nextElementSeq: sequence + 1 }
}
