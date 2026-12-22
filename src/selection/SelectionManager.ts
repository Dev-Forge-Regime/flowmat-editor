import { getElementBounds } from '../geometry/Bounds'
import { crossPieces, getElementPath } from '../edit/Path'
import { getPolylineBounds, getPolylineSegments } from '../geometry/Arc'
import { boxFromPoints, containsPointInBox, normalizeBox, unionBoxes, type Box2 } from '../geometry/Box2'
import { toCanvasPoint } from '../geometry/Placement'
import type { EditorElement } from '../model/EditorElement'
import type { EditorDocument } from '../model/EditorDocument'
import type { ElementId } from '../model/ElementId'

export function getSelectedElementIds(doc: EditorDocument): ElementId[] {
  const existingIds = new Set(doc.elements.map((element) => element.id))
  return doc.selectedIds.filter((id) => existingIds.has(id))
}

export function getSelectedElementBounds(doc: EditorDocument): Box2 | null {
  const selectedIds = new Set(getSelectedElementIds(doc))
  const boxes = doc.elements.filter((element) => selectedIds.has(element.id)).map(getElementBounds)
  return boxes.length === 0 ? null : unionBoxes(boxes)
}

/** A crossing selection: what has some of its outline in the box, or for other elements, some of its area. */
export function findElementsInBox(elements: readonly EditorElement[], box: Box2): ElementId[] {
  const area = normalizeBox(box)
  return elements
    .filter((element) => !element.hidden && crosses(element, area))
    .map((element) => element.id)
}

/** A window selection: only what lies wholly in the box. */
export function findElementsWithin(elements: readonly EditorElement[], box: Box2): ElementId[] {
  const area = normalizeBox(box)
  return elements
    .filter((element) => {
      if (element.hidden) return false
      const own = extent(element)
      return (
        own !== null &&
        own.x >= area.x && own.y >= area.y &&
        own.x + own.width <= area.x + area.width && own.y + own.height <= area.y + area.height
      )
    })
    .map((element) => element.id)
}

export function setSelection(doc: EditorDocument, ids: readonly ElementId[]): EditorDocument {
  const existingIds = new Set(doc.elements.map((element) => element.id))
  const nextIds: ElementId[] = []
  for (const id of ids) {
    if (existingIds.has(id) && !nextIds.includes(id)) {
      nextIds.push(id)
    }
  }
  return { ...doc, selectedIds: nextIds }
}

export function toggleSelection(doc: EditorDocument, id: ElementId): EditorDocument {
  return doc.selectedIds.includes(id)
    ? { ...doc, selectedIds: doc.selectedIds.filter((selectedId) => selectedId !== id) }
    : setSelection(doc, [...doc.selectedIds, id])
}

/** The box around an element as it stands on the canvas, turned. */
function extent(element: EditorElement): Box2 | null {
  const path = getElementPath(element)
  if (path) {
    return getPolylineBounds(path.points, path.closed)
  }
  if (element.type === 'group') return getElementBounds(element)
  const place = toCanvasPoint(element)
  return boxFromPoints(
    [
      { x: 0, y: 0 },
      { x: element.width, y: 0 },
      { x: element.width, y: element.height },
      { x: 0, y: element.height },
    ].map(place),
  )
}

function crosses(element: EditorElement, box: Box2): boolean {
  const path = getElementPath(element)
  if (!path) {
    const own = extent(element)
    return own !== null && intersectsBox(own, box)
  }
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
    { x: box.x, y: box.y + box.height },
  ]
  const edges = corners.map((corner, index) => ({ start: corner, end: corners[(index + 1) % 4], arc: null }))
  return getPolylineSegments(path.points, path.closed).some(
    (piece) => containsPointInBox(box, piece.start) || containsPointInBox(box, piece.end) ||
      edges.some((edge) => crossPieces(piece, edge).length > 0),
  )
}

function intersectsBox(a: Box2, b: Box2): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
}
