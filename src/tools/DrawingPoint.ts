import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { findObjectSnaps, type ObjectSnap, type ObjectSnapKind } from '../snapping/ObjectSnap'
import { findObjectTracking, type Tracked, type TrackingOptions } from '../snapping/ObjectTracking'
import { snapPoint } from '../snapping/SnapManager'
import { applyOrtho, findPolarTracking, type PolarTracking, type PolarTrackingOptions } from '../snapping/Tracking'

/** What the drafter has set about snapping; the same for every tool. */
export type SnapSettings = Pick<DrawingPointOptions, 'snapKinds' | 'off' | 'skip' | 'track' | 'seen'>

export interface DrawingPointOptions {
  /** The previous point of what is being drawn. */
  from?: Vec2
  /** Reach of object snap in canvas units. 0 turns it off. */
  snapRadius: number
  snapKinds?: readonly ObjectSnapKind[]
  /** Ortho takes the place of polar tracking. */
  ortho?: boolean
  polar?: PolarTrackingOptions
  gridSize?: number
  /** Turns object snap off, and with it object snap tracking. */
  off?: boolean
  /** Candidates passed over, as `findObjectSnap` takes it. */
  skip?: number
  track?: TrackingOptions
  /** Told what was found, with how many snap points were in reach: for markers and stepping through them. */
  seen?: (found: DrawingPoint, candidates: number) => void
}

export interface DrawingPoint {
  point: Vec2
  snap: ObjectSnap | null
  tracking: PolarTracking | null
  /** Set where object snap tracking placed the point. */
  followed: Tracked | null
}

/** Where a point being drawn lands: on an object snap first, else followed from a point, else tracked, else on the grid. */
export function resolveDrawingPoint(
  elements: readonly EditorElement[],
  pointer: Vec2,
  options: DrawingPointOptions,
): DrawingPoint {
  const { from, snapKinds, ortho, polar, gridSize = 0, off, skip = 0, track, seen } = options
  const radius = off ? 0 : options.snapRadius
  const candidates = radius > 0 ? findObjectSnaps(elements, pointer, { radius, kinds: snapKinds, from }) : []
  const found = resolve()
  seen?.(found, candidates.length)
  return found

  function resolve(): DrawingPoint {
    const snap = candidates.length > 0 ? candidates[skip % candidates.length] : null
    if (snap) return { point: snap.point, snap, tracking: null, followed: null }

    const onGrid = snapPoint(pointer, { enabled: gridSize > 0, gridSize })
    const straight = from && ortho ? applyOrtho(from, onGrid) : null
    const held = from && straight ? { from, to: straight } : undefined
    const followed = track && radius > 0 ? findObjectTracking(pointer, radius, track, held) : null
    if (followed) return { point: followed.point, snap: null, tracking: null, followed }
    if (straight) return { point: straight, snap: null, tracking: null, followed: null }
    const tracking = from && polar ? findPolarTracking(from, pointer, polar) : null
    return { point: tracking ? tracking.point : onGrid, snap: null, tracking, followed: null }
  }
}
