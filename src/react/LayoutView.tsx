import type { ImageUrls } from '../renderer/svg/ImageUrls'
import { useState, type ReactNode } from 'react'
import type { EditorDocument } from '../model/EditorDocument'
import { addLayout, LAYOUT_LIMITS, sameName, LAYOUT_PAPERS, paperSizeOf, removeLayout, type Layout } from '../model/Layout'
import { LayoutSheet, type ViewportLabel } from './LayoutSheet'
import { freshId, newLayout, onPaper } from './layoutWindows'
import { hasTitleBlock, paperTexts, rescaled, retitled, scaleText, TITLE_ROWS, titleBlock, withWords, type TitleRow } from './layoutPaperwork'
import { useToolbarKeys } from './useToolbarKeys'

export type LayoutLabel =
  | ViewportLabel
  | 'layout-model' | 'layout-tabs' | 'layout-new' | 'layout-default' | 'layout-name' | 'layout-delete' | 'layout-preview'
  | 'layout-custom' | 'layout-taken' | 'layout-draw' | 'layout-draw-done' | 'layout-print' | 'layout-save-svg' | 'layout-title-block' | 'layout-clear-paper'
  | `layout-tb-${TitleRow}` | 'layout-tb-as-noted' | 'paper' | 'landscape' | 'undo' | 'redo'

/** The tabs under the drawing: the model and each layout, and a button for a new one. */
export function LayoutTabs({ document, current, onCurrent, labels, readOnly, onChange }: {
  document: EditorDocument
  current: string | null
  onCurrent: (id: string | null) => void
  labels: Record<LayoutLabel, string>
  readOnly?: boolean
  onChange: (next: EditorDocument) => void
}) {
  const keys = useToolbarKeys()
  const layouts = document.layouts ?? []
  const add = () => {
    let number = 1
    while (layouts.some((layout) => sameName(layout.name, `${labels['layout-default']}${number}`))) number += 1
    const id = freshId('layout')
    onChange(addLayout(document, newLayout(document, id, `${labels['layout-default']}${number}`)))
    onCurrent(id)
  }
  return (
    <div className="flowmat-drafting-sheets" role="toolbar" aria-label={labels['layout-tabs']} {...keys}>
      <div role="tablist" aria-label={labels['layout-tabs']}>
        {[{ id: null, name: labels['layout-model'] }, ...layouts].map((layout) => (
          <button key={layout.id ?? ''} type="button" role="tab" aria-selected={current === layout.id} onClick={() => onCurrent(layout.id)}>
            {layout.name}
          </button>
        ))}
      </div>
      {!readOnly && (
        <button type="button" disabled={layouts.length >= LAYOUT_LIMITS.layouts} onClick={add}>
          {labels['layout-new']}
        </button>
      )}
    </div>
  )
}

/** A layout's name, to be changed by typing. An empty one is not taken, and another's is said to be so. */
function NameField({ name, others, label, takenText, onName }: {
  name: string
  others: readonly string[]
  label: string
  takenText: string
  onName: (name: string) => void
}) {
  const [typed, setTyped] = useState(name)
  const next = typed.trim()
  const [refused, setRefused] = useState(false)
  // Changed from elsewhere, the field says the new name and stays the same field.
  const [seen, setSeen] = useState(name)
  if (seen !== name) {
    setSeen(name)
    setTyped(name)
    setRefused(false)
  }
  const settled = typed === name
  const submit = () => {
    if (next && others.some((other) => sameName(other, next))) return setRefused(true)
    if (next && next !== name) onName(next)
    else setTyped(name)
  }
  return (
    <>
      <label>
        {label}{' '}
        <input
          size={14}
          value={typed}
          aria-invalid={refused}
          data-settled={settled || undefined}
          onChange={(event) => {
            setTyped(event.target.value)
            setRefused(false)
          }}
          onBlur={submit}
          onKeyDown={(event) => event.key === 'Enter' && submit()}
        />
      </label>
      {refused && <span role="alert">{takenText}</span>}
    </>
  )
}

/** One text on the sheet, taken on Enter or on leaving the field; left empty, it stays as it was. */
function PaperTextField({ label, value, onValue }: { label: string; value: string; onValue: (value: string) => void }) {
  const [typed, setTyped] = useState(value)
  // Changed from elsewhere, the field says the new words; it stays the same field, so the focus stays on it.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setTyped(value)
  }
  const submit = () => {
    if (typed.trim() !== '' && typed !== value) onValue(typed)
    else setTyped(value)
  }
  return (
    <label>
      {label}{' '}
      <input
        size={12}
        value={typed}
        data-settled={typed === value || undefined}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => event.key === 'Enter' && submit()}
      />
    </label>
  )
}

