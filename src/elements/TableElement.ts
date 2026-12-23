import type { Vec2 } from '../geometry/Vec2'
import type { ByLayer, TableCell, TableElement, TableStyle } from '../model/EditorElement'
import { DEFAULT_DIMENSION_STYLE } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import { createBaseElement } from './elementDefaults'

/** The most a table may hold. A server that stores tables checks the same. */
export const TABLE_LIMITS = Object.freeze({ columns: 100, rows: 500, cells: 5000, text: 2000 })

/** Why these are not a table, or null when they are. */
export function tableProblem(columns: readonly number[], rows: readonly number[], cells: readonly TableCell[]): string | null {
  const sizes = (list: readonly number[], most: number) =>
    list.length >= 1 && list.length <= most && list.every((size) => Number.isFinite(size) && size > 0)
  if (!sizes(columns, TABLE_LIMITS.columns)) return `A table needs 1 to ${TABLE_LIMITS.columns} columns of a width above 0.`
  if (!sizes(rows, TABLE_LIMITS.rows)) return `A table needs 1 to ${TABLE_LIMITS.rows} rows of a height above 0.`
  if (columns.length * rows.length > TABLE_LIMITS.cells) return `A table holds at most ${TABLE_LIMITS.cells} cells.`

  // Which places are spoken for, by a cell or by one that spans them.
  const taken = new Set<number>()
  for (const cell of cells) {
    const { row, col, rowSpan = 1, colSpan = 1, text, align } = cell
    if (![row, col, rowSpan, colSpan].every(Number.isInteger) || row < 0 || col < 0 || rowSpan < 1 || colSpan < 1) {
      return 'A cell needs a row, a column and spans that are whole numbers.'
    }
    if (row + rowSpan > rows.length || col + colSpan > columns.length) return 'A cell reaches past the table.'
    if (typeof text !== 'string' || text.length > TABLE_LIMITS.text) return `A cell's text is at most ${TABLE_LIMITS.text} characters.`
    if (align !== undefined && align !== 'left' && align !== 'center' && align !== 'right') return `Unsupported cell align: ${String(align)}`
    for (let r = row; r < row + rowSpan; r += 1) {
      for (let c = col; c < col + colSpan; c += 1) {
        const place = r * columns.length + c
        if (taken.has(place)) return 'Cells of a table may not overlap.'
        taken.add(place)
      }
    }
  }
  return null
}

export interface CreateTableElementInput {
  id: ElementId
  /** Its top left corner, in canvas coordinates. */
  at: Vec2
  columns: readonly number[]
  rows: readonly number[]
  /** Empty cells may be left out. */
  cells?: readonly TableCell[]
  rotation?: number
  opacity?: number
  parentId?: ElementId | null
  locked?: boolean
  hidden?: boolean
  order?: number
  layerId?: string | null
  byLayer?: ByLayer
  style?: Partial<TableStyle>
}

export const sum = (sizes: readonly number[]): number => sizes.reduce((total, size) => total + size, 0)

export function createTableElement(input: CreateTableElementInput): TableElement {
  const columns = [...input.columns]
  const rows = [...input.rows]
  const cells = (input.cells ?? []).map((cell) => ({ ...cell }))
  const problem = tableProblem(columns, rows, cells)
  if (problem) throw new Error(problem)
  return {
    ...createBaseElement({ ...input, x: input.at.x, y: input.at.y, width: sum(columns), height: sum(rows) }),
    type: 'table',
    columns,
    rows,
    cells,
    style: { ...DEFAULT_DIMENSION_STYLE, ...input.style },
  }
}
