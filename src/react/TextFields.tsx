import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { parseLength } from '../input/PointInput'
import type { LengthUnit } from '../model/EditorDocument'
import type { TextElement } from '../model/EditorElement'

export type TextLabel = 'text-lines' | 'text-width' | 'line-spacing' | 'align-text' | 'align-left' | 'align-center' | 'align-right' | 'apply-text'

export type LeaderLabel = 'leader-note' | 'leader-arrow' | 'leader-balloon' | 'apply-text'

export interface LeaderValues {
  /** Empty for a leader without a note. */
  text: string
  arrow: boolean
  /** Whether the note is in a circle. */
  balloon: boolean
}

export type TextValues = Pick<TextElement, 'text' | 'wrapWidth' | 'lineSpacing' | 'align'>

/** The words of a text and how they stand. Ctrl or Cmd with Enter takes them; Escape leaves them as they were. */
export function TextFields({ value, units, labels, autoFocus, onSubmit, onCancel }: {
  value: TextValues
  units?: LengthUnit
  labels: Record<TextLabel, string>
  autoFocus?: boolean
  onSubmit: (value: TextValues) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(value.text)
  const [width, setWidth] = useState(value.wrapWidth === undefined ? '' : String(Number(value.wrapWidth.toFixed(4))))
  const [spacing, setSpacing] = useState(value.lineSpacing === undefined ? '' : String(value.lineSpacing))
  const [align, setAlign] = useState(value.align ?? 'left')
  const area = useRef<HTMLTextAreaElement>(null)
  // After the click that opened it has finished moving the focus.
  useEffect(() => {
    if (!autoFocus) return
    const timer = window.setTimeout(() => area.current?.focus())
    return () => window.clearTimeout(timer)
  }, [autoFocus])

  function submit() {
    const wrapWidth = width.trim() === '' ? undefined : parseLength(width, units)
    const lineSpacing = spacing.trim() === '' ? undefined : parseLength(spacing)
    if (wrapWidth === null || lineSpacing === null || (wrapWidth ?? 1) <= 0 || (lineSpacing ?? 1) <= 0 || text.trim() === '') return
    onSubmit({
      text,
      wrapWidth,
      lineSpacing: lineSpacing === 1 ? undefined : lineSpacing,
      // Left is what a text without a word about it has.
      align: align === 'left' ? undefined : align,
    })
  }

  function keyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      submit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    }
  }

  return (
    <span className="flowmat-drafting-group flowmat-drafting-text" onKeyDown={keyDown}>
      <label>
        {labels['text-lines']}{' '}
        <textarea ref={area} rows={3} cols={28} value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <label>
        {labels['text-width']} <input size={6} value={width} onChange={(event) => setWidth(event.target.value)} />
      </label>
      <label>
        {labels['line-spacing']} <input size={3} value={spacing} placeholder="1" onChange={(event) => setSpacing(event.target.value)} />
      </label>
      <label>
        {labels['align-text']}{' '}
        <select value={align} onChange={(event) => setAlign(event.target.value as NonNullable<TextElement['align']>)}>
          <option value="left">{labels['align-left']}</option>
          <option value="center">{labels['align-center']}</option>
          <option value="right">{labels['align-right']}</option>
        </select>
      </label>
      <button type="button" onClick={submit}>{labels['apply-text']}</button>
    </span>
  )
}

/** A leader's note and arrowhead. Ctrl or Cmd with Enter takes them; Escape leaves them as they were. */
export function LeaderFields({ value, labels, autoFocus, onSubmit, onCancel }: {
  value: LeaderValues
  labels: Record<LeaderLabel, string>
  autoFocus?: boolean
  onSubmit: (value: LeaderValues) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(value.text)
  const [arrow, setArrow] = useState(value.arrow)
  const [balloon, setBalloon] = useState(value.balloon)
  const area = useRef<HTMLTextAreaElement>(null)
  // After the key or click that opened it is over.
  useEffect(() => {
    if (!autoFocus) return
    const timer = window.setTimeout(() => area.current?.focus())
    return () => window.clearTimeout(timer)
  }, [autoFocus])

  function keyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      onSubmit({ text, arrow, balloon })
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    }
  }

  return (
    <span className="flowmat-drafting-group flowmat-drafting-text" onKeyDown={keyDown}>
      <label>
        {labels['leader-note']}{' '}
        <textarea ref={area} rows={3} cols={28} value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={arrow} onChange={(event) => setArrow(event.target.checked)} /> {labels['leader-arrow']}
      </label>
      <label>
        <input type="checkbox" checked={balloon} onChange={(event) => setBalloon(event.target.checked)} /> {labels['leader-balloon']}
      </label>
      <button type="button" onClick={() => onSubmit({ text, arrow, balloon })}>{labels['apply-text']}</button>
    </span>
  )
}
