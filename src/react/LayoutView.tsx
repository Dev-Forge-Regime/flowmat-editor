import { useMemo, useState } from 'react'
import { isConstructionLine } from '../geometry/Construction'
import type { EditorDocument, LengthUnit } from '../model/EditorDocument'
import { addLayout, LAYOUT_LIMITS, sameName, LAYOUT_PAPERS, paperSizeOf, removeLayout, type Layout } from '../model/Layout'
import { toSvgFragment } from '../renderer/svg/SvgExport'
import { toSvgLayout } from '../renderer/svg/SvgLayout'
import { useToolbarKeys } from './useToolbarKeys'

export type LayoutLabel =
  | 'layout-model' | 'layout-tabs' | 'layout-new' | 'layout-default' | 'layout-name' | 'layout-delete' | 'layout-preview'
  | 'layout-custom' | 'layout-taken' | 'paper' | 'landscape' | 'undo' | 'redo'

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
/** Scales drawings are usually plotted at, and ten times each. */
const STEPS = [1, 2, 2.5, 3, 4, 5, 6]
/** Kept clear round a new layout's viewport, in millimetres. */
const MARGIN = 10

/** The smallest usual scale at least as large as `needed`. */
function usualScale(needed: number): number {
  for (let power = 0.01; ; power *= 10) {
    const found = STEPS.map((step) => step * power).find((scale) => scale >= needed * (1 - 1e-9))
    if (found !== undefined) return Number(found.toPrecision(6))
  }
}

const millimetresOf = (document: EditorDocument) => (document.units ? MILLIMETRES[document.units] : 25.4 / 96)

/** What the model covers, construction lines aside; null when it draws nothing. */
function modelBounds(document: EditorDocument) {
  return toSvgFragment(document.elements.filter((element) => !isConstructionLine(element)), { layers: document.layers, blocks: document.blocks }).bounds
}

/** The window a new sheet has: the paper with the margin kept clear. */
function fullWindow(sheet: Pick<Layout, 'paper' | 'landscape'>) {
  const { width, height } = paperSizeOf(sheet)
  return { x: MARGIN, y: MARGIN, width: width - MARGIN * 2, height: height - MARGIN * 2 }
}

/**
 * The layout on another paper. A sheet still as it was made, one window filling it, has the window sized to the new
 * paper, about the same point; where what it showed no longer fits at its scale, the scale goes up to a usual one that
 * holds it. Windows that were set otherwise are left alone.
 */
function onPaper(document: EditorDocument, layout: Layout, changes: Partial<Pick<Layout, 'paper' | 'landscape'>>): Layout {
  const next = { ...layout, ...changes }
  const [view, ...others] = layout.viewports
  const was = fullWindow(layout)
  if (!view || others.length > 0 || (['x', 'y', 'width', 'height'] as const).some((key) => Math.abs(view[key] - was[key]) > 1e-6)) return next
  const size = fullWindow(next)
  if (!(size.width > 0 && size.height > 0)) return next
  const unit = millimetresOf(document)
  const bounds = modelBounds(document)
  let scale = view.scale
  if (bounds) {
    // How far from the middle the part that was in sight reaches, each way, in the model.
    const reach = (from: number, length: number, center: number, paper: number) => {
      const half = (paper * view.scale) / unit / 2
      const [low, high] = [Math.max(from, center - half), Math.min(from + length, center + half)]
      return low <= high ? Math.max(Math.abs(low - center), Math.abs(high - center)) : 0
    }
    const needed = Math.max(
      (2 * reach(bounds.x, bounds.width, view.center.x, view.width) * unit) / size.width,
      (2 * reach(bounds.y, bounds.height, view.center.y, view.height) * unit) / size.height,
    )
    if (needed > scale * (1 + 1e-9)) scale = usualScale(needed)
  }
  return { ...next, viewports: [{ ...view, ...size, scale }] }
}

/** A new A3 sheet with one viewport that shows the whole model. */
function newLayout(document: EditorDocument, id: string, name: string): Layout {
  const size = fullWindow({ paper: 'A3', landscape: true })
  const bounds = modelBounds(document)
  const unit = millimetresOf(document)
  const needed = bounds ? Math.max((bounds.width * unit) / size.width, (bounds.height * unit) / size.height) : 0
  return {
    id,
    name,
    paper: 'A3',
    landscape: true,
    viewports: [{
      id: 'viewport-1',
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
    while (layouts.some((layout) => sameName(layout.name, `${labels['layout-default']}${number}`))) number += 1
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
            others={document.layouts!.filter((entry) => entry.id !== layout.id).map((entry) => entry.name)}
            label={labels['layout-name']}
            takenText={labels['layout-taken']}
            onName={(name) => change({ name })}
          />
          <label>
            {labels.paper}{' '}
            <select
              value={typeof layout.paper === 'string' ? layout.paper : ''}
              onChange={(event) => change(onPaper(document, layout, { paper: event.target.value as keyof typeof LAYOUT_PAPERS }))}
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
              <input type="checkbox" checked={layout.landscape} onChange={(event) => change(onPaper(document, layout, { landscape: event.target.checked }))} /> {labels.landscape}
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
