import { createLineElement } from '../elements/LineElement'
import { sum } from '../elements/TableElement'
import { createTextElement } from '../elements/TextElement'
import { placeByPoint } from '../elements/TextLayout'
import { getTableGeometry, tableCellBox, tableEdges, tableTextHeight } from '../geometry/Table'
import type { LineElement, TableElement, TextElement } from './EditorElement'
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
