import type { Vec2 } from '../geometry/Vec2'
import type { EditorElement } from '../model/EditorElement'
import { findObjectSnap, type ObjectSnap, type ObjectSnapKind } from '../snapping/ObjectSnap'
import { snapPoint } from '../snapping/SnapManager'
import { applyOrtho, findPolarTracking, type PolarTracking, type PolarTrackingOptions } from '../snapping/Tracking'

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
}

export interface DrawingPoint {
  point: Vec2
  snap: ObjectSnap | null
  tracking: PolarTracking | null
}

/** Where a point being drawn lands: on an object snap first, else tracked, else on the grid. */
export function resolveDrawingPoint(
  elements: readonly EditorElement[],
  pointer: Vec2,
  options: DrawingPointOptions,
): DrawingPoint {
  const { from, snapRadius, snapKinds, ortho, polar, gridSize = 0 } = options
  const snap =
    snapRadius > 0 ? findObjectSnap(elements, pointer, { radius: snapRadius, kinds: snapKinds, from }) : null
  if (snap) return { point: snap.point, snap, tracking: null }

  const onGrid = snapPoint(pointer, { enabled: gridSize > 0, gridSize })
  if (from && ortho) return { point: applyOrtho(from, onGrid), snap: null, tracking: null }
  const tracking = from && polar ? findPolarTracking(from, pointer, polar) : null
  return { point: tracking ? tracking.point : onGrid, snap: null, tracking }
}
