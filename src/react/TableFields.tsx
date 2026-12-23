import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import type { TableElement } from '../model/EditorElement'
import { tableCellAt, type CellPlace } from '../model/Table'

export type TableLabel = 'table-cell' | 'table-row' | 'table-column' | 'apply-text'

interface Props {
  element: TableElement
  place: CellPlace
  labels: Record<TableLabel, string>
  autoFocus?: boolean
  /** Takes the words for the place; false when they cannot be taken. */
  onText: (place: CellPlace, text: string) => boolean
  onPlace: (place: CellPlace) => void
  /** Cells pasted from a spreadsheet, from the place on. */
  onPaste: (place: CellPlace, text: string) => void
  onDone: () => void
}

/** The place `by` rows or columns on, stepping over what a merged cell covers; the same one at an edge. */
function step(element: TableElement, place: CellPlace, rows: number, columns: number): CellPlace {
  const here = tableCellAt(element, place)
  let row = rows > 0 ? (here ? here.row + (here.rowSpan ?? 1) - 1 : place.row) + rows : place.row + rows
  let col = columns > 0 ? (here ? here.col + (here.colSpan ?? 1) - 1 : place.col) + columns : place.col + columns
  // Past the end of a row, the next one starts.
  if (columns > 0 && col >= element.columns.length && row < element.rows.length - 1) [row, col] = [row + 1, 0]
  if (columns < 0 && col < 0 && row > 0) [row, col] = [row - 1, element.columns.length - 1]
  if (row < 0 || col < 0 || row >= element.rows.length || col >= element.columns.length) return place
  const there = tableCellAt(element, { row, col })
  return there ? { row: there.row, col: there.col } : { row, col }
}

/**
 * The words of one cell. Tab and Enter take them and go on across or down (Shift goes back), Alt+Enter starts a new line,
 * Ctrl or Cmd with an arrow goes that way, Escape leaves the cell as it was. Typing changes only this field; the drawing
 * changes, as one step to undo, when the cell is left.
 */
export function TableFields({ element, place, labels, autoFocus, onText, onPlace, onPaste, onDone }: Props) {
  const held = tableCellAt(element, place)?.text ?? ''
  // The field stays the same element from cell to cell, so that no key typed on the way is lost.
  const shown = `${place.row} ${place.col} ${held}`
  const [field, setField] = useState({ shown, text: held })
  if (field.shown !== shown) setField({ shown, text: held })
  const text = field.shown === shown ? field.text : held
  const setText = (next: string) => setField({ shown, text: next })
  // What was typed and not yet taken, with the cell it was typed for.
  const typed = useRef<{ place: CellPlace; value: string; held: string } | null>(null)
  const latest = useRef(onText)
  latest.current = onText
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!autoFocus) return
    const timer = window.setTimeout(() => area.current?.focus())
    return () => window.clearTimeout(timer)
  }, [autoFocus, place.row, place.col])

  const type = (value: string) => {
    typed.current = { place, value, held }
    setText(value)
  }

  function take() {
    const pending = typed.current
    typed.current = null
    if (pending && pending.value !== pending.held && !latest.current(pending.place, pending.value)) setText(pending.held)
  }

  // Leaving a cell by any way, a click elsewhere in the drawing too, takes what was typed for it.
  useLayoutEffect(() => take, [place.row, place.col])

  function go(rows: number, columns: number) {
    take()
    onPlace(step(element, place, rows, columns))
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter and Tab that end a syllable being composed, as in Korean, are the input method's.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const arrow = event.ctrlKey || event.metaKey ? { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key] : undefined
    if (event.key === 'Escape') {
      typed.current = null
      setText(held)
      onDone()
    } else if (event.key === 'Tab') go(0, event.shiftKey ? -1 : 1)
    else if (event.key === 'Enter' && event.altKey) {
      const field = event.currentTarget
      const next = `${text.slice(0, field.selectionStart)}\n${text.slice(field.selectionEnd)}`
      type(next)
    } else if (event.key === 'Enter') go(event.shiftKey ? -1 : 1, 0)
    else if (arrow) go(arrow[0], arrow[1])
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  function pasted(event: ClipboardEvent) {
    const found = event.clipboardData.getData('text/plain')
    // Words go into the field as usual; cells of a spreadsheet go into the table.
    if (!found.includes('\t')) return
    event.preventDefault()
    event.stopPropagation()
    typed.current = null
    onPaste(place, found)
  }

  const at = (field: 'row' | 'col', value: string) => {
    const count = field === 'row' ? element.rows.length : element.columns.length
    const index = Math.min(count, Math.max(1, Math.round(Number(value)) || 1)) - 1
    take()
    onPlace({ ...place, [field]: index })
  }

  return (
    <span className="flowmat-drafting-group flowmat-drafting-table">
      <label>
        {labels['table-row']}{' '}
        <input type="number" min={1} max={element.rows.length} value={place.row + 1} onChange={(event) => at('row', event.target.value)} />
      </label>
      <label>
        {labels['table-column']}{' '}
        <input type="number" min={1} max={element.columns.length} value={place.col + 1} onChange={(event) => at('col', event.target.value)} />
      </label>
      <label>
        {labels['table-cell']}{' '}
        <textarea
          ref={area}
          rows={2}
          cols={24}
          value={text}
          onChange={(event) => type(event.target.value)}
          onBlur={take}
          onKeyDown={keyDown}
          onPaste={pasted}
        />
      </label>
      <button type="button" onClick={take}>{labels['apply-text']}</button>
    </span>
  )
}
