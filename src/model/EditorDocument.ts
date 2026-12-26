import type { Camera } from './Camera'
import { createCamera } from './Camera'
import type { EditorElement } from './EditorElement'
import type { ElementId } from './ElementId'
import { renameElementIds } from './ElementRefs'
import type { BlockDefinition } from './Block'
import type { DimensionStyleDefinition } from './DimensionStyles'
import type { Layout } from './Layout'
import type { EditorLayer } from './EditorLayer'

/** The real-world length of one canvas unit. */
export type LengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft'

export const EDITOR_DOCUMENT_SCHEMA_VERSION = 1

/**
 * The version written for a document that holds something a version 1 reader would lose or cannot read. Versions up to
 * 0.2.0 refuse it, which keeps them from saving over it without that content.
 */
export const EDITOR_DOCUMENT_DRAFTING_SCHEMA_VERSION = 2

/** Version 2 readers refuse a type they do not know, so a document with a leader says so. */
export const EDITOR_DOCUMENT_LEADER_SCHEMA_VERSION = 3

/** Points and construction lines came after version 3. */
export const EDITOR_DOCUMENT_CONSTRUCTION_SCHEMA_VERSION = 4

/** Tables came after version 4. */
export const EDITOR_DOCUMENT_TABLE_SCHEMA_VERSION = 5

/** Layouts, and dimension styles that change what a dimension says, came after version 5. */
export const EDITOR_DOCUMENT_LAYOUT_SCHEMA_VERSION = 6

/** Diameter and ordinate dimensions, tolerances, leaders with more lines or a balloon, wipeouts and underlays. */
export const EDITOR_DOCUMENT_ANNOTATION_SCHEMA_VERSION = 7

/** Whether the document holds anything that came with version 7, in the drawing, a block or a layout. */
function holdsVersion7(doc: EditorDocument): boolean {
  const toleranced = new Set((doc.dimensionStyles ?? []).filter((style) => style.tolerance !== undefined).map((style) => style.id))
  const is = (element: EditorElement) =>
    element.type === 'wipeout' ||
    element.type === 'image' ||
    (element.type === 'leader' && (element.branches !== undefined || element.frame !== undefined)) ||
    (element.type === 'dimension' &&
      (element.kind === 'diameter' || element.kind === 'ordinate' || element.style?.tolerance !== undefined || toleranced.has(element.styleId ?? '')))
  return (
    doc.elements.some(is) ||
    (doc.blocks?.some((block) => block.elements.some(is)) ?? false) ||
    (doc.layouts?.some((layout) => layout.elements.some(is)) ?? false)
  )
}

/**
 * Whether something is drawn in a style that multiplies or adds to the measured value: a reader that does not know it
 * would write a wrong number on moving the dimension.
 */
function saysOtherNumbers(doc: EditorDocument): boolean {
  const styles = new Set(
    (doc.dimensionStyles ?? [])
      .filter((style) => ['factor', 'prefix', 'suffix'].some((key) => (style as unknown as Record<string, unknown>)[key] !== undefined))
      .map((style) => style.id),
  )
  return [...doc.elements, ...(doc.blocks?.flatMap((block) => block.elements) ?? [])].some(
    (element) =>
      // A dimension keeps what its style wrote when the style is taken out.
      (element.type === 'dimension' && ['factor', 'prefix', 'suffix'].some((key) => (element.style as unknown as Record<string, unknown>)?.[key] !== undefined)) ||
      ((element.type === 'dimension' || element.type === 'leader') && styles.has(element.styleId ?? '')),
  )
}

/** The oldest format that holds everything in the document. */
export function requiredSchemaVersion(doc: EditorDocument): number {
  const holds = (...types: EditorElement['type'][]) => {
    const found = (element: EditorElement) => types.includes(element.type)
    return doc.elements.some(found) || (doc.blocks?.some((block) => block.elements.some(found)) ?? false)
  }
  if (holdsVersion7(doc)) return EDITOR_DOCUMENT_ANNOTATION_SCHEMA_VERSION
  // An empty list of layouts holds nothing an older reader could lose.
  if ((doc.layouts?.length ?? 0) > 0 || saysOtherNumbers(doc)) return EDITOR_DOCUMENT_LAYOUT_SCHEMA_VERSION
  if (holds('table')) return EDITOR_DOCUMENT_TABLE_SCHEMA_VERSION
  if (holds('point', 'xline', 'ray')) return EDITOR_DOCUMENT_CONSTRUCTION_SCHEMA_VERSION
  if (holds('leader')) {
    return EDITOR_DOCUMENT_LEADER_SCHEMA_VERSION
  }
  const drafting =
    doc.units !== undefined ||
    doc.drawingScale !== undefined ||
    (doc.layers?.length ?? 0) > 0 ||
    (doc.blocks?.length ?? 0) > 0 ||
    (doc.dimensionStyles?.length ?? 0) > 0 ||
    doc.elements.some(
      (element) =>
        element.type === 'dimension' || element.type === 'polyline' || element.type === 'insert' || element.layerId != null || element.byLayer !== undefined ||
        ('style' in element && usesDraftingStyle(element.style)),
    )
  return drafting ? EDITOR_DOCUMENT_DRAFTING_SCHEMA_VERSION : EDITOR_DOCUMENT_SCHEMA_VERSION
}

