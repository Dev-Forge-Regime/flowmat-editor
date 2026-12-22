import type { Vec2 } from '../geometry/Vec2'
import type { ObjectSnap } from '../snapping/ObjectSnap'

/** The line tool between two events: where the next segment starts and where the pointer has brought it. */
export interface LineToolState {
  from: Vec2 | null
  cursor: Vec2 | null
  snap: ObjectSnap | null
}

export const IDLE_LINE_TOOL: LineToolState = Object.freeze({ from: null, cursor: null, snap: null })

export interface LineSegment {
  start: Vec2
  end: Vec2
}

/**
 * Sets a point. The first starts the line; each later one ends a segment and starts the next, until the tool is reset.
 * A point on top of the previous one is ignored.
 */
export function placeLinePoint(state: LineToolState, point: Vec2): { state: LineToolState; segment: LineSegment | null } {
  const { from } = state
  if (from && from.x === point.x && from.y === point.y) return { state, segment: null }
  return {
    state: { from: point, cursor: point, snap: null },
    segment: from ? { start: from, end: point } : null,
  }
}
