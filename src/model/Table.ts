import { createLineElement } from '../elements/LineElement'
import { sum, TABLE_LIMITS, tableProblem } from '../elements/TableElement'
import { createTextElement } from '../elements/TextElement'
import { placeByPoint } from '../elements/TextLayout'
import { getTableGeometry, tableCellBox, tableEdges, tableTextHeight } from '../geometry/Table'
import type { Vec2 } from '../geometry/Vec2'
import type { LineElement, TableCell, TableElement, TextElement } from './EditorElement'
import { toElementId } from './ElementId'

/** The table with every row high enough for the text in it. Rows are only made higher, never lower. */
export function fitTableRows(element: TableElement): TableElement {
  const rows = [...element.rows]
  // Cells of one row first, so that what spans rows asks for no more than it still needs.
  const cells = [...element.cells].sort((a, b) => (a.rowSpan ?? 1) - (b.rowSpan ?? 1))
  // Only the widths are used here, and those stay as they are.
  const edges = tableEdges(element)
  for (const cell of cells) {
    if (cell.text === '') continue
    const span = cell.rowSpan ?? 1
    const { width } = tableCellBox(element, cell, edges)
    const short = tableTextHeight(cell.text, element.style.fontSize, width) - sum(rows.slice(cell.row, cell.row + span))
    if (short > 1e-9) rows[cell.row + span - 1] += short
  }
  return rows.every((height, index) => height === element.rows[index]) ? element : { ...element, rows, height: sum(rows) }
}

/**
 * The lines and texts a table draws, as elements in the table's local coordinates (its top left corner at the origin,
 * not turned). The `fill` behind them is not among them.
 */
export function explodeTable(element: TableElement): (LineElement | TextElement)[] {
  const { style } = element
  const { lines, texts } = getTableGeometry(element)
  const shared = {
    opacity: element.opacity,
    ...(element.layerId === undefined ? null : { layerId: element.layerId }),
    ...(element.byLayer === undefined ? null : { byLayer: element.byLayer }),
  }
  const { stroke, strokeWidth, lineWeight, strokeStyle, opacity } = style
  const drawn = lines.map(([start, end], index) =>
    createLineElement({
      ...shared,
      id: toElementId(`${element.id}-line-${index}`),
      order: element.order,
      start,
      end,
      style: { stroke, strokeWidth, strokeStyle, opacity, ...(lineWeight === undefined ? null : { lineWeight }) },
    }),
  )
  const edges = tableEdges(element)
  const written = texts.map(({ text, at, anchor, cell }, index): TextElement => {
    const size = style.fontSize
    // A line that does not start at its left keeps to its cell's width, so that it can stand by its middle or end.
    const wrapWidth = anchor === 'start' ? undefined : Math.max(size, tableCellBox(element, cell, edges).width - 0.6 * size)
    const width = wrapWidth ?? Math.max(size, Array.from(text).length * size * 0.6)
    const box = { width, height: size * 1.3, rotation: 0 }
    const x = anchor === 'start' ? 0 : anchor === 'middle' ? width / 2 : width
    const made = createTextElement({
      ...shared,
      id: toElementId(`${element.id}-text-${index}`),
      order: element.order,
      ...placeByPoint(box, { x, y: size }, at),
      ...box,
      text,
      style: { color: style.color, fontFamily: style.fontFamily, fontSize: size, opacity },
    })
    return wrapWidth === undefined ? made : { ...made, wrapWidth, align: anchor === 'middle' ? 'center' : 'right' }
  })
  return [...drawn, ...written]
}

export interface CellPlace {
  row: number
  col: number
}

/** The cell that stands at a place: one there, or one that spans it. */
export function tableCellAt(element: Pick<TableElement, 'cells'>, { row, col }: CellPlace): TableCell | undefined {
  return element.cells.find(
    (cell) => row >= cell.row && row < cell.row + (cell.rowSpan ?? 1) && col >= cell.col && col < cell.col + (cell.colSpan ?? 1),
  )
}

/** The place a point of the table's local coordinates is in, a merged cell's first one; null outside. */
export function tablePlaceAt(element: Pick<TableElement, 'columns' | 'rows' | 'cells'>, local: Vec2): CellPlace | null {
  const { x, y } = tableEdges(element)
  const col = x.findIndex((edge, index) => index > 0 && local.x <= edge) - 1
  const row = y.findIndex((edge, index) => index > 0 && local.y <= edge) - 1
  if (local.x < 0 || local.y < 0 || col < 0 || row < 0) return null
  const cell = tableCellAt(element, { row, col })
  return cell ? { row: cell.row, col: cell.col } : { row, col }
}

/** Line breaks as the table holds them. */
const plain = (text: string) => text.replace(/\r\n?/g, '\n')

/** A cell with nothing to say is left out, unless it spans or is aligned. */
const worthKeeping = (cell: TableCell) => cell.text !== '' || (cell.rowSpan ?? 1) > 1 || (cell.colSpan ?? 1) > 1 || cell.align !== undefined

