import { getGrips, reshapeDimension, type Grip } from '../edit/Grips'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { EditorDocument } from './EditorDocument'
import type { DimensionAnchor, DimensionElement, EditorElement } from './EditorElement'
import type { ElementId } from './ElementId'

/** Canvas units two points may be apart and still be the same one. */
const SAME = 1e-6
const MEASURED = ['from', 'to', 'vertex'] as const

const near = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) <= SAME && Math.abs(a.y - b.y) <= SAME

/**
 * What a dimension's point at `point` can follow: the grip of this element that is there, or null. Elements inside a
 * block cannot be followed.
 */
export function anchorAt(document: EditorDocument, elementId: ElementId, point: Vec2): DimensionAnchor | null {
  const target = document.elements.find((element) => element.id === elementId)
  if (!target || target.type === 'dimension') return null
  const grip = getGrips(target, document.blocks).find((entry) => near(entry.point, point))
  return grip ? { elementId, grip: grip.id } : null
}

/**
 * `next` with the dimensions that hang on changed elements measured again. `previous` is the document before the edit:
 * only what the edit changed is looked at, so a document that is only opened stays as it is. A point follows its grip;
 * when its element is gone or has been cut up, it goes over to a grip the edit left where it was, else it is let go and
 * stays. A dimension moved away from what it hangs on is let go too. Returns `next` itself when nothing hangs on
 * anything that changed.
 */
