import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { EditorDocument } from '../model/EditorDocument'
import type { EditorElement, EditorElementType } from '../model/EditorElement'
import { findText, replaceText, type ReplaceResult } from '../model/FindText'
import type { QuickCondition, QuickOperator, QuickProperty } from '../selection/QuickSelect'
import type { ElementId } from '../model/ElementId'

const KINDS: readonly EditorElementType[] = [
  'line', 'polyline', 'polygon', 'rectangle', 'ellipse', 'freehand', 'text', 'dimension', 'leader', 'table', 'insert', 'point', 'xline', 'ray',
]
const PROPERTIES: readonly QuickProperty[] = ['color', 'text', 'block', 'length', 'area']
const OPERATORS: readonly QuickOperator[] = ['equals', 'differs', 'contains', 'greater', 'less']

export type FindLabel =
  | 'find' | 'find-words' | 'find-replace-with' | 'find-case' | 'find-whole' | 'find-select' | 'find-replace-all' | 'find-count' | 'find-locked'
  | 'quick' | 'quick-type' | 'quick-layer' | 'quick-property' | 'quick-operator' | 'quick-value' | 'quick-any' | 'quick-add' | 'quick-select'
  | `kind-${EditorElementType}`
  | `property-${QuickProperty}`
  | `operator-${QuickOperator}`

interface Props {
  document: EditorDocument
  labels: Record<FindLabel, string>
  readOnly?: boolean
  onSelect: (ids: ElementId[]) => void
  onReplace: (result: ReplaceResult) => void
  /** Put the keyboard in the first field when the panel opens. */
  autoFocus?: boolean
  /** Escape was pressed in the panel, or a replacement took away the button that had the focus. */
  onClose: () => void
  onDone: () => void
}

/** Focuses the panel's first field when it opens, and closes it on Escape. */
export function usePanel(autoFocus: boolean | undefined, onClose: () => void) {
  const panel = useRef<HTMLFieldSetElement>(null)
  useEffect(() => {
    if (autoFocus) panel.current?.querySelector<HTMLElement>('input, select')?.focus()
  }, [autoFocus])
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    onClose()
  }
  return { ref: panel, onKeyDown }
}

/** FIND: how many places hold the words is said before anything is changed. */
export function FindPanel({ document, labels, readOnly, onSelect, onReplace, autoFocus, onClose, onDone }: Props) {
  const panel = usePanel(autoFocus, onClose)
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const options = { matchCase, wholeWord }
  const found = findText(document, query, options)
  return (
    <fieldset className="flowmat-drafting-find" {...panel}>
      <legend>{labels.find}</legend>
      <label>
        {labels['find-words']} <input value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {!readOnly && (
        <label>
          {labels['find-replace-with']} <input value={replacement} onChange={(event) => setReplacement(event.target.value)} />
        </label>
      )}
      <label>
        <input type="checkbox" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} /> {labels['find-case']}
      </label>
      <label>
        <input type="checkbox" checked={wholeWord} onChange={(event) => setWholeWord(event.target.checked)} /> {labels['find-whole']}
      </label>
      {query !== '' && (
        <span role="status">
          {labels['find-count'].replace('{count}', String(found.count)).replace('{objects}', String(found.ids.length))}
          {found.locked > 0 && ` ${labels['find-locked'].replace('{count}', String(found.locked))}`}
        </span>
      )}
      <button type="button" disabled={found.count === 0} onClick={() => onSelect(found.ids)}>{labels['find-select']}</button>
      {!readOnly && (
        <button type="button" disabled={found.count === 0} onClick={() => {
          onReplace(replaceText(document, query, replacement, options))
          onDone()
        }}>
          {labels['find-replace-all']}
        </button>
      )}
    </fieldset>
  )
}

/** QSELECT: choosing by type, layer and one property. */
export function QuickSelectPanel({ document, labels, onSelect, autoFocus, onClose }: {
  document: EditorDocument
  labels: Record<FindLabel, string>
  onSelect: (condition: QuickCondition, add: boolean) => void
  autoFocus?: boolean
  onClose: () => void
}) {
  const panel = usePanel(autoFocus, onClose)
  const [type, setType] = useState('')
  const [layer, setLayer] = useState('')
  const [property, setProperty] = useState('')
  const [operator, setOperator] = useState<QuickOperator>('equals')
  const [value, setValue] = useState('')
  const [add, setAdd] = useState(false)
  const any = <option value="">{labels['quick-any']}</option>
  return (
    <fieldset className="flowmat-drafting-find" {...panel}>
      <legend>{labels.quick}</legend>
      <label>
        {labels['quick-type']}{' '}
        <select value={type} onChange={(event) => setType(event.target.value)}>
          {any}
          {KINDS.map((kind) => <option key={kind} value={kind}>{labels[`kind-${kind}`]}</option>)}
        </select>
      </label>
      <label>
        {labels['quick-layer']}{' '}
        <select value={layer} onChange={(event) => setLayer(event.target.value)}>
          {any}
          {document.layers?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      </label>
      <label>
        {labels['quick-property']}{' '}
        <select value={property} onChange={(event) => setProperty(event.target.value)}>
          {any}
          {PROPERTIES.map((name) => <option key={name} value={name}>{labels[`property-${name}`]}</option>)}
        </select>
      </label>
      {property !== '' && (
        <>
          <label>
            {labels['quick-operator']}{' '}
            <select value={operator} onChange={(event) => setOperator(event.target.value as QuickOperator)}>
              {OPERATORS.map((name) => <option key={name} value={name}>{labels[`operator-${name}`]}</option>)}
            </select>
          </label>
          <label>
            {labels['quick-value']} <input value={value} onChange={(event) => setValue(event.target.value)} />
          </label>
        </>
      )}
      <label>
        <input type="checkbox" checked={add} onChange={(event) => setAdd(event.target.checked)} /> {labels['quick-add']}
      </label>
      <button
        type="button"
        onClick={() =>
          onSelect(
            {
              ...(type ? { type: type as EditorElement['type'] } : null),
              ...(layer ? { layerId: layer } : null),
              ...(property ? { property: property as QuickProperty, operator, value } : null),
            },
            add,
          )
        }
      >
        {labels['quick-select']}
      </button>
    </fieldset>
  )
}
