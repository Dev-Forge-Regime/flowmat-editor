import { getPolylineBounds } from './Arc'
import { boxFromPoints, type Box2 } from './Box2'
import type { EditorElement } from '../model/EditorElement'

export function getElementBounds(element: EditorElement): Box2 {
  switch (element.type) {
    case 'rectangle':
    case 'ellipse':
    case 'text':
    case 'group':
    case 'insert':
    case 'dimension':
    case 'point':
    case 'xline':
    case 'ray':
    case 'table':
    case 'image':
      return { x: element.x, y: element.y, width: element.width, height: element.height }
    case 'leader':
      return boxFromPoints([
        { x: element.x, y: element.y },
        { x: element.x + element.width, y: element.y + element.height },
        ...(element.branches ?? []).flat().map((point) => ({ x: element.x + point.x, y: element.y + point.y })),
      ])
    case 'polygon':
    case 'wipeout':
    case 'freehand':
      return boxFromPoints(element.points.map((point) => ({ x: element.x + point.x, y: element.y + point.y })))
    case 'polyline': {
      const box = getPolylineBounds(element.points, element.closed)
      return { ...box, x: element.x + box.x, y: element.y + box.y }
    }
    case 'line':
      return boxFromPoints([
        { x: element.x + element.start.x, y: element.y + element.start.y },
        { x: element.x + element.end.x, y: element.y + element.end.y },
      ])
  }
}
