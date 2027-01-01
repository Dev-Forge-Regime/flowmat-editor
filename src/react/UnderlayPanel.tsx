import type { ImageElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'

export type UnderlayLabel =
  | 'underlay' | 'underlay-add' | 'underlay-replace' | 'underlay-dim' | 'underlay-lock' | 'underlay-scale' | 'underlay-remove'
  | 'underlay-none' | 'underlay-unseen' | 'underlay-layer-locked'

/** Only these are taken: no SVG, which could carry more than a picture, and no PDF yet. */
const TAKEN = 'image/png,image/jpeg'

/** How strongly an underlay may be set to show, in percent. */
const STRENGTHS = [100, 75, 50, 35, 20]

function FileButton({ label, onFile }: { label: string; onFile: (file: File) => void }) {
  return (
    <label>
      {label}{' '}
      <input
        type="file"
        accept={TAKEN}
        onChange={(event) => {
          const file = event.target.files?.[0]
          // Cleared, so that the same file can be chosen again.
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
    </label>
  )
}

/** The drawing's underlays: put one in, dim or lock it, fit its scale, take it out. Locked ones are reached here. */
export function UnderlayPanel({ underlays, labels, readOnly, scaling, layerLocked, seen, onAdd, onReplace, onChange, onScale, onRemove }: {
  underlays: readonly ImageElement[]
  labels: Record<UnderlayLabel, string>
  readOnly: boolean
  /** The underlay whose scale is being fitted. */
  scaling: ElementId | null
  layerLocked: (element: ImageElement) => boolean
  /** Whether the picture itself is shown. */
  seen: (element: ImageElement) => boolean
  /** Left out where no underlay can be put in. */
  onAdd?: (file: File) => void
  onReplace?: (id: ElementId, file: File) => void
  onChange: (id: ElementId, changes: { opacity?: number; locked?: boolean }) => void
  onScale: (id: ElementId) => void
  onRemove: (id: ElementId) => void
}) {
  return (
    <fieldset className="flowmat-drafting-underlays">
      <legend>{labels.underlay}</legend>
      {!readOnly && onAdd && <FileButton label={labels['underlay-add']} onFile={onAdd} />}
      {underlays.length === 0 && <span role="note">{labels['underlay-none']}</span>}
      <ul>
        {underlays.map((element) => {
          const held = layerLocked(element)
          const strength = Math.round(element.opacity * 100)
          return (
            <li key={element.id} data-underlay={element.id}>
              <strong>{element.source.name}</strong>
              {!seen(element) && <span role="note">{labels['underlay-unseen']}</span>}
              {held && <span role="note">{labels['underlay-layer-locked']}</span>}
              {!readOnly && !held && (
                <>
                  <label>
                    {labels['underlay-dim']}{' '}
                    <select value={strength} disabled={element.locked} onChange={(event) => onChange(element.id, { opacity: Number(event.target.value) / 100 })}>
                      {[...new Set([...STRENGTHS, strength])].sort((a, b) => b - a).map((value) => (
                        <option key={value} value={value}>{`${value}%`}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input type="checkbox" checked={element.locked} onChange={(event) => onChange(element.id, { locked: event.target.checked })} />{' '}
                    {labels['underlay-lock']}
                  </label>
                  <button type="button" aria-pressed={scaling === element.id} disabled={element.locked} onClick={() => onScale(element.id)}>
                    {labels['underlay-scale']}
                  </button>
                  <button type="button" disabled={element.locked} onClick={() => onRemove(element.id)}>{labels['underlay-remove']}</button>
                  {onReplace && !element.locked && <FileButton label={labels['underlay-replace']} onFile={(file) => onReplace(element.id, file)} />}
                </>
              )}
            </li>
          )
        })}
      </ul>
    </fieldset>
  )
}
