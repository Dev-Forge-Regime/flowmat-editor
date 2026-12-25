import type { EditorDocument } from './EditorDocument'
import { PIXELS_PER_MILLIMETRE, type EditorElement, type StrokeStyle } from './EditorElement'
import type { ElementId } from './ElementId'

export interface EditorLayer {
  id: string
  name: string
  visible: boolean
  locked: boolean
  color?: string
  lineType?: StrokeStyle
  /** Printed line width in millimetres. */
  lineWeight?: number
}

export function createLayer(input: Pick<EditorLayer, 'id' | 'name'> & Partial<EditorLayer>): EditorLayer {
  return { visible: true, locked: false, ...input }
}

export function getLayerById(doc: EditorDocument, id: string): EditorLayer | undefined {
  return doc.layers?.find((layer) => layer.id === id)
}

export function getElementLayer(doc: EditorDocument, element: EditorElement): EditorLayer | undefined {
  return element.layerId == null ? undefined : getLayerById(doc, element.layerId)
}

export function addLayer(doc: EditorDocument, layer: EditorLayer): EditorDocument {
  if (getLayerById(doc, layer.id)) {
    throw new Error(`Layer already exists: ${layer.id}`)
  }
  return { ...doc, layers: [...(doc.layers ?? []), layer] }
}

export function updateLayer(doc: EditorDocument, id: string, changes: Partial<Omit<EditorLayer, 'id'>>): EditorDocument {
  requireLayer(doc, id)
  const changed = (layer: EditorLayer) => {
    const next: Record<string, unknown> = { ...layer, ...changes, id }
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    return next as unknown as EditorLayer
  }
  return { ...doc, layers: doc.layers!.map((layer) => (layer.id === id ? changed(layer) : layer)) }
}

/** Removes a layer. Its elements move to `moveTo`, or to no layer; none is deleted. */
export function removeLayer(doc: EditorDocument, id: string, moveTo: string | null = null): EditorDocument {
  requireLayer(doc, id)
  if (moveTo === id) {
    throw new Error(`Cannot move elements to the layer being removed: ${id}`)
  }
  const onLayer = doc.elements.filter((element) => element.layerId === id).map((element) => element.id)
  const moved = setElementLayer(doc, onLayer, moveTo)
  // Layouts draw on layers too, and their viewports may name the one that goes.
  const layouts = moved.layouts?.map((layout) => ({
    ...layout,
    elements: layout.elements.map((element) => (element.layerId === id ? { ...element, layerId: moveTo } : element)),
    viewports: layout.viewports.map((viewport) =>
      viewport.hiddenLayerIds?.includes(id) ? { ...viewport, hiddenLayerIds: viewport.hiddenLayerIds.filter((entry) => entry !== id) } : viewport,
    ),
  }))
  return { ...moved, layers: moved.layers!.filter((layer) => layer.id !== id), ...(layouts ? { layouts } : null) }
}

export function setElementLayer(doc: EditorDocument, ids: readonly ElementId[], layerId: string | null): EditorDocument {
  if (layerId !== null) requireLayer(doc, layerId)
  const idSet = new Set(ids)
  return {
    ...doc,
    elements: doc.elements.map((element) => (idSet.has(element.id) ? { ...element, layerId } : element)),
  }
}

/**
 * Elements as their layers show them: hidden or locked with their layer, and with the layer's colour, line type and line
 * width where `byLayer` asks for it. Drawing, hit testing and selection work on this list; documents keep their own values.
 */
export function applyLayers(
  elements: readonly EditorElement[],
  layers: readonly EditorLayer[] | undefined,
): readonly EditorElement[] {
  if (!layers || layers.length === 0) return elements
  const byId = new Map(layers.map((layer) => [layer.id, layer]))
  return elements.map((element) => {
    const layer = element.layerId == null ? undefined : byId.get(element.layerId)
    return layer ? applyLayer(element, layer) : element
  })
}

function applyLayer(element: EditorElement, layer: EditorLayer): EditorElement {
  const state = { hidden: element.hidden || !layer.visible, locked: element.locked || layer.locked }
  const color = element.byLayer?.color ? layer.color : undefined

  if (element.type === 'group' || element.type === 'insert') return { ...element, ...state }
  if (element.type === 'text') {
    return { ...element, ...state, style: color === undefined ? element.style : { ...element.style, color } }
  }

  const stroke = {
    // An area hatched without an outline keeps none, whatever its layer's colour.
    ...(color === undefined || ('stroke' in element.style && element.style.stroke === 'none') ? null : { stroke: color }),
    ...(element.byLayer?.lineType && layer.lineType !== undefined ? { strokeStyle: layer.lineType } : null),
    ...(element.byLayer?.lineWeight && layer.lineWeight !== undefined
      ? { strokeWidth: layer.lineWeight * PIXELS_PER_MILLIMETRE, lineWeight: layer.lineWeight }
      : null),
  }
  // The text of a dimension, leader or table takes the layer colour with its lines.
  const textColor = (element.type === 'dimension' || element.type === 'leader' || element.type === 'table') && color !== undefined ? { color } : null
  return { ...element, ...state, style: { ...element.style, ...stroke, ...textColor } } as EditorElement
}

/**
 * Gives elements their own line type or millimetre width, which then no longer come from their layer. An undefined width
 * goes back to the element's `strokeWidth`. Text and groups have no stroke and are left as they are.
 */
export function setLineStyle(
  doc: EditorDocument,
  ids: readonly ElementId[],
  changes: { lineType?: StrokeStyle; lineWeight?: number | null },
): EditorDocument {
  const chosen = new Set(ids)
  return {
    ...doc,
    elements: doc.elements.map((element) => {
      if (!chosen.has(element.id) || element.type === 'text' || element.type === 'group' || element.type === 'insert') return element
      const style: Record<string, unknown> = { ...element.style }
      const byLayer = { ...element.byLayer }
      if (changes.lineType !== undefined) {
        style.strokeStyle = changes.lineType
        delete byLayer.lineType
      }
      if (changes.lineWeight !== undefined) {
        if (changes.lineWeight === null) delete style.lineWeight
        else style.lineWeight = changes.lineWeight
        delete byLayer.lineWeight
      }
      return { ...element, style, ...(element.byLayer ? { byLayer } : null) } as unknown as EditorElement
    }),
  }
}

function requireLayer(doc: EditorDocument, id: string): void {
  if (!getLayerById(doc, id)) {
    throw new Error(`Layer does not exist: ${id}`)
  }
}