export interface EditorDocument {
  schemaVersion: number
  version?: number
  elements: readonly EditorElement[]
  selectedIds: readonly ElementId[]
  camera: Camera
  nextElementSeq: number
  /** Unset for drawings in plain canvas units. */
  units?: LengthUnit
  /** The n of a 1:n drawing scale, for output and annotation sizes. Coordinates stay real sizes. */
  drawingScale?: number
  layers?: readonly EditorLayer[]
  blocks?: readonly BlockDefinition[]
  dimensionStyles?: readonly DimensionStyleDefinition[]
  /** Sheets of paper with viewports on the model. Left out and an empty list are told apart. */
  layouts?: readonly Layout[]
  /** Fields of a read document that this version does not know. They are written back unchanged. */
  extra?: Readonly<Record<string, unknown>>
}

export function createEmptyEditorDocument(input: Partial<Pick<EditorDocument, 'camera' | 'nextElementSeq'>> = {}): EditorDocument {
  return {
    schemaVersion: EDITOR_DOCUMENT_SCHEMA_VERSION,
    elements: [],
    selectedIds: [],
    camera: createCamera(input.camera),
    nextElementSeq: input.nextElementSeq ?? 1,
  }
}

export function getElementById(doc: EditorDocument, id: ElementId): EditorElement | undefined {
  return doc.elements.find((element) => element.id === id)
}

export function insertElement(doc: EditorDocument, element: EditorElement): EditorDocument {
  if (getElementById(doc, element.id)) {
    throw new Error(`Element already exists: ${element.id}`)
  }
  return {
    ...doc,
    elements: [...doc.elements, element].sort((a, b) => a.order - b.order),
  }
}

export function replaceElement(doc: EditorDocument, nextElement: EditorElement): EditorDocument {
  let replaced = false
  const elements = doc.elements.map((element) => {
    if (element.id !== nextElement.id) return element
    replaced = true
    return nextElement
  })

  if (!replaced) {
    throw new Error(`Element does not exist: ${nextElement.id}`)
  }

  return {
    ...doc,
    elements: elements.sort((a, b) => a.order - b.order),
  }
}

export function updateElement(
  doc: EditorDocument,
  id: ElementId,
  updater: (element: EditorElement) => EditorElement,
): EditorDocument {
  const element = getElementById(doc, id)
  if (!element) {
    throw new Error(`Element does not exist: ${id}`)
  }
  return replaceElement(doc, updater(element))
}

export function deleteElements(doc: EditorDocument, ids: readonly ElementId[]): EditorDocument {
  if (ids.length === 0) return doc

  const idSet = new Set(ids)
  return {
    ...doc,
    elements: doc.elements
      .filter((element) => !idSet.has(element.id))
      .map((element) => detachDanglingBindings(element, idSet)),
    selectedIds: doc.selectedIds.filter((id) => !idSet.has(id)),
  }
}

/**
 * When an anchor shape is deleted, any connector line bound to it is detached
 * (kept as a plain freeform line) rather than deleted along with it.
 */
function detachDanglingBindings(element: EditorElement, deletedIds: ReadonlySet<ElementId>): EditorElement {
  // A dimension stays where it is, no longer following what has gone.
  if (element.type === 'dimension' && element.anchors) {
    if (!Object.values(element.anchors).some((anchor) => deletedIds.has(anchor.elementId))) return element
    return renameElementIds(element, (id) => (deletedIds.has(id) ? null : id))
  }
  if (element.type !== 'line') return element
  const startBinding = element.startBinding && deletedIds.has(element.startBinding.elementId) ? null : element.startBinding
  const endBinding = element.endBinding && deletedIds.has(element.endBinding.elementId) ? null : element.endBinding
  if (startBinding === element.startBinding && endBinding === element.endBinding) return element
  return { ...element, startBinding, endBinding }
}

export function selectElements(doc: EditorDocument, ids: readonly ElementId[]): EditorDocument {
  const existingIds = new Set(doc.elements.map((element) => element.id))
  return {
    ...doc,
    selectedIds: ids.filter((id) => existingIds.has(id)),
  }
}

export function withCamera(doc: EditorDocument, camera: Camera): EditorDocument {
  return {
    ...doc,
    camera: { ...camera, ...createCamera(camera) },
  }
}

/** Hatching, millimetre widths and dash-dot lines came with version 2. */
function usesDraftingStyle(style: object): boolean {
  const { hatch, lineWeight, strokeStyle } = style as { hatch?: unknown; lineWeight?: unknown; strokeStyle?: unknown }
  return hatch !== undefined || lineWeight !== undefined || strokeStyle === 'dashdot'
}
