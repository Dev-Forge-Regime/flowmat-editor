import type { PolylineVertex } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import type { ElementId } from './ElementId'

export type EditorElementType = 'rectangle' | 'ellipse' | 'polygon' | 'line' | 'freehand' | 'text' | 'group' | 'dimension' | 'polyline' | 'insert' | 'leader' | 'point' | 'xline' | 'ray' | 'table' | 'wipeout' | 'image'

export type StrokeStyle = 'solid' | 'dashed' | 'dotted' | 'dashdot'

export interface Hatch {
  pattern: 'lines' | 'cross'
  /** Degrees clockwise on screen. */
  angle: number
  /** Between lines, in drawing units. */
  spacing: number
  /** The stroke colour when left out. */
  color?: string
}

export interface ShapeStyle {
  fill: string
  stroke: string
  strokeWidth: number
  /** Printed width in millimetres; takes the place of `strokeWidth` when set. */
  lineWeight?: number
  strokeStyle: StrokeStyle
  opacity: number
  /** Drawn over the fill of closed shapes. */
  hatch?: Hatch
}

export interface LineStyle {
  stroke: string
  strokeWidth: number
  /** Printed width in millimetres; takes the place of `strokeWidth` when set. */
  lineWeight?: number
  strokeStyle: StrokeStyle
  opacity: number
  startArrow?: 'none' | 'arrow'
  endArrow?: 'none' | 'arrow'
}

export interface TextStyle {
  color: string
  fontFamily: string
  fontSize: number
  fontWeight: number
  opacity: number
}

/** Which of an element's looks come from its layer instead of its own style. */
export interface ByLayer {
  color?: boolean
  lineType?: boolean
  lineWeight?: boolean
}

export interface DimensionStyle {
  stroke: string
  strokeWidth: number
  /** Printed width in millimetres; takes the place of `strokeWidth` when set. */
  lineWeight?: number
  strokeStyle: StrokeStyle
  /** Text colour. */
  color: string
  fontFamily: string
  /** In drawing units. Arrowheads and gaps are sized from it where they are not said. */
  fontSize: number
  opacity: number
  /** These are written by a dimension style; lengths in drawing units. */
  arrowSize?: number
  /** At the ends of a dimension line and at a leader's point; an arrow when left out. */
  arrow?: 'arrow' | 'tick' | 'dot' | 'none'
  extensionOffset?: number
  extensionBeyond?: number
  textGap?: number
  baselineSpacing?: number
  /** Of a dimension that measures a length: what is written is the measured value times this, between prefix and suffix. */
  factor?: number
  /** Takes the place of a radius's `R`. */
  prefix?: string
  suffix?: string
  /** Of a dimension that measures a length: how far the part may be from what is written. */
  tolerance?: Tolerance
}

/** DIMTOL, DIMLIM. */
export interface Tolerance {
  /** 0 or more, added. */
  upper: number
  /** 0 or more, taken away. */
  lower: number
  /** The two limits are written instead of the value and what it may be off by. */
  limits?: boolean
  /** Most decimals; the dimension's own where left out. */
  precision?: number
}

export interface BaseElement {
  id: ElementId
  type: EditorElementType
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity: number
  parentId: ElementId | null
  locked: boolean
  hidden: boolean
  order: number
  /** The layer the element is on. An id that matches no layer counts as no layer. */
  layerId?: string | null
  byLayer?: ByLayer
}

export interface RectangleElement extends BaseElement {
  type: 'rectangle'
  cornerRadius: number
  style: ShapeStyle
}

export interface EllipseElement extends BaseElement {
  type: 'ellipse'
  style: ShapeStyle
}

export interface PolygonElement extends BaseElement {
  type: 'polygon'
  points: readonly Vec2[]
  closed: boolean
  style: ShapeStyle
}

export type AnchorSide = 'top' | 'right' | 'bottom' | 'left'

export interface ElementBinding {
  elementId: ElementId
  anchor: AnchorSide
}

