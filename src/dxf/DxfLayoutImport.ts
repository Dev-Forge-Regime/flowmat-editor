import { scaleElementsAbout } from '../edit/Transforms'
import { translateElement } from '../geometry/Transform'
import { formatDimensionValue, getDimensionGeometry } from '../geometry/Dimension'
import type { EditorElement } from '../model/EditorElement'
import { LAYOUT_LIMITS, LAYOUT_PAPERS, type Layout, type Viewport } from '../model/Layout'

/** A record of a DXF file as the importer holds it. */
export interface DxfRecord {
  type: string
  groups: readonly { code: number; value: string }[]
}

export interface DxfSheet<Entity extends DxfRecord> {
  name: string
  /** Paper millimetres as the sheet lies. */
  width: number
  height: number
  /** Millimetres for one unit of the paper space. */
  unit: number
  /** The paper is measured in inches. */
  inch: boolean
  /** The plot is not at 1:1. */
  scaled: boolean
  /** Where the paper space's 0,0 stands, from the lower left corner of the sheet, in millimetres. */
  margin: { x: number; y: number }
  /** The plot is moved off the paper's printable corner; the offset is in `margin` with the margins. */
  moved: boolean
  entities: Entity[]
  viewports: Entity[]
}

const first = (record: DxfRecord, code: number) => record.groups.find((group) => group.code === code)?.value
const number = (record: DxfRecord, code: number, fallback: number) => {
  const value = Number(first(record, code))
  return first(record, code) !== undefined && Number.isFinite(value) ? value : fallback
}

/**
 * The viewport of a paper space that shows the paper itself: the one numbered 1, else the first. AutoCAD writes a layout
 * it has not opened since with every viewport's number (69) and status (68) at 0.
 */
function paperItself<Entity extends DxfRecord>(entities: readonly Entity[]): Entity | undefined {
  const viewports = entities.filter((entity) => entity.type === 'VIEWPORT')
  return viewports.find((viewport) => number(viewport, 69, 0) === 1) ?? viewports[0]
}

/**
 * Where the paper space's 0,0 stands from the lower left of the sheet as it lies, in millimetres. The layout's limits
 * (10, 20 to 11, 21) say it where they are the size of the sheet; else it is inside the margins, turned with the plot,
 * moved by the plot origin (46, 47).
 */
function cornerOf(
  plot: DxfRecord,
  own: DxfRecord,
  rotation: number,
  sheet: { width: number; height: number; unit: number },
): { x: number; y: number } {
  const [left, bottom] = [number(own, 10, 0) * sheet.unit, number(own, 20, 0) * sheet.unit]
  const fits = (from: number, to: number, size: number) => Math.abs(to - from - size) < 1
  if (fits(left, number(own, 11, 0) * sheet.unit, sheet.width) && fits(bottom, number(own, 21, 0) * sheet.unit, sheet.height)) {
    return { x: -left + 0, y: -bottom + 0 }
  }
  // The margins are the paper's: left 40, bottom 41, right 42, top 43. 73 turns the plot a quarter at a time.
  const [x, y] = ([[40, 41], [43, 40], [42, 43], [41, 42]] as const)[rotation] ?? [40, 41]
  return { x: number(plot, x, 0) + number(plot, 46, 0), y: number(plot, y, 0) + number(plot, 47, 0) }
}

/**
 * The paper layouts of a file, in the order of their tabs, with what stands on each: those with something on them, or a
 * name of their own. `entitiesOf` gives what is on the paper space block of that name.
 */
export function readSheets<Entity extends DxfRecord>(
  objects: readonly Entity[],
  blockNames: ReadonlyMap<string, string>,
  entitiesOf: (block: string) => Entity[],
): DxfSheet<Entity>[] {
  return objects
    .filter((record) => record.type === 'LAYOUT')
    .flatMap((record) => {
      const at = record.groups.findIndex((group) => group.code === 100 && group.value.trim() === 'AcDbLayout')
      if (at < 0) return []
      // Codes are used again after the plot settings for the layout's own values.
      const plot: DxfRecord = { type: record.type, groups: record.groups.slice(0, at) }
      const own: DxfRecord = { type: record.type, groups: record.groups.slice(at) }
      const owners = own.groups.filter((group) => group.code === 330)
      const block = blockNames.get((owners[owners.length - 1]?.value ?? '').trim().toUpperCase())
      const name = (first(own, 1) ?? '').trim()
      if (!block || /^\*model_space$/i.test(block) || !name) return []
      const all = entitiesOf(block.toUpperCase())
      const paper = paperItself(all)
      const viewports = all.filter((entity) => entity.type === 'VIEWPORT' && entity !== paper)
      const entities = all.filter((entity) => entity.type !== 'VIEWPORT')
      // An untouched tab is in every file.
      if (entities.length === 0 && viewports.length === 0 && /^(layout|배치)\s*\d+$/i.test(name)) return []
      const rotation = number(plot, 73, 0)
      const turned = rotation === 1 || rotation === 3
      const [across, up] = [number(plot, 44, 0), number(plot, 45, 0)]
      const [width, height] = across > 0 && up > 0 ? (turned ? [up, across] : [across, up]) : [420, 297]
      // One unit of the paper space in millimetres: the unit of the paper, times the plot scale 142 : 143.
      const millimetres = number(plot, 72, 1) === 0 ? 25.4 : 1
      const [paperUnits, drawingUnits] = [number(plot, 142, 1), number(plot, 143, 1)]
      const scaled = paperUnits > 0 && drawingUnits > 0 ? paperUnits / drawingUnits : 1
      const unit = millimetres * scaled
      return [{
        order: number(own, 71, 0),
        sheet: {
          name, width, height, entities, viewports, unit,
          inch: millimetres !== 1,
          scaled: Math.abs(scaled - 1) > 1e-9,
          margin: cornerOf(plot, own, rotation, { width, height, unit }),
          moved: number(plot, 46, 0) !== 0 || number(plot, 47, 0) !== 0,
        },
      }]
    })
    .sort((a, b) => a.order - b.order)
    .map(({ sheet }) => sheet)
}