/** A layout as it will be printed, with what can be said about its sheet. */
export function LayoutPaper({ document, layout, labels, readOnly, canUndo, canRedo, onUndo, onRedo, onChange, onPrint, onSave, drawing, images }: {
  /** Where underlays' pictures are, written out for the sheet. */
  images?: ImageUrls
  document: EditorDocument
  layout: Layout
  labels: Record<LayoutLabel, string>
  readOnly?: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onChange: (next: EditorDocument) => void
  onPrint: () => void
  onSave: () => void
  /** The editor on this layout's paper. */
  drawing: () => ReactNode
}) {
  const size = paperSizeOf(layout)
  /** The id of the layout being drawn on; another layout is looked at first. */
  const [drawingOn, setDrawingOn] = useState<string | null>(null)
  const change = (changes: Partial<Layout>) =>
    onChange({ ...document, layouts: document.layouts!.map((entry) => (entry.id === layout.id ? { ...entry, ...changes } : entry)) })
  /** A change of paper or windows, with the title block's scale kept true, as one step. */
  const changeSheet = (next: Layout) => change(rescaled(layout, next, document.units, labels['layout-tb-as-noted']))
  if (!readOnly && drawingOn === layout.id) {
    return (
      <div className="flowmat-drafting-paper">
        <div className="flowmat-drafting-paper-fields">
          <button type="button" onClick={() => setDrawingOn(null)}>{labels['layout-draw-done']}</button>
        </div>
        {drawing()}
      </div>
    )
  }
  return (
    <div className="flowmat-drafting-paper">
      <LayoutSheet key={layout.id} images={images} document={document} layout={layout} labels={labels} readOnly={readOnly} onChange={changeSheet}
        tools={
          <>
            {!readOnly && (
              <div className="flowmat-drafting-paper-fields">
                <button type="button" disabled={!canUndo} onClick={onUndo}>{labels.undo}</button>
                <button type="button" disabled={!canRedo} onClick={onRedo}>{labels.redo}</button>
                <NameField
                  key={layout.id}
                  name={layout.name}
                  others={document.layouts!.filter((entry) => entry.id !== layout.id).map((entry) => entry.name)}
                  label={labels['layout-name']}
                  takenText={labels['layout-taken']}
                  onName={(name) => change({ name })}
                />
                <label>
                  {labels.paper}{' '}
                  <select
                    value={typeof layout.paper === 'string' ? layout.paper : ''}
                    onChange={(event) => changeSheet(retitled(onPaper(document, layout, { paper: event.target.value as keyof typeof LAYOUT_PAPERS })))}
                  >
                    {typeof layout.paper !== 'string' && (
                      <option value="">{`${labels['layout-custom']} ${Math.round(size.width)}×${Math.round(size.height)}`}</option>
                    )}
                    {Object.keys(LAYOUT_PAPERS).map((paper) => (
                      <option key={paper} value={paper}>{paper}</option>
                    ))}
                  </select>
                </label>
                {typeof layout.paper === 'string' && (
                  <label>
                    <input type="checkbox" checked={layout.landscape} onChange={(event) => changeSheet(retitled(onPaper(document, layout, { landscape: event.target.checked })))} /> {labels.landscape}
                  </label>
                )}
                <button type="button" onClick={() => setDrawingOn(layout.id)}>{labels['layout-draw']}</button>
                <button type="button" onClick={() => onChange(removeLayout(document, layout.id))}>{labels['layout-delete']}</button>
              </div>
            )}
            <div className="flowmat-drafting-paper-fields">
              <button type="button" onClick={onPrint}>{labels['layout-print']}</button>
              <button type="button" onClick={onSave}>{labels['layout-save-svg']}</button>
              {!readOnly && (
                <>
                  <button
                    type="button"
                    disabled={hasTitleBlock(layout)}
                    onClick={() => {
                      const names = Object.fromEntries(TITLE_ROWS.map((row) => [row, labels[`layout-tb-${row}`]])) as Record<TitleRow, string>
                      const made = titleBlock(layout, names, {
                        title: layout.name,
                        number: '-',
                        drawn: '-',
                        date: new Date().toLocaleDateString('sv-SE'),
                        scale: scaleText(layout, document.units, labels['layout-tb-as-noted']),
                      })
                      change({ elements: [...layout.elements, ...made] })
                    }}
                  >
                    {labels['layout-title-block']}
                  </button>
                  <button type="button" disabled={layout.elements.length === 0} onClick={() => change({ elements: [] })}>
                    {labels['layout-clear-paper']}
                  </button>
                  {paperTexts(layout).map(({ element, row, name }) => (
                    <PaperTextField
                      key={element.id}
                      label={name ?? labels[`layout-tb-${row}`]}
                      value={element.text}
                      onValue={(value) => change(withWords(layout, element, value))}
                    />
                  ))}
                </>
              )}
            </div>
          </>
        }
      />
    </div>
  )
}
