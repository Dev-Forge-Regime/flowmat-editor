import type { ConstructionLineElement, EditorElement } from '../model/EditorElement'
import type { Box2 } from './Box2'
import type { Vec2 } from './Vec2'

/**
 * How far from its base an endless line is followed where a line with ends is needed, such as for a boundary to trim
 * to. Far past any drawing, and near enough to keep crossings exact.
 */
export const CONSTRUCTION_REACH = 1e7

export function isConstructionLine(element: EditorElement): element is ConstructionLineElement {
  return element.type === 'xline' || element.type === 'ray'
}

/** The part followed of an `xline` or `ray`, in its local coordinates, running the way it points. */
export function constructionSegment(element: Pick<ConstructionLineElement, 'type' | 'points'>): [Vec2, Vec2] {
  const [base, through] = element.points
  const length = Math.hypot(through.x - base.x, through.y - base.y)
  const unit = length > 0 ? { x: (through.x - base.x) / length, y: (through.y - base.y) / length } : { x: 1, y: 0 }
  const at = (distance: number) => ({ x: base.x + unit.x * distance, y: base.y + unit.y * distance })
  return [element.type === 'ray' ? at(0) : at(-CONSTRUCTION_REACH), at(CONSTRUCTION_REACH)]
}

/** What of an endless line or ray lies in a box, both in the same coordinates; null when it misses it. */
export function clipConstruction(element: Pick<ConstructionLineElement, 'type' | 'points'>, box: Box2): [Vec2, Vec2] | null {
  const [base, through] = element.points
  const dx = through.x - base.x
  const dy = through.y - base.y
  let from = element.type === 'ray' ? 0 : -Infinity
  let to = Infinity
  for (const [start, step, low, high] of [
    [base.x, dx, box.x, box.x + box.width],
    [base.y, dy, box.y, box.y + box.height],
  ]) {
    if (step === 0) {
      if (start < low || start > high) return null
      continue
    }
    const [near, far] = [(low - start) / step, (high - start) / step].sort((a, b) => a - b)
    from = Math.max(from, near)
    to = Math.min(to, far)
  }
  if (!(from < to) || !Number.isFinite(from) || !Number.isFinite(to)) return null
  return [
    { x: base.x + dx * from, y: base.y + dy * from },
    { x: base.x + dx * to, y: base.y + dy * to },
  ]
}