/** The paper of this size, by name where it is one of the usual ones. */
function paperOf(width: number, height: number): Pick<Layout, 'paper' | 'landscape'> {
  const landscape = width >= height
  const [short, long] = landscape ? [height, width] : [width, height]
  const named = (Object.keys(LAYOUT_PAPERS) as (keyof typeof LAYOUT_PAPERS)[]).find(
    (key) => Math.abs(LAYOUT_PAPERS[key][0] - short) < 0.5 && Math.abs(LAYOUT_PAPERS[key][1] - long) < 0.5,
  )
  return { paper: named ?? { width, height }, landscape }
}

/** What was read in the paper space's units, y down from its 0,0, put in millimetres from the sheet's top left. */
function onSheet(elements: EditorElement[], sheet: DxfSheet<DxfRecord>): EditorElement[] {
  let placed = elements
  if (sheet.unit !== 1) {
    placed = scaleElementsAbout(elements, { x: 0, y: 0 }, sheet.unit).map((element, index) => {
      if (element.type !== 'dimension' && element.type !== 'leader') return element
      const was = elements[index]
      const style = { ...element.style, fontSize: element.style.fontSize * sheet.unit }
      for (const key of ['arrowSize', 'extensionOffset', 'extensionBeyond', 'textGap', 'baselineSpacing'] as const) {
        if (style[key] !== undefined) style[key] = style[key]! * sheet.unit
      }
      // A dimension keeps the number it showed, which was in the paper's units.
      const text =
        element.type === 'dimension' && element.text === undefined && element.kind !== 'angular' && was.type === 'dimension'
          ? { text: formatDimensionValue(getDimensionGeometry(was).value, was.precision) }
          : null
      return { ...element, ...text, style }
    })
  }
  const by = { x: sheet.margin.x, y: sheet.height - sheet.margin.y }
  return placed.map((element) => translateElement(element, by))
}

export interface SheetContext<Entity extends DxfRecord> {
  convert: (entities: readonly Entity[]) => EditorElement[]
  /** Millimetres for one unit of the model. */
  modelUnit: number
  /** Something read that is not as it was. */
  approximate: (what: string) => void
  /** The drawing's layer for a layer record's handle. */
  layerOf: (handle: string) => string | undefined
  skip: (what: string) => void
}

/** The layout a sheet becomes, or null for one left empty. A viewport that cannot be shown as it is, is left out and named. */
export function layoutOf<Entity extends DxfRecord>(sheet: DxfSheet<Entity>, id: string, context: SheetContext<Entity>): Layout | null {
  const viewports = sheet.viewports.flatMap((record): Viewport[] => {
    const flags = number(record, 90, 0)
    // The status (68) is only asked where there are no flags: it is 0 too in a layout that has not been opened.
    const off = first(record, 90) === undefined ? number(record, 68, 1) === 0 : (flags & 0x20000) !== 0
    const why =
      off ? 'off'
        : Math.abs(number(record, 51, 0)) > 1e-9 ? 'rotated'
          : (flags & 0x10000) !== 0 || Number.parseInt(first(record, 340) ?? '0', 16) > 0 ? 'clipped'
            : Math.hypot(number(record, 16, 0), number(record, 26, 0)) > 1e-9 || number(record, 36, 1) < 0 ? '3D view'
              : null
    const width = number(record, 40, 0) * sheet.unit
    const height = number(record, 41, 0) * sheet.unit
    const shown = number(record, 45, 0)
    if (why || !(width > 0 && height > 0 && shown > 0)) {
      context.skip(`VIEWPORT (${why ?? 'broken'})`)
      return []
    }
    // Older files list the frozen layers under 341.
    const hidden = record.groups.filter((group) => group.code === 331 || group.code === 341).flatMap((group) => context.layerOf(group.value) ?? [])
    return [{
      id: '',
      x: number(record, 10, 0) * sheet.unit + sheet.margin.x - width / 2,
      y: sheet.height - (number(record, 20, 0) * sheet.unit + sheet.margin.y) - height / 2,
      width,
      height,
      // In a plan view the centre is told from the point looked at.
      center: { x: number(record, 17, 0) + number(record, 12, 0), y: -(number(record, 27, 0) + number(record, 22, 0)) + 0 },
      // How much of the model the window is high, against how high it is on paper.
      scale: Number(((shown * context.modelUnit) / height).toPrecision(10)),
      ...(hidden.length > 0 ? { hiddenLayerIds: hidden } : null),
      ...((flags & 0x4000) !== 0 ? { locked: true } : null),
    }]
  })
  for (let extra = LAYOUT_LIMITS.viewports; extra < viewports.length; extra += 1) context.skip('VIEWPORT (too many)')
  const elements = onSheet(context.convert(sheet.entities), sheet)
  // A sheet with nothing that could be read is no layout, and does not make the drawing a newer version.
  if (viewports.length === 0 && elements.length === 0) return null
  // Kept as millimetres, and said so.
  if (sheet.inch) context.approximate('LAYOUT (inch paper)')
  if (sheet.scaled) context.approximate('LAYOUT (plot scale)')
  if (sheet.moved) context.approximate('LAYOUT (plot origin)')
  return {
    id,
    name: sheet.name,
    ...paperOf(sheet.width, sheet.height),
    viewports: viewports.slice(0, LAYOUT_LIMITS.viewports).map((viewport, index) => ({ ...viewport, id: `viewport-${index + 1}` })),
    elements,
  }
}
