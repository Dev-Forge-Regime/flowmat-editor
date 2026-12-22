import type { ObjectSnap, ObjectSnapKind } from '../snapping/ObjectSnap'

const GLYPHS: Record<ObjectSnapKind, string> = {
  endpoint: 'M -1 -1 H 1 V 1 H -1 Z',
  midpoint: 'M 0 -1 L 1 1 L -1 1 Z',
  center: 'M -1 0 A 1 1 0 1 0 1 0 A 1 1 0 1 0 -1 0',
  intersection: 'M -1 -1 L 1 1 M -1 1 L 1 -1',
  quadrant: 'M 0 -1 L 1 0 L 0 1 L -1 0 Z',
  perpendicular: 'M -1 -1 V 1 H 1 M -1 0 H 0 V 1',
}

/** Marks an object snap. `size` is half the marker's width in canvas units (screen pixels divided by the zoom). */
export function SnapMarker({ snap, size, color = '#f59e0b' }: { snap: ObjectSnap; size: number; color?: string }) {
  return (
    <path
      className="flowmat-editor-snap-marker"
      data-snap-kind={snap.kind}
      d={GLYPHS[snap.kind]}
      transform={`translate(${snap.point.x} ${snap.point.y}) scale(${size})`}
      fill="none"
      stroke={color}
      strokeWidth={2}
      vectorEffect="non-scaling-stroke"
      pointerEvents="none"
    />
  )
}
