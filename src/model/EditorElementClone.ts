import { mapLeader } from '../geometry/Leader'
import type { EditorElement } from './EditorElement'
import type { ElementId } from './ElementId'
import type { Vec2 } from '../geometry/Vec2'

const DEFAULT_CLONE_OFFSET: Vec2 = Object.freeze({ x: 24, y: 24 })

export function cloneEditorElement(
  element: EditorElement,
  id: ElementId,
  order: number,
  offset: Vec2 = DEFAULT_CLONE_OFFSET,
): EditorElement {
  switch (element.type) {
    case 'rectangle':
    case 'ellipse':
    case 'text':
    case 'point':
    case 'image':
      return { ...element, id, x: element.x + offset.x, y: element.y + offset.y, order, parentId: null }
    case 'polygon':
    case 'wipeout':
    case 'polyline':
    case 'xline':
    case 'ray':
      return {
        ...element,
        id,
        x: element.x + offset.x,
        y: element.y + offset.y,
        order,
        parentId: null,
        points: element.points.map((point) => ({ ...point })),
      }
    case 'leader':
      return mapLeader({ ...element, id, x: element.x + offset.x, y: element.y + offset.y, order, parentId: null }, (point) => ({ ...point }))
    case 'freehand':
      return {
        ...element,
        id,
        x: element.x + offset.x,
        y: element.y + offset.y,
        order,
        parentId: null,
        points: element.points.map((point) => ({ ...point })),
      }
    case 'line':
      return {
        ...element,
        id,
        x: element.x + offset.x,
        y: element.y + offset.y,
        order,
        parentId: null,
        start: { ...element.start },
        end: { ...element.end },
      }
    case 'dimension':
      return {
        ...element,
        id,
        x: element.x + offset.x,
        y: element.y + offset.y,
        order,
        parentId: null,
        from: { ...element.from },
        ...(element.vertex ? { vertex: { ...element.vertex } } : null),
        to: { ...element.to },
        ...(element.anchors ? { anchors: { ...element.anchors } } : null),
      }
    case 'insert':
      return {
        ...element,
        id,
        x: element.x + offset.x,
        y: element.y + offset.y,
        order,
        parentId: null,
        ...(element.attributes ? { attributes: { ...element.attributes } } : null),
      }
    case 'table':
      return {
        ...element,
        id,
        x: element.x + offset.x,
        y: element.y + offset.y,
        order,
        parentId: null,
        columns: [...element.columns],
        rows: [...element.rows],
        cells: element.cells.map((cell) => ({ ...cell })),
      }
    case 'group':
      return {
        ...element,
        id,
        x: element.x + offset.x,
        y: element.y + offset.y,
        order,
        parentId: null,
        childIds: [],
      }
  }
}
