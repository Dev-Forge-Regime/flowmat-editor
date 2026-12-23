import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import type { TableElement } from '../model/EditorElement'
import { tableCellAt, type CellPlace } from '../model/Table'

export type TableLabel = 'table-cell' | 'table-row' | 'table-column' | 'apply-text' | TableAction

export type TableAction =
  | 'row-above' | 'row-below' | 'column-left' | 'column-right' | 'delete-row' | 'delete-column' | 'merge-cells' | 'split-cell'
const ACTIONS: readonly TableAction[] = [
  'row-above', 'row-below', 'column-left', 'column-right', 'delete-row', 'delete-column', 'merge-cells', 'split-cell',
]

/** Whether a paste is cells of a spreadsheet rather than words: tabs, or lines of what it also gives as a table. */
export function isCells(data: Pick<DataTransfer, 'getData'>): boolean {
  const text = data.getData('text/plain')
  // The HTML only says what the text is; the cells are read from the text.
  return text.includes('\t') || (/\n./.test(text) && /<table[\s>]/i.test(data.getData('text/html')))
}

interface Props {
  element: TableElement
  place: CellPlace
  labels: Record<TableLabel, string>
  /** Takes the focus each time this is another number. */
  focus?: number
  /** Ctrl+Z or Y with nothing typed here: the drawing's undo or redo. */
  onHistory: (redo: boolean) => void
  /** Takes the words for the place; false when they cannot be taken. */
  onText: (place: CellPlace, text: string) => boolean
  onPlace: (place: CellPlace) => void
  /** Cells pasted from a spreadsheet, from the place on. */
  onPaste: (place: CellPlace, text: string) => void
  onDone: () => void
  /** The other end of a range chosen for merging. */
  onRange: (place: CellPlace) => void
  range?: CellPlace
  onAction: (action: TableAction) => void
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
export function TableFields({ element, place, labels, focus, onHistory, onText, onPlace, onPaste, onDone, onRange, range, onAction }: Props) {
  const held = tableCellAt(element, place)?.text ?? ''
  // The field stays the same element from cell to cell, so that no key typed on the way is lost.
  const shown = `${place.row} ${place.col} ${held}`
  // What was typed and not yet taken, with the cell it was typed for.
  const typed = useRef<{ place: CellPlace; value: string; held: string } | null>(null)
  // What is shown is what leaving would take: words typed here stay, even if the cell changes from elsewhere meanwhile.
  const own = typed.current && typed.current.place.row === place.row && typed.current.place.col === place.col ? typed.current.value : held
  const [field, setField] = useState({ shown, text: held })
  if (field.shown !== shown) setField({ shown, text: own })
  const text = field.shown === shown ? field.text : own
  const setText = (next: string) => setField({ shown, text: next })
  const latest = useRef(onText)
  latest.current = onText
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (focus === undefined) return
    const timer = window.setTimeout(() => area.current?.focus())
    return () => window.clearTimeout(timer)
  }, [focus])

  const type = (value: string) => {
    typed.current = { place, value, held }
    setText(value)
  }

  /** False when the words cannot be taken; they stay typed. */
  function take(): boolean {
    const pending = typed.current
    if (pending && pending.value !== pending.held && !latest.current(pending.place, pending.value)) return false
    typed.current = null
    return true
  }

  // Leaving a cell by any way, a click elsewhere in the drawing too, takes what was typed for it; when it cannot be
  // taken, the cell is gone back to.
  useLayoutEffect(
    () => () => {
      const pending = typed.current
      if (!take() && pending) onPlace(pending.place)
    },
    [place.row, place.col],
  )

  function go(rows: number, columns: number) {
    if (!take()) return
    onPlace(step(element, place, rows, columns))
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter and Tab that end a syllable being composed, as in Korean, are the input method's.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const arrow = event.ctrlKey || event.metaKey ? { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key] : undefined
    if (arrow && event.shiftKey) {
      // Ctrl or Cmd with Shift and an arrow reaches out a range to merge.
      onRange(step(element, range ?? place, arrow[0], arrow[1]))
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const undo = (event.ctrlKey || event.metaKey) && /^[zy]$/i.test(event.key)
    if (undo && (!typed.current || typed.current.value === typed.current.held)) {
      typed.current = null
      onHistory(event.key.toLowerCase() === 'y' || event.shiftKey)
    } else if (event.key === 'Escape') {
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
    // Words go into the field as usual; cells of a spreadsheet go into the table.
    if (!isCells(event.clipboardData)) return
    const found = event.clipboardData.getData('text/plain')
    event.preventDefault()
    event.stopPropagation()
    typed.current = null
    onPaste(place, found)
  }

  const at = (field: 'row' | 'col', value: string) => {
    const count = field === 'row' ? element.rows.length : element.columns.length
    const index = Math.min(count, Math.max(1, Math.round(Number(value)) || 1)) - 1
    if (take()) onPlace({ ...place, [field]: index })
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
          onBlur={() => take()}
          onKeyDown={keyDown}
          onPaste={pasted}
        />
      </label>
      <button type="button" onClick={() => take()}>{labels['apply-text']}</button>
      {ACTIONS.map((action) => (
        // What was typed is taken first; nothing is done to the table while it cannot be.
        <button key={action} type="button" onClick={() => take() && onAction(action)}>{labels[action]}</button>
      ))}
    </span>
  )
}
