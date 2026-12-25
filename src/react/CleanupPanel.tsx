import { useMemo, useState } from 'react'
import { parseLength } from '../input/PointInput'
import { findOverkill, findUnused, purge, type Overkill } from '../model/Cleanup'
import type { EditorDocument } from '../model/EditorDocument'
import type { ElementId } from '../model/ElementId'
import { usePanel } from './FindPanel'

export type CleanupLabel =
  | 'overkill' | 'overkill-tolerance' | 'overkill-touching' | 'overkill-selected' | 'overkill-found' | 'overkill-show' | 'overkill-apply'
  | 'purge' | 'purge-layers' | 'purge-blocks' | 'purge-styles' | 'purge-none' | 'purge-apply'

/** OVERKILL: what would go is said, and can be shown, before anything is done. */
export function OverkillPanel({ document, selected, labels, onShow, onApply, onClose, onDone }: {
  document: EditorDocument
  /** What is chosen now; with any, only these are looked through. */
  selected: readonly ElementId[]
  labels: Record<CleanupLabel, string>
  onShow: (ids: ElementId[]) => void
  onApply: (result: Overkill) => void
  onClose: () => void
  onDone: () => void
}) {
  const panel = usePanel(true, onClose)
  const [tolerance, setTolerance] = useState('')
  const [joinTouching, setJoinTouching] = useState(false)
  // Kept from when the panel was opened or last applied, so that showing what goes does not narrow what is looked at.
  const [only, setOnly] = useState(() => (selected.length > 1 ? [...selected] : null))
  // Looking through a large drawing takes a while: only when the drawing or what is asked for changes.
  const found = useMemo(
    () => findOverkill(document, { tolerance: parseLength(tolerance, document.units) ?? undefined, joinTouching, ...(only ? { ids: only } : null) }),
    [document, tolerance, joinTouching, only],
  )
  const going = [...found.duplicates, ...found.empty, ...found.merged]
  return (
    <fieldset className="flowmat-drafting-find" {...panel}>
      <legend>{labels.overkill}</legend>
      <label>
        {labels['overkill-tolerance']} <input size={6} value={tolerance} onChange={(event) => setTolerance(event.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={joinTouching} onChange={(event) => setJoinTouching(event.target.checked)} /> {labels['overkill-touching']}
      </label>
      {only && (
        <label>
          <input type="checkbox" checked onChange={() => setOnly(null)} /> {labels['overkill-selected'].replace('{count}', String(only.length))}
        </label>
      )}
      <span role="status">
        {labels['overkill-found']
          .replace('{duplicates}', String(found.duplicates.length))
          .replace('{empty}', String(found.empty.length))
          .replace('{merged}', String(found.merged.length))}
      </span>
      <button type="button" disabled={going.length === 0} onClick={() => onShow(going)}>{labels['overkill-show']}</button>
      <button type="button" disabled={going.length === 0} onClick={() => {
          onApply(found)
          onDone()
        }}>{labels['overkill-apply']}</button>
    </fieldset>
  )
}

/** PURGE: the unused layers and blocks by name, then taken out together. */
export function PurgePanel({ document, currentLayer, currentStyle, labels, onApply, onClose, onDone }: {
  document: EditorDocument
  currentLayer: string | null
  currentStyle: string | null
  labels: Record<CleanupLabel, string>
  onApply: (next: EditorDocument) => void
  onClose: () => void
  onDone: () => void
}) {
  const panel = usePanel(true, onClose)
  const { layers, blocks, styles } = findUnused(document, currentLayer, currentStyle)
  const nothing = layers.length === 0 && blocks.length === 0 && styles.length === 0
  return (
    <fieldset className="flowmat-drafting-find" {...panel}>
      <legend>{labels.purge}</legend>
      <span role="status">
        {nothing && labels['purge-none']}
        {layers.length > 0 && `${labels['purge-layers']}: ${layers.map((layer) => layer.name).join(', ')}. `}
        {blocks.length > 0 && `${labels['purge-blocks']}: ${blocks.map((block) => block.name).join(', ')}. `}
        {styles.length > 0 && `${labels['purge-styles']}: ${styles.map((style) => style.name).join(', ')}.`}
      </span>
      <button type="button" disabled={nothing} onClick={() => {
          onApply(purge(document, currentLayer, currentStyle))
          onDone()
        }}>{labels['purge-apply']}</button>
    </fieldset>
  )
}