/**
 * The table with new text in the cell at a place, its rows made higher where the text needs it. The table itself when
 * nothing changes; null when the text is longer than a cell may hold.
 */
export function setCellText(element: TableElement, place: CellPlace, value: string): TableElement | null {
  const text = plain(value)
  if (text.length > TABLE_LIMITS.text) return null
  const found = tableCellAt(element, place)
  if ((found?.text ?? '') === text) return element
  // Only the place is taken from what was given, which may carry more.
  const next: TableCell = found ? { ...found, text } : { row: place.row, col: place.col, text }
  const cells = element.cells.filter((cell) => cell !== found)
  if (worthKeeping(next)) cells.push(next)
  return fitTableRows({ ...element, cells })
}

/**
 * Text as a spreadsheet copies it: cells parted by tabs, rows by line breaks, and a cell that holds either of them, or
 * starts with a quote, between quotes with its own quotes doubled.
 */
export function parseCellText(source: string): string[][] {
  const text = plain(source)
  const rows: string[][] = [[]]
  let at = 0
  while (at <= text.length) {
    let value = ''
    if (text[at] === '"') {
      let end = at + 1
      for (; end < text.length; end += 1) {
        if (text[end] !== '"') value += text[end]
        else if (text[end + 1] === '"') value += text[(end += 1)]
        else break
      }
      // A quote that never closes, or goes on after closing, is a letter like any other.
      if (end < text.length && (end + 1 === text.length || text[end + 1] === '\t' || text[end + 1] === '\n')) at = end + 1
      else value = ''
    }
    let end = at
    while (end < text.length && text[end] !== '\t' && text[end] !== '\n') end += 1
    rows[rows.length - 1].push(value + text.slice(at, end))
    if (text[end] === '\n' && end + 1 < text.length) rows.push([])
    else if (text[end] !== '\t') break
    at = end + 1
  }
  return rows
}

