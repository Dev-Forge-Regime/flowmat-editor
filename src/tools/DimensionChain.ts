import { rotateElementsAbout } from '../edit/Transforms'
import { createDimensionElement } from '../elements/DimensionElement'
import { getDimensionLine } from '../geometry/Dimension'
import { toCanvasPoint } from '../geometry/Placement'
import type { Vec2 } from '../geometry/Vec2'
import type { DimensionAnchor, DimensionElement, EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

/**
 * `continue` (DIMCONTINUE) measures on from where the base dimension ends, its line in line with it; `baseline`
 * (DIMBASELINE) measures from where the base starts, each line further out.
 */
export type ChainMode = 'continue' | 'baseline'

/** Baselines stand apart by one and a half times the height of the lettering. */
const BASELINE_SPACING = 1.5 * 0.72

/** Whether dimensions can be continued from this one. */
export function canChain(element: EditorElement): element is DimensionElement {
  return element.type === 'dimension' && element.kind !== 'radius' && element.kind !== 'diameter' && element.kind !== 'ordinate'
}

/** The dimension to go on from: the one chosen, else the last one made that can be. */
export function findChainBase(elements: readonly EditorElement[], selected: readonly ElementId[] = []): DimensionElement | null {
  const usable = elements.filter(canChain).filter((element) => !element.hidden)
  const chosen = usable.filter((element) => selected.includes(element.id))
  return (chosen.length > 0 ? chosen : usable).reduce<DimensionElement | null>(
    (last, element) => (!last || element.order > last.order ? element : last),
    null,
  )
}

export interface ChainOptions {
  id: ElementId
  order?: number
  /**
   * Which of the base's measured points the new one starts at: by default its end for `continue` and its start for
   * `baseline`; the other one when the base was picked near it.
   */
  origin?: 'from' | 'to'
  /** What the new point can follow. */
  anchor?: DimensionAnchor | null
  /** For `baseline`: how many lines out from the base this one stands; 1 for the first. */
  step?: number
}

/**
 * The next dimension, measuring to `point`, in the base's kind, direction, layer and style; null where the point would
 * measure nothing.
 */
export function chainDimension(
  base: DimensionElement,
  point: Vec2,
  mode: ChainMode,
  { id, order, step = 1, origin = mode === 'continue' ? 'to' : 'from', anchor }: ChainOptions,
): DimensionElement | null {
  // Worked out level, then turned as the base is turned.
  const turn = (at: Vec2, degrees: number) => {
    const radians = (degrees * Math.PI) / 180
    return { x: at.x * Math.cos(radians) - at.y * Math.sin(radians), y: at.x * Math.sin(radians) + at.y * Math.cos(radians) }
  }
  const place = toCanvasPoint(base)
  const level = (local: Vec2) => turn(place(local), -base.rotation)
  const to = turn(point, -base.rotation)
  const from = level(base[origin])
  const vertex = base.vertex ? level(base.vertex) : undefined
  if (Math.hypot(to.x - from.x, to.y - from.y) === 0 || (vertex && Math.hypot(to.x - vertex.x, to.y - vertex.y) === 0)) return null

  const out = mode === 'baseline' ? step * (base.style.baselineSpacing ?? BASELINE_SPACING * base.style.fontSize) : 0
  const away = base.offset < 0 ? -1 : 1
  let offset = base.offset + away * out
  if (base.kind !== 'angular') {
    // Where the base's line ends.
    const end = turn(place(getDimensionLine(base)[1]), -base.rotation)
    if (base.kind === 'linear') {
      // In line with it, or for a baseline further out from it.
      const line = base.axis === 'vertical' ? end.x - from.x : from.y - end.y
      offset = line + (mode === 'baseline' ? away * out : 0)
    } else if (mode === 'continue' || origin === 'to') {
      // Through that point; the new line may run the other way, so which side is "further" is read from it.
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      const through = ((end.x - from.x) * (to.y - from.y) - (end.y - from.y) * (to.x - from.x)) / length
      offset = through + (mode === 'baseline' ? (through < 0 ? -out : out) : 0)
    }
  }
  const made = createDimensionElement({
    id,
    order,
    kind: base.kind,
    axis: base.axis,
    from,
    to,
    vertex,
    offset,
    layerId: base.layerId,
    byLayer: base.byLayer,
    precision: base.precision,
    style: base.style,
    // The point gone on from follows what the base's does.
    anchors: {
      ...(base.anchors?.[origin] ? { from: base.anchors[origin] } : null),
      ...(anchor ? { to: anchor } : null),
      ...(base.anchors?.vertex ? { vertex: base.anchors.vertex } : null),
    },
  })
  const styled = base.styleId === undefined ? made : { ...made, styleId: base.styleId }
  return base.rotation === 0 ? styled : (rotateElementsAbout([styled], { x: 0, y: 0 }, base.rotation)[0] as DimensionElement)
}
