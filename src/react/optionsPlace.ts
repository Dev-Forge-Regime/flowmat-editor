import type { Box2 } from '../geometry/Box2'

/** How far round a selection its grips reach, in screen pixels. */
const GRIP_REACH = 8

/**
 * Where the row of fields goes for a selection: along the top of the drawing, or along its bottom when at the top it
 * would lie over what is chosen and at the bottom it would not. All in screen pixels from the drawing's top left.
 */
export function optionsPlace(chosen: Box2, row: { width: number; height: number }, drawing: { height: number }): 'top' | 'bottom' {
  const across = chosen.x - GRIP_REACH < row.width && chosen.x + chosen.width + GRIP_REACH > 0
  const over = (from: number) => across && chosen.y - GRIP_REACH < from + row.height && chosen.y + chosen.height + GRIP_REACH > from
  return over(0) && !over(drawing.height - row.height) ? 'bottom' : 'top'
}
