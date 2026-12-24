import { useEffect, useRef, useState } from 'react'
import type { Vec2 } from '../geometry/Vec2'
import { OBJECT_SNAP_KINDS, type ObjectSnapKind } from '../snapping/ObjectSnap'
import type { DrawingPoint, SnapSettings } from '../tools/DrawingPoint'
import { usePanel } from './FindPanel'

/** How long the cursor rests on a snap point before it is followed from, in milliseconds. */
const ACQUIRE_AFTER = 350
/** As many points as are followed from at once. */
const MOST_POINTS = 7

export type SnapOverride = ObjectSnapKind | 'none'

/** The words that ask for one kind of snap, for the next point only. */
const OVERRIDES: Record<string, SnapOverride> = {
  end: 'endpoint', endpoint: 'endpoint',
  int: 'intersection', intersection: 'intersection',
  mid: 'midpoint', midpoint: 'midpoint',
  cen: 'center', center: 'center',
  qua: 'quadrant', quadrant: 'quadrant',
  per: 'perpendicular', perpendicular: 'perpendicular',
  non: 'none',
}

export const findSnapOverride = (word: string): SnapOverride | null => OVERRIDES[word.trim().toLowerCase()] ?? null

/** How object snap and tracking are set. A setting of the view: nothing of it is saved in the document. */
export function useSnapping() {
  const [on, setOn] = useState(true)
  const [kinds, setKinds] = useState<readonly ObjectSnapKind[]>(OBJECT_SNAP_KINDS)
  const [tracking, setTracking] = useState(false)
  const [step, setStep] = useState(90)
  const [points, setPoints] = useState<readonly Vec2[]>([])
  const [followed, setFollowed] = useState<DrawingPoint['followed']>(null)

  // Read as events come, which is between renders.
  const live = useRef({
    on, kinds, tracking, step, points,
    override: null as SnapOverride | null,
    skip: 0,
    candidates: 0,
    /** The last point resolved, until it is asked about. */
    found: null as DrawingPoint | null,
  })
  Object.assign(live.current, { on, kinds, tracking, step, points })

  const resting = useRef<{ at: string; timer: number } | null>(null)
  const stopResting = () => {
    window.clearTimeout(resting.current?.timer)
    resting.current = null
  }
  useEffect(() => stopResting, [])

  function seen(found: DrawingPoint, candidates: number) {
    live.current.found = found
    live.current.candidates = candidates
    setFollowed(found.followed)
    const point = found.snap?.point
    if (!point || !live.current.tracking) return stopResting()
    const at = `${point.x} ${point.y}`
    if (resting.current?.at === at) return
    stopResting()
    resting.current = {
      at,
      // Resting on a point that is already followed from lets it go.
      timer: window.setTimeout(() => {
        setPoints((held) => {
          const rest = held.filter((entry) => entry.x !== point.x || entry.y !== point.y)
          return rest.length < held.length ? rest : [...held, point].slice(-MOST_POINTS)
        })
      }, ACQUIRE_AFTER),
    }
  }

  const settings: SnapSettings = {
    get snapKinds() {
      const { override, kinds } = live.current
      return override && override !== 'none' ? [override] : kinds
    },
    get off() {
      const { override, on } = live.current
      return override ? override === 'none' : !on
    },
    get skip() {
      return live.current.skip
    },
    get track() {
      const { tracking, points, step } = live.current
      return tracking && points.length > 0 ? { points, step } : undefined
    },
    seen,
  }

  return {
    settings,
    live,
    on,
    setOn,
    kinds,
    setKinds,
    tracking,
    setTracking(next: boolean) {
      setTracking(next)
      if (!next) {
        stopResting()
        setPoints([])
        setFollowed(null)
      }
    },
    step,
    setStep,
    points,
    followed,
    /** A point has been placed, or what waited for one is over: what was for that point goes. */
    done() {
      stopResting()
      Object.assign(live.current, { override: null, skip: 0, candidates: 0, found: null, points: [] })
      setPoints((held) => (held.length > 0 ? [] : held))
      setFollowed(null)
    },
  }
}

export type Snapping = ReturnType<typeof useSnapping>

/** The points followed from, and the lines the cursor is on. */
export function TrackingGuides({ snapping, size }: { snapping: Snapping; size: number }) {
  return (
    <g className="flowmat-drafting-tracking" stroke="#f59e0b" fill="none" pointerEvents="none">
      {snapping.points.map((point) => (
        <path key={`${point.x} ${point.y}`} d={`M ${point.x - size} ${point.y} h ${2 * size} M ${point.x} ${point.y - size} v ${2 * size}`} vectorEffect="non-scaling-stroke" />
      ))}
      {snapping.followed?.paths.map((path, index) => (
        <line key={index} x1={path.from.x} y1={path.from.y} x2={path.to.x} y2={path.to.y} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  )
}

export type SnapLabel = 'osnap' | 'osnap-on' | 'osnap-track' | 'osnap-angle' | 'osnap-next' | 'osnap-none' | `snap-${SnapOverride}`

/** OSNAP: which points are snapped to, and whether they are followed from. */
export function SnapPanel({ snapping, labels, onClose }: { snapping: Snapping; labels: Record<SnapLabel, string>; onClose: () => void }) {
  const panel = usePanel(true, onClose)
  const { on, setOn, kinds, setKinds, tracking, setTracking, step, setStep } = snapping
  return (
    <fieldset className="flowmat-drafting-find" {...panel}>
      <legend>{labels.osnap}</legend>
      <label>
        <input type="checkbox" checked={on} onChange={(event) => setOn(event.target.checked)} /> {labels['osnap-on']}
      </label>
      {OBJECT_SNAP_KINDS.map((kind) => (
        <label key={kind}>
          <input
            type="checkbox"
            checked={kinds.includes(kind)}
            onChange={(event) =>
              setKinds(OBJECT_SNAP_KINDS.filter((each) => (each === kind ? event.target.checked : kinds.includes(each))))
            }
          />{' '}
          {labels[`snap-${kind}`]}
        </label>
      ))}
      <label>
        <input type="checkbox" checked={tracking} onChange={(event) => setTracking(event.target.checked)} /> {labels['osnap-track']}
      </label>
      <label>
        {labels['osnap-angle']}{' '}
        <select value={step} onChange={(event) => setStep(Number(event.target.value))}>
          {[90, 45, 30, 15].map((degrees) => (
            <option key={degrees} value={degrees}>{degrees}°</option>
          ))}
        </select>
      </label>
    </fieldset>
  )
}