export interface LineElement extends BaseElement {
  type: 'line'
  start: Vec2
  end: Vec2
  style: LineStyle
  startBinding?: ElementBinding | null
  endBinding?: ElementBinding | null
}

export interface FreehandElement extends BaseElement {
  type: 'freehand'
  points: readonly Vec2[]
  style: LineStyle
}

export interface TextElement extends BaseElement {
  type: 'text'
  /** `\n` starts a new line. */
  text: string
  style: TextStyle
  /** Lines are broken between words to keep to this width. */
  wrapWidth?: number
  /** Times the usual distance between lines. */
  lineSpacing?: number
  /** How lines stand in the box; left when unset. */
  align?: 'left' | 'center' | 'right'
}

export interface GroupElement extends BaseElement {
  type: 'group'
  childIds: readonly ElementId[]
}

/** A grip of an element that a measured point follows, named as `getGrips` names it. */
export interface DimensionAnchor {
  elementId: ElementId
  grip: string
}

export interface DimensionElement extends BaseElement {
  type: 'dimension'
  /**
   * `aligned` measures the distance between the points; `linear` only along one axis; `radius` from the centre `from` to
   * `to` on a circle; `angular` the angle (under 180°) at `vertex` between the directions of `from` and `to`; `diameter`
   * as `radius`, saying twice as much; `ordinate` how far `from` is from `vertex` along one axis, written at `to`.
   */
  kind: 'linear' | 'aligned' | 'radius' | 'angular' | 'diameter' | 'ordinate'
  /** For `angular`, and for `ordinate` the point that counts as 0. */
  vertex?: Vec2
  axis?: 'horizontal' | 'vertical'
  from: Vec2
  to: Vec2
  /**
   * Signed distance of the dimension line from `from`: up for horizontal, right for vertical. The radius of the arc for
   * `angular`; unused for `radius`.
   */
  offset: number
  /** Written instead of the measured value. */
  text?: string
  /** Most decimals of the measured value. */
  precision?: number
  /**
   * What the measured points follow when it is edited (`updateAnchoredDimensions`). For `radius`, `from` alone: the
   * centre of a circle.
   */
  anchors?: { from?: DimensionAnchor; to?: DimensionAnchor; vertex?: DimensionAnchor }
  /** The `DimensionStyleDefinition` it was drawn in, whose values are written in `style` too. */
  styleId?: string
  style: DimensionStyle
}

/**
 * A spline as it was drawn or read: through `fit` points, or by `control` points and `knots`, which come first where
 * both are there. In the element's local coordinates.
 */
export interface SplineDefinition {
  degree: number
  fit?: readonly Vec2[]
  control?: readonly Vec2[]
  /** `control.length + degree + 1` of them. */
  knots?: readonly number[]
  /** One per control point, for a rational spline. */
  weights?: readonly number[]
}

/** A run of straight and arc segments. */
export interface PolylineElement extends BaseElement {
  type: 'polyline'
  points: readonly PolylineVertex[]
  closed: boolean
  style: ShapeStyle
  /** Where the points are those of a spline, what it is; see `getSpline`. */
  spline?: SplineDefinition
}

/** A line from an arrow's tip to a note. Its lettering and line are styled as a dimension's. */
export interface LeaderElement extends BaseElement {
  type: 'leader'
  /** The first is the arrow's tip. */
  points: readonly Vec2[]
  /** `\n` starts a new line. */
  text?: string
  /** At the first point; an arrow when left out. */
  arrow?: 'arrow' | 'none'
  /** Further lines, each from its tip, that join the first line at its last point. */
  branches?: readonly (readonly Vec2[])[]
  /** The note stands in a circle, as a balloon with a number. */
  frame?: 'circle'
  styleId?: string
  style: DimensionStyle
}

/** A mark at a place; it has no size, and is drawn as a dot of the same size at any zoom. */
export interface PointElement extends BaseElement {
  type: 'point'
  style: LineStyle
}

