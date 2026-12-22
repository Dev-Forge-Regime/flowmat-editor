import type { EditorDocument } from './EditorDocument'
import type { EditorElement, StrokeStyle } from './EditorElement'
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
  return { ...doc, layers: doc.layers!.map((layer) => (layer.id === id ? { ...layer, ...changes, id } : layer)) }
}

/** Removes a layer. Its elements move to `moveTo`, or to no layer; none is deleted. */
export function removeLayer(doc: EditorDocument, id: string, moveTo: string | null = null): EditorDocument {
  requireLayer(doc, id)
  if (moveTo === id) {
    throw new Error(`Cannot move elements to the layer being removed: ${id}`)
  }
  const onLayer = doc.elements.filter((element) => element.layerId === id).map((element) => element.id)
  const moved = setElementLayer(doc, onLayer, moveTo)
  return { ...moved, layers: moved.layers!.filter((layer) => layer.id !== id) }
}

export function setElementLayer(doc: EditorDocument, ids: readonly ElementId[], layerId: string | null): EditorDocument {
  if (layerId !== null) requireLayer(doc, layerId)
  const idSet = new Set(ids)
  return {
    ...doc,
    elements: doc.elements.map((element) => (idSet.has(element.id) ? { ...element, layerId } : element)),
  }
}

function requireLayer(doc: EditorDocument, id: string): void {
  if (!getLayerById(doc, id)) {
    throw new Error(`Layer does not exist: ${id}`)
  }
}
