import { estimateTextWidth, wrapText } from '../elements/TextLayout'
import type { TableCell, TableElement } from '../model/EditorElement'
import type { Box2 } from './Box2'
import type { Vec2 } from './Vec2'

/** From one baseline to the next, the height of a capital and the room inside a cell, as shares of the font size. */
const LINE_HEIGHT = 1.2
const CAP_HEIGHT = 0.72
const PADDING = 0.3

export interface TableLine {
  text: string
  /** The baseline's start, middle or end, by `anchor`. */
  at: Vec2
  anchor: 'start' | 'middle' | 'end'
  cell: TableCell
}

/** Everything a table draws, in the element's local coordinates. */
export interface TableGeometry {
  /** The border and the lines between cells, those inside a merged cell left out. */
  lines: readonly (readonly [Vec2, Vec2])[]
  texts: readonly TableLine[]
}

/** Where the lines between columns and between rows are: the running sums of their sizes, from 0. */
export function tableEdges(element: Pick<TableElement, 'columns' | 'rows'>): { x: number[]; y: number[] } {
  const running = (sizes: readonly number[]) => {
    const edges = [0]
    for (const size of sizes) edges.push(edges[edges.length - 1] + size)
    return edges
  }
  return { x: running(element.columns), y: running(element.rows) }
}

/** The box of a cell, with what it spans, in local coordinates. Give `edges` when asking for many cells of one table. */
export function tableCellBox(
  element: Pick<TableElement, 'columns' | 'rows'>,
  cell: Pick<TableCell, 'row' | 'col' | 'rowSpan' | 'colSpan'>,
  edges = tableEdges(element),
): Box2 {
  const { x, y } = edges
  const { row, col, rowSpan = 1, colSpan = 1 } = cell
  return { x: x[col], y: y[row], width: x[col + colSpan] - x[col], height: y[row + rowSpan] - y[row] }
}

/** The lines a cell's text is shown in: broken where it says and between words to keep to the cell. */
function cellLines(text: string, fontSize: number, width: number): string[] {
  return wrapText(text, fontSize, Math.max(fontSize, width - 2 * PADDING * fontSize))
}

/** How high a cell has to be for its text. */
export function tableTextHeight(text: string, fontSize: number, width: number): number {
  return fontSize * (2 * PADDING + 1 + (cellLines(text, fontSize, width).length - 1) * LINE_HEIGHT)
}

export function getTableGeometry(element: Pick<TableElement, 'columns' | 'rows' | 'cells' | 'style'>): TableGeometry {
  const { columns, rows, cells, style } = element
  const edges = tableEdges(element)
  const { x, y } = edges

  // Which merged cell each place belongs to; a line with the same one on both sides is not drawn.
  const owner = new Map<number, number>()
  cells.forEach((cell, index) => {
    for (let r = cell.row; r < cell.row + (cell.rowSpan ?? 1); r += 1) {
      for (let c = cell.col; c < cell.col + (cell.colSpan ?? 1); c += 1) owner.set(r * columns.length + c, index)
    }
  })
  const inside = (a: number, b: number) => owner.has(a) && owner.get(a) === owner.get(b)

  const lines: [Vec2, Vec2][] = []
  /** Runs of one line are drawn as one. */
  const run = (count: number, drawn: (index: number) => boolean, add: (from: number, to: number) => void) => {
    let from = -1
    for (let index = 0; index <= count; index += 1) {
      const on = index < count && drawn(index)
      if (on && from < 0) from = index
      else if (!on && from >= 0) {
        add(from, index)
        from = -1
      }
    }
  }
  for (let r = 0; r <= rows.length; r += 1) {
    run(
      columns.length,
      (c) => r === 0 || r === rows.length || !inside((r - 1) * columns.length + c, r * columns.length + c),
      (from, to) => lines.push([{ x: x[from], y: y[r] }, { x: x[to], y: y[r] }]),
    )
  }
  for (let c = 0; c <= columns.length; c += 1) {
    run(
      rows.length,
      (r) => c === 0 || c === columns.length || !inside(r * columns.length + c - 1, r * columns.length + c),
      (from, to) => lines.push([{ x: x[c], y: y[from] }, { x: x[c], y: y[to] }]),
    )
  }

  const size = style.fontSize
  const texts = cells.flatMap((cell): TableLine[] => {
    if (cell.text.trim() === '') return []
    const box = tableCellBox(element, cell, edges)
    const align = cell.align ?? 'left'
    const atX = align === 'left' ? box.x + PADDING * size : align === 'center' ? box.x + box.width / 2 : box.x + box.width - PADDING * size
    const anchor = align === 'left' ? 'start' : align === 'center' ? 'middle' : 'end'
    return cellLines(cell.text, size, box.width).flatMap((text, index) =>
      text === ''
        ? []
        : [{ text, anchor, cell, at: { x: atX, y: box.y + size * (PADDING + CAP_HEIGHT + index * LINE_HEIGHT) } }],
    )
  })
  return { lines, texts }
}

/** The box round all a table draws, text that runs out of its cell included. */
export function getTableExtent(element: Pick<TableElement, 'columns' | 'rows' | 'cells' | 'style' | 'width' | 'height'>): Box2 {
  let { x: left, y: top, width: right, height: bottom } = { x: 0, y: 0, width: element.width, height: element.height }
  for (const { text, at, anchor } of getTableGeometry(element).texts) {
    const wide = estimateTextWidth(text, element.style.fontSize)
    const from = anchor === 'start' ? at.x : anchor === 'middle' ? at.x - wide / 2 : at.x - wide
    left = Math.min(left, from)
    right = Math.max(right, from + wide)
    top = Math.min(top, at.y - element.style.fontSize)
    bottom = Math.max(bottom, at.y + element.style.fontSize * 0.3)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}
