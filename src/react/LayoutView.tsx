import { useMemo, useState } from 'react'
import { isConstructionLine } from '../geometry/Construction'
import type { EditorDocument, LengthUnit } from '../model/EditorDocument'
import { addLayout, LAYOUT_LIMITS, LAYOUT_PAPERS, paperSizeOf, removeLayout, type Layout } from '../model/Layout'
import { toSvgFragment } from '../renderer/svg/SvgExport'
import { toSvgLayout } from '../renderer/svg/SvgLayout'
import { useToolbarKeys } from './useToolbarKeys'

export type LayoutLabel =
  | 'layout-model' | 'layout-tabs' | 'layout-new' | 'layout-default' | 'layout-name' | 'layout-delete' | 'layout-preview'
  | 'layout-custom' | 'paper' | 'landscape' | 'undo' | 'redo'

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
/** Scales drawings are usually plotted at, and ten times each. */
const STEPS = [1, 2, 2.5, 5]
/** Kept clear round a new layout's viewport, in millimetres. */
const MARGIN = 10

/** The smallest usual scale at least as large as `needed`. */
function usualScale(needed: number): number {
  for (let power = 0.01; ; power *= 10) {
    const found = STEPS.map((step) => step * power).find((scale) => scale >= needed * (1 - 1e-9))
    if (found !== undefined) return Number(found.toPrecision(6))
  }
}

/** A new A3 sheet with one viewport that shows the whole model. */
function newLayout(document: EditorDocument, id: string, name: string): Layout {
  const { width, height } = paperSizeOf({ paper: 'A3', landscape: true })
  const size = { width: width - MARGIN * 2, height: height - MARGIN * 2 }
  const { bounds } = toSvgFragment(document.elements.filter((element) => !isConstructionLine(element)), {
    layers: document.layers,
    blocks: document.blocks,
  })
  const unit = document.units ? MILLIMETRES[document.units] : 25.4 / 96
  const needed = bounds ? Math.max((bounds.width * unit) / size.width, (bounds.height * unit) / size.height) : 0
  return {
    id,
    name,
    paper: 'A3',
    landscape: true,
    viewports: [{
      id: 'viewport-1',
      x: MARGIN,
      y: MARGIN,
      ...size,
      center: bounds ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } : { x: 0, y: 0 },
      scale: needed > 0 ? usualScale(needed) : 1,
    }],
    elements: [],
  }
}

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
    while (layouts.some((layout) => layout.name === `${labels['layout-default']}${number}`)) number += 1
    // Not counted up: two people adding a layout at once must not give it one id.
    const id = `layout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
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

/** A layout's name, to be changed by typing; a name that is empty or another's is not taken. */
function NameField({ name, taken, label, onName }: { name: string; taken: readonly string[]; label: string; onName: (name: string) => void }) {
  const [typed, setTyped] = useState(name)
  const submit = () => {
    const next = typed.trim()
    if (next && next !== name && !taken.includes(next)) onName(next)
    else setTyped(name)
  }
  return (
    <label>
      {label}{' '}
      <input
        size={14}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => event.key === 'Enter' && submit()}
      />
    </label>
  )
}

/** A layout as it will be printed, with what can be said about its sheet. */
export function LayoutPaper({ document, layout, labels, readOnly, canUndo, canRedo, onUndo, onRedo, onChange }: {
  document: EditorDocument
  layout: Layout
  labels: Record<LayoutLabel, string>
  readOnly?: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onChange: (next: EditorDocument) => void
}) {
  // An image: it scales to the space there is, and nothing in the drawing's words can run.
  const source = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toSvgLayout(document, layout.id)!.svg)}`, [document, layout.id])
  const size = paperSizeOf(layout)
  const change = (changes: Partial<Layout>) =>
    onChange({ ...document, layouts: document.layouts!.map((entry) => (entry.id === layout.id ? { ...entry, ...changes } : entry)) })
  return (
    <div className="flowmat-drafting-paper">
      {!readOnly && (
        <div className="flowmat-drafting-paper-fields">
          <button type="button" disabled={!canUndo} onClick={onUndo}>{labels.undo}</button>
          <button type="button" disabled={!canRedo} onClick={onRedo}>{labels.redo}</button>
          <NameField
            // Made anew when the name changes from elsewhere.
            key={`${layout.id} ${layout.name}`}
            name={layout.name}
            taken={document.layouts!.map((entry) => entry.name)}
            label={labels['layout-name']}
            onName={(name) => change({ name })}
          />
          <label>
            {labels.paper}{' '}
            <select
              value={typeof layout.paper === 'string' ? layout.paper : ''}
              onChange={(event) => change({ paper: event.target.value as keyof typeof LAYOUT_PAPERS })}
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
              <input type="checkbox" checked={layout.landscape} onChange={(event) => change({ landscape: event.target.checked })} /> {labels.landscape}
            </label>
          )}
          <button type="button" onClick={() => onChange(removeLayout(document, layout.id))}>{labels['layout-delete']}</button>
        </div>
      )}
      <div className="flowmat-drafting-paper-view">
        <img alt={`${labels['layout-preview']}: ${layout.name}`} src={source} width={size.width} height={size.height} />
      </div>
    </div>
  )
}