export function updateAnchoredDimensions(previous: EditorDocument, next: EditorDocument): EditorDocument {
  if (previous.elements === next.elements) return next
  // Only what takes part is looked up, so that a large drawing with a few dimensions stays quick to edit.
  const wanted = new Set<ElementId>()
  for (const element of next.elements) {
    if (element.type !== 'dimension' || !element.anchors) continue
    wanted.add(element.id)
    for (const key of MEASURED) if (element.anchors[key]) wanted.add(element.anchors[key].elementId)
  }
  if (wanted.size === 0) return next
  const byId = (elements: readonly EditorElement[]) => {
    const found = new Map<ElementId, EditorElement>()
    for (const element of elements) if (wanted.has(element.id)) found.set(element.id, element)
    return found
  }
  const before = byId(previous.elements)
  const after = byId(next.elements)
  let edited: { changed: EditorElement[]; added: EditorElement[] } | undefined
  const differences = () => {
    if (edited) return edited
    // Most elements stand where they stood, untouched; only the others have to be looked at by id.
    const was = new Set(previous.elements.filter((element, index) => element !== next.elements[index]).map((element) => element.id))
    const changed = next.elements.filter((element, index) => element !== previous.elements[index] && element.type !== 'dimension')
    return (edited = { changed, added: changed.filter((element) => !was.has(element.id)) })
  }
  const grips = (element: EditorElement): Grip[] => getGrips(element, next.blocks)

  let changed = false
  const elements = next.elements.map((element) => {
    if (element.type !== 'dimension' || !element.anchors) return element
    const made = follow(element, element.anchors)
    if (made !== element) changed = true
    return made
  })
  return changed ? { ...next, elements } : next

  function follow(dimension: DimensionElement, anchors: NonNullable<DimensionElement['anchors']>): DimensionElement {
    const itself = before.get(dimension.id) !== dimension
    const touched = MEASURED.some((key) => {
      const anchor = anchors[key]
      return anchor !== undefined && (itself || after.get(anchor.elementId) !== before.get(anchor.elementId))
    })
    if (!touched) return dimension

    const place = toCanvasPoint(dimension)
    const points: { from: Vec2; to: Vec2; vertex?: Vec2 } = {
      from: place(dimension.from),
      to: place(dimension.to),
      ...(dimension.vertex ? { vertex: place(dimension.vertex) } : null),
    }
    const kept: NonNullable<DimensionElement['anchors']> = {}
    let moved = false
    let relinked = false
    for (const key of MEASURED) {
      const anchor = anchors[key]
      const point = points[key]
      if (!anchor || !point) continue
      const target = after.get(anchor.elementId)
      const old = before.get(anchor.elementId)
      if (!itself && target === old) {
        kept[key] = anchor
        continue
      }
      if (dimension.kind === 'radius' || dimension.kind === 'diameter') {
        // Only the centre is held: the other end keeps its direction, on the circle whatever its size now.
        if (key !== 'from' || target?.type !== 'ellipse' || Math.abs(target.width - target.height) > SAME) {
          relinked = true
          continue
        }
        const center = toCanvasPoint(target)({ x: target.width / 2, y: target.height / 2 })
        const radius = target.width / 2
        const length = Math.hypot(points.to.x - point.x, points.to.y - point.y)
        if (near(center, point) && Math.abs(length - radius) <= SAME) kept[key] = anchor
        else if (target !== old && length > 0 && radius > 0) {
          points.to = {
            x: center.x + ((points.to.x - point.x) / length) * radius,
            y: center.y + ((points.to.y - point.y) / length) * radius,
          }
          points.from = center
          moved = true
          kept[key] = anchor
        } else relinked = true
        continue
      }

      // Moved together with its element, or made on it: it sits on a grip already.
      if (itself && target) {
        const there = grips(target).filter((grip) => near(grip.point, point))
        const grip = there.find((entry) => entry.id === anchor.grip) ?? there[0]
        if (grip) {
          kept[key] = grip.id === anchor.grip ? anchor : { ...anchor, grip: grip.id }
          relinked ||= grip.id !== anchor.grip
          continue
        }
        // It was moved away from what it hung on.
        if (target === old) {
          relinked = true
          continue
        }
      }

      const was = old && grips(old).find((grip) => grip.id === anchor.grip)?.point
      const own = target && old ? sameGrip(old, target, anchor.grip) : undefined
      // A piece cut off keeps the point where it was.
      const piece = was && !(own && near(own.point, was)) ? holding(differences().added, was) : undefined
      const found =
        own && !piece
          ? { point: own.point, anchor: own.id === anchor.grip ? anchor : { elementId: anchor.elementId, grip: own.id } }
          : was
            ? (piece ?? holding([...(target ? [target] : []), ...differences().changed], was))
            : undefined
      if (!found) {
        relinked = true
        continue
      }
      kept[key] = found.anchor
      relinked ||= found.anchor !== anchor
      if (!near(found.point, point)) {
        points[key] = found.point
        moved = true
      }
    }

    if (!moved && !relinked) return dimension
    const shaped = moved ? reshapeDimension(dimension, points) : dimension
    const { anchors: _, ...rest } = shaped
    return Object.keys(kept).length > 0 ? { ...rest, anchors: kept } : rest
  }

  /** A grip at a point on one of these, and the anchor that names it. */
  function holding(candidates: readonly EditorElement[], point: Vec2): { point: Vec2; anchor: DimensionAnchor } | undefined {
    for (const element of candidates) {
      const grip = grips(element).find((entry) => near(entry.point, point))
      if (grip) return { point: grip.point, anchor: { elementId: element.id, grip: grip.id } }
    }
    return undefined
  }

  /** The grip of the edited element that stands for the same place, while its points are still numbered alike. */
  function sameGrip(old: EditorElement, target: EditorElement, id: string): Grip | undefined {
    const now = grips(target)
    // A rectangle that is stretched out of square becomes a polygon with its corners in the same order.
    if (old.type === 'rectangle' && (target.type === 'polygon' || target.type === 'polyline')) {
      const renamed = id.replace(/^corner-/, 'vertex-').replace(/^side-/, 'edge-')
      return now.find((grip) => grip.id === renamed)
    }
    const kin = old.type === target.type || (old.type === 'polygon' && target.type === 'polyline')
    return kin && grips(old).length === now.length ? now.find((grip) => grip.id === id) : undefined
  }
}