/** A construction line: endless both ways (`xline`) or one way (`ray`). Arrows of its style are not drawn. */
export interface ConstructionLineElement extends BaseElement {
  type: 'xline' | 'ray'
  /** The base (a ray's start) and another point it goes through. */
  points: readonly Vec2[]
  style: LineStyle
}

/** WIPEOUT: hides what is behind it within a closed outline. */
export interface WipeoutElement extends BaseElement {
  type: 'wipeout'
  /** The corners, 3 or more, in the element's coordinates. */
  points: readonly Vec2[]
  /** Whether the outline is drawn. */
  frame?: boolean
  style: LineStyle
}

/** An underlay: a picture or a page that the host keeps, placed in the drawing. The file is not in the document. */
export interface ImageElement extends BaseElement {
  type: 'image'
  source: {
    /** What the host finds the file by; not an address. */
    id: string
    name: string
    /** Of a PDF, from 1. */
    page?: number
  }
  /** The size of the original. */
  pixels: { width: number; height: number }
  /** How its frame is drawn where the file cannot be shown. */
  style: LineStyle
}

/** A cell of a table that holds text or spans others. */
export interface TableCell {
  row: number
  col: number
  /** `\n` starts a new line. */
  text: string
  /** How many rows and columns it takes; 1 when left out. What it covers has no cell of its own. */
  rowSpan?: number
  colSpan?: number
  /** Left when unset. */
  align?: 'left' | 'center' | 'right'
}

/** A table's lines and lettering are styled as a dimension's; `fill` paints behind it. */
export interface TableStyle extends DimensionStyle {
  fill?: string
}

/** `x`, `y` is the top left corner and `width`, `height` the sums of the columns and rows. */
export interface TableElement extends BaseElement {
  type: 'table'
  columns: readonly number[]
  rows: readonly number[]
  cells: readonly TableCell[]
  style: TableStyle
}

/** A placed block. `x`, `y`, `width` and `height` are the box of the block at this scale. */
export interface InsertElement extends BaseElement {
  type: 'insert'
  blockId: string
  /** Greater than 0. */
  scale: number
  /**
   * The block is flipped left to right about the middle of its box, before `rotation`. Text inside moves but stays
   * readable. Left out when false.
   */
  mirrored?: boolean
  /** Values the host gives meaning to, such as an equipment number. */
  attributes?: Readonly<Record<string, string>>
}

export type EditorElement =
  | RectangleElement
  | EllipseElement
  | PolygonElement
  | LineElement
  | FreehandElement
  | TextElement
  | GroupElement
  | DimensionElement
  | PolylineElement
  | InsertElement
  | LeaderElement
  | PointElement
  | ConstructionLineElement
  | TableElement
  | WipeoutElement
  | ImageElement

export const DEFAULT_SHAPE_STYLE: ShapeStyle = Object.freeze({
  fill: '#ffffff',
  stroke: '#111827',
  strokeWidth: 1,
  strokeStyle: 'solid',
  opacity: 1,
})

export const DEFAULT_LINE_STYLE: LineStyle = Object.freeze({
  stroke: '#111827',
  strokeWidth: 1,
  strokeStyle: 'solid',
  opacity: 1,
  startArrow: 'none',
  endArrow: 'none',
})

export const DEFAULT_TEXT_STYLE: TextStyle = Object.freeze({
  color: '#111827',
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 14,
  fontWeight: 400,
  opacity: 1,
})

export const DEFAULT_DIMENSION_STYLE: DimensionStyle = Object.freeze({
  stroke: '#111827',
  strokeWidth: 1,
  strokeStyle: 'solid',
  color: '#111827',
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 14,
  opacity: 1,
})

/** CSS pixels in a millimetre. */
export const PIXELS_PER_MILLIMETRE = 96 / 25.4

/** The width a stroke is drawn at, in CSS pixels. */
export function strokeWidthOf(style: { strokeWidth: number; lineWeight?: number }): number {
  return style.lineWeight === undefined ? style.strokeWidth : style.lineWeight * PIXELS_PER_MILLIMETRE
}
