import { createEmptyEditorDocument, type EditorDocument } from './EditorDocument'

export function mergeEditorDocumentsById(
  baseDocument: EditorDocument,
  overlayDocument?: EditorDocument,
): EditorDocument {
  if (!overlayDocument) return baseDocument
  if (overlayDocument.elements.length === 0) {
    const settings = mergeSettings(baseDocument, overlayDocument)
    return Object.keys(settings).length === 0 ? baseDocument : { ...baseDocument, ...settings }
  }

  const overlayIds = new Set(overlayDocument.elements.map((element) => element.id))
  const baseOnlyElements = baseDocument.elements.filter((element) => !overlayIds.has(element.id))

  return {
    ...createEmptyEditorDocument({
      camera: overlayDocument.camera,
      nextElementSeq: Math.max(baseDocument.nextElementSeq, overlayDocument.nextElementSeq),
    }),
    ...mergeSettings(baseDocument, overlayDocument),
    elements: [...baseOnlyElements, ...overlayDocument.elements].sort((a, b) => a.order - b.order),
  }
}

/** Units, scale, layers and unknown fields: the overlay's where it has them. Layers are joined by id. */
function mergeSettings(base: EditorDocument, overlay: EditorDocument): Partial<EditorDocument> {
  const units = overlay.units ?? base.units
  const drawingScale = overlay.drawingScale ?? base.drawingScale
  const overlayLayerIds = new Set(overlay.layers?.map((layer) => layer.id))
  const layers =
    base.layers || overlay.layers
      ? [...(base.layers ?? []).filter((layer) => !overlayLayerIds.has(layer.id)), ...(overlay.layers ?? [])]
      : undefined
  const overlayBlockIds = new Set(overlay.blocks?.map((block) => block.id))
  const blocks =
    base.blocks || overlay.blocks
      ? [...(base.blocks ?? []).filter((block) => !overlayBlockIds.has(block.id)), ...(overlay.blocks ?? [])]
      : undefined
  const extra = base.extra || overlay.extra ? { ...base.extra, ...overlay.extra } : undefined
  return {
    ...(units === undefined ? null : { units }),
    ...(drawingScale === undefined ? null : { drawingScale }),
    ...(layers === undefined ? null : { layers }),
    ...(blocks === undefined ? null : { blocks }),
    ...(extra === undefined ? null : { extra }),
  }
}