/** A table's cells as text a spreadsheet pastes into the same places; a merged cell's text stands at its first one. */
export function tableText(element: Pick<TableElement, 'columns' | 'rows' | 'cells'>): string {
  const grid = element.rows.map(() => element.columns.map(() => ''))
  for (const { row, col, text } of element.cells) {
    grid[row][col] = /[\t\n]|^"/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  return grid.map((row) => row.join('\t')).join('\n')
}

/**
 * The table with a block of cells put in from a place on, grown by rows and columns like its last where the block runs
 * past it. Null, and nothing is cut short, when that would pass a limit, or would put words under a merged cell.
 */
export function pasteCells(element: TableElement, place: CellPlace, block: readonly (readonly string[])[]): TableElement | null {
  const wide = Math.max(1, ...block.map((row) => row.length))
  const grown = (sizes: readonly number[], count: number) =>
    count <= sizes.length ? [...sizes] : [...sizes, ...Array<number>(count - sizes.length).fill(sizes[sizes.length - 1])]
  const rowCount = place.row + block.length
  const colCount = place.col + wide
  if (rowCount > TABLE_LIMITS.rows || colCount > TABLE_LIMITS.columns) return null
  const rows = grown(element.rows, rowCount)
  const columns = grown(element.columns, colCount)

  // Which cell speaks for each place.
  const owners = new Map<number, TableCell>()
  for (const cell of element.cells) {
    for (let r = cell.row; r < cell.row + (cell.rowSpan ?? 1); r += 1) {
      for (let c = cell.col; c < cell.col + (cell.colSpan ?? 1); c += 1) owners.set(r * columns.length + c, cell)
    }
  }
  const cells = new Set(element.cells)
  for (const [down, values] of block.entries()) {
    for (let across = 0; across < wide; across += 1) {
      const row = place.row + down
      const col = place.col + across
      const text = plain(values[across] ?? '')
      if (text.length > TABLE_LIMITS.text) return null
      const owner = owners.get(row * columns.length + col)
      if (owner && (owner.row !== row || owner.col !== col)) {
        if (text !== '') return null
        continue
      }
      if (owner) cells.delete(owner)
      const next: TableCell = owner ? { ...owner, text } : { row, col, text }
      if (worthKeeping(next)) cells.add(next)
    }
  }
  const made = { ...element, rows, columns, cells: [...cells], width: sum(columns), height: sum(rows) }
  return tableProblem(columns, rows, made.cells) ? null : fitTableRows(made)
}

const spanned = (cell: TableCell, rowSpan: number, colSpan: number, place: CellPlace = cell): TableCell => {
  const { rowSpan: _, colSpan: __, ...rest } = cell
  return { ...rest, row: place.row, col: place.col, ...(rowSpan > 1 ? { rowSpan } : null), ...(colSpan > 1 ? { colSpan } : null) }
}

/** The table with these rows, columns and cells, or null where they pass a limit. */
function reshaped(element: TableElement, rows: number[], columns: number[], cells: TableCell[]): TableElement | null {
  const kept = cells.filter(worthKeeping)
  if (tableProblem(columns, rows, kept)) return null
  return fitTableRows({ ...element, rows, columns, cells: kept, width: sum(columns), height: sum(rows) })
}

type Axis = 'row' | 'column'

/**
 * The table with a row or column put in before the one at `index` (one past the last adds at the end), of the size of
 * the one beside it. A merged cell that runs across the new place grows. Null past a limit.
 */
export function insertInTable(element: TableElement, axis: Axis, index: number): TableElement | null {
  const down = axis === 'row'
  const sizes = down ? element.rows : element.columns
  if (!Number.isInteger(index) || index < 0 || index > sizes.length) return null
  const next = [...sizes]
  next.splice(index, 0, sizes[Math.min(index, sizes.length - 1)])
  const cells = element.cells.map((cell) => {
    const at = down ? cell.row : cell.col
    const span = (down ? cell.rowSpan : cell.colSpan) ?? 1
    const moved = at >= index ? at + 1 : at
    const grown = at < index && at + span > index ? span + 1 : span
    return down
      ? spanned(cell, grown, cell.colSpan ?? 1, { row: moved, col: cell.col })
      : spanned(cell, cell.rowSpan ?? 1, grown, { row: cell.row, col: moved })
  })
  return reshaped(element, down ? next : [...element.rows], down ? [...element.columns] : next, cells)
}

/**
 * The table without the row or column at `index`. Its cells go with it, but a merged cell that reaches further only
 * gets smaller, keeping its words. Null for the last one there is.
 */
export function removeFromTable(element: TableElement, axis: Axis, index: number): TableElement | null {
  const down = axis === 'row'
  const sizes = down ? element.rows : element.columns
  if (!Number.isInteger(index) || index < 0 || index >= sizes.length || sizes.length === 1) return null
  const next = sizes.filter((_, at) => at !== index)
  const cells = element.cells.flatMap((cell) => {
    const at = down ? cell.row : cell.col
    const span = (down ? cell.rowSpan : cell.colSpan) ?? 1
    const across = at <= index && at + span > index
    if (across && span === 1) return []
    const moved = at > index ? at - 1 : at
    const left = across ? span - 1 : span
    return [
      down
        ? spanned(cell, left, cell.colSpan ?? 1, { row: moved, col: cell.col })
        : spanned(cell, cell.rowSpan ?? 1, left, { row: cell.row, col: moved }),
    ]
  })
  return reshaped(element, down ? next : [...element.rows], down ? [...element.columns] : next, cells)
}

/** The smallest rectangle of places that holds both, with every merged cell it touches held whole. */
export function tableRange(element: Pick<TableElement, 'cells'>, a: CellPlace, b: CellPlace) {
  let top = Math.min(a.row, b.row)
  let left = Math.min(a.col, b.col)
  let bottom = Math.max(a.row, b.row)
  let right = Math.max(a.col, b.col)
  for (let grown = true; grown; ) {
    grown = false
    for (const cell of element.cells) {
      const low = cell.row + (cell.rowSpan ?? 1) - 1
      const far = cell.col + (cell.colSpan ?? 1) - 1
      if (cell.row > bottom || low < top || cell.col > right || far < left) continue
      if (cell.row >= top && low <= bottom && cell.col >= left && far <= right) continue
      ;[top, left, bottom, right] = [Math.min(top, cell.row), Math.min(left, cell.col), Math.max(bottom, low), Math.max(right, far)]
      grown = true
    }
  }
  return { row: top, col: left, rowSpan: bottom - top + 1, colSpan: right - left + 1 }
}

/**
 * The places of a range made one cell. Only the words of its top left cell stay. The table itself when the range is one
 * cell already.
 */
export function mergeCells(element: TableElement, a: CellPlace, b: CellPlace): TableElement {
  const range = tableRange(element, a, b)
  const first = tableCellAt(element, range)
  if (
    (range.rowSpan === 1 && range.colSpan === 1) ||
    (first && first.row === range.row && first.col === range.col && (first.rowSpan ?? 1) === range.rowSpan && (first.colSpan ?? 1) === range.colSpan)
  ) {
    return element
  }
  const inside = (cell: TableCell) =>
    cell.row >= range.row && cell.row < range.row + range.rowSpan && cell.col >= range.col && cell.col < range.col + range.colSpan
  const own = element.cells.find((cell) => cell.row === range.row && cell.col === range.col)
  const merged = spanned(own ?? { row: range.row, col: range.col, text: '' }, range.rowSpan, range.colSpan)
  return reshaped(element, [...element.rows], [...element.columns], [...element.cells.filter((cell) => !inside(cell)), merged]) ?? element
}

/** A merged cell taken apart, its words staying in the top left place. The table itself when the cell is not merged. */
export function splitCell(element: TableElement, place: CellPlace): TableElement {
  const found = tableCellAt(element, place)
  if (!found || ((found.rowSpan ?? 1) === 1 && (found.colSpan ?? 1) === 1)) return element
  const cells = element.cells.flatMap((cell) => (cell === found ? [spanned(cell, 1, 1)] : [cell]))
  return reshaped(element, [...element.rows], [...element.columns], cells) ?? element
}
