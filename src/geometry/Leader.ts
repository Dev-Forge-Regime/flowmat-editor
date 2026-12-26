import type { LeaderElement } from '../model/EditorElement'
import { estimateTextWidth } from '../elements/TextLayout'
import { boxFromPoints, type Box2 } from './Box2'
import { heads } from './Dimension'
import type { Vec2 } from './Vec2'

/** From one baseline to the next, the height of a capital and the gap beside the landing, as shares of the font size. */
const LINE_HEIGHT = 1.2
const CAP_HEIGHT = 0.72
const GAP = 0.25

/** Everything a leader draws, in the element's local coordinates. */
export interface LeaderGeometry {
  /** The line: its points and, before a note, a short level landing. */
  path: readonly Vec2[]
  /** Three corners, the first at the tip. Null without an arrow or a first segment to point along. */
  arrow: readonly Vec2[] | null
  /** The lines of the note; empty without one. The first baseline starts, or ends, at `textAt`. */
  lines: readonly string[]
  textAt: Vec2
  /** 0, or 180 where the element's turn would leave the note upside down. All lines turn about `textAt`. */
  textAngle: 0 | 180
  anchor: 'start' | 'middle' | 'end'
  lineHeight: number
  /** Four corners round the note, or its balloon; null without one. */
  textCorners: readonly Vec2[] | null
  /** The further lines, each from its tip to where the first one ends, with its arrowhead. */
  branches: readonly { path: readonly Vec2[]; arrow: readonly Vec2[] | null }[]
  /** The circle round a balloon's note; null without one. */
  balloon: { center: Vec2; radius: number } | null
}

type LeaderShape = Pick<LeaderElement, 'points' | 'text' | 'arrow' | 'style' | 'branches' | 'frame'> & { rotation?: number }

/** The note's lines, or none when there is nothing to read. */
function noteLines(text: string | undefined): string[] {
  return text === undefined || text.trim() === '' ? [] : text.split('\n')
}

export function getLeaderGeometry(element: LeaderShape): LeaderGeometry {
  const { points, style } = element
  const size = style.fontSize
  const lines = noteLines(element.text)
  const last = points[points.length - 1] ?? { x: 0, y: 0 }
  const before = points[points.length - 2] ?? last
  // The note goes on the way the last segment was heading.
  const side = last.x < before.x ? -1 : 1
  const end = { x: last.x + side * size, y: last.y }

  const turned = ((((element.rotation ?? 0) % 360) + 360) % 360)
  const textAngle = turned > 90 && turned <= 270 ? 180 : 0
  // In the note's own frame, which a half turn mirrors both ways.
  const flip = textAngle === 180 ? -1 : 1
  const way = side * flip
  const place = (x: number, y: number) => ({ x: end.x + x * flip, y: end.y + y * flip })
  const lineHeight = size * LINE_HEIGHT
  const widest = Math.max(0, ...lines.map((line) => estimateTextWidth(line, size)))
  // The middle of the first line's capitals is level with the landing.
  const baseline = (size * CAP_HEIGHT) / 2
  const textAt = place(way * size * GAP, baseline)

  const near = way * size * GAP
  const far = way * (size * GAP + widest)
  const top = baseline - size
  const bottom = baseline + (lines.length - 1) * lineHeight + size * 0.3

  const branches = branchPaths(element).map((path) => ({ path, arrow: element.arrow === 'none' ? null : leaderArrow(path, style) }))
  const arrow = element.arrow === 'none' ? null : leaderArrow(points, style)

  if (element.frame === 'circle' && lines.length > 0) {
    // Round the note, and touching the line where it ends: it lies the way the last segment was heading.
    const height = size * CAP_HEIGHT + (lines.length - 1) * lineHeight
    const radius = Math.max(Math.hypot(widest, height) / 2 + size * GAP, size)
    const length = Math.hypot(last.x - before.x, last.y - before.y)
    const along = length > 0 ? { x: (last.x - before.x) / length, y: (last.y - before.y) / length } : { x: 1, y: 0 }
    const center = { x: last.x + along.x * radius, y: last.y + along.y * radius }
    return {
      path: points,
      arrow,
      lines,
      textAt: { x: center.x, y: center.y + flip * (size * CAP_HEIGHT - (lines.length - 1) * lineHeight / 2 - size * CAP_HEIGHT / 2) },
      textAngle,
      anchor: 'middle',
      lineHeight,
      textCorners: [
        { x: center.x - radius, y: center.y - radius },
        { x: center.x + radius, y: center.y - radius },
        { x: center.x + radius, y: center.y + radius },
        { x: center.x - radius, y: center.y + radius },
      ],
      branches,
      balloon: { center, radius },
    }
  }

  return {
    path: lines.length > 0 ? [...points, end] : points,
    arrow,
    branches,
    balloon: null,
    lines,
    textAt,
    textAngle,
    anchor: way > 0 ? 'start' : 'end',
    lineHeight,
    textCorners: lines.length > 0 ? [place(near, top), place(far, top), place(far, bottom), place(near, bottom)] : null,
  }
}

function leaderArrow(points: readonly Vec2[], style: LeaderShape['style']): Vec2[] | null {
  const [tip, next] = points
  const length = next ? Math.hypot(next.x - tip.x, next.y - tip.y) : 0
  return length > 0 ? (heads(tip, { x: (next.x - tip.x) / length, y: (next.y - tip.y) / length }, style)[0] ?? null) : null
}

type Branched = Pick<LeaderElement, 'points' | 'branches'>

/** Every point a leader is given by, those of its further lines too. */
export const leaderPoints = (element: Branched): readonly Vec2[] => [...element.points, ...(element.branches ?? []).flat()]

/**
 * A leader's points with each put where `move` says, the further lines' along with the first's, so that they stay where
 * they are to each other.
 */
export const mapLeader = <T extends Branched>(element: T, move: (point: Vec2) => Vec2): T => ({
  ...element,
  points: element.points.map(move),
  ...(element.branches ? { branches: element.branches.map((branch) => branch.map(move)) } : null),
})

/** The further lines, each from its tip to where it joins the first. */
export const branchPaths = (element: Branched): Vec2[][] =>
  (element.branches ?? []).map((branch) => [...branch, element.points[element.points.length - 1]])

/** The box round all a leader draws, in its local coordinates. */
export function getLeaderExtent(element: LeaderShape): Box2 {
  const { path, arrow, textCorners, branches } = getLeaderGeometry(element)
  const further = branches.flatMap((branch) => [...branch.path, ...(branch.arrow ?? [])])
  return boxFromPoints([...path, ...(arrow ?? []), ...(textCorners ?? []), ...further])
}
