import type { EditorDocument } from '../model/EditorDocument'
import type { StrokeStyle } from '../model/EditorElement'
import { addLayer, createLayer, removeLayer, updateLayer, type EditorLayer } from '../model/EditorLayer'

const DEFAULT_LAYER_LABELS = {
  layers: 'Layers',
  'add-layer': 'Add layer',
  /** The name a new layer gets; `{number}` is filled in. */
  'new-layer': 'Layer {number}',
  'no-layer': 'No layer',
  current: 'Current',
  name: 'Name',
  color: 'Colour',
  'line-type': 'Line type',
  'line-weight': 'Line width (mm)',
  visible: 'Visible',
  locked: 'Locked',
  remove: 'Remove',
  solid: 'Solid',
  dashed: 'Dashed',
  dotted: 'Dotted',
  dashdot: 'Dash-dot',
  'default-weight': 'Default',
}

export type LayerLabels = typeof DEFAULT_LAYER_LABELS

/** Common pen widths in millimetres. */
export const LINE_WEIGHTS = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2]
const LINE_TYPES: readonly StrokeStyle[] = ['solid', 'dashed', 'dotted', 'dashdot']

export interface LayerPanelProps {
  document: EditorDocument
  onChange: (document: EditorDocument) => void
  /** The layer new elements go on. */
  current: string | null
  onCurrentChange: (id: string | null) => void
  labels?: Partial<LayerLabels>
  /** Layers can be shown and hidden, and nothing else. */
  readOnly?: boolean
}

/** The document's layers: add, name, look, visibility, lock, and which one is drawn on. */
export function LayerPanel({ document, onChange, current, onCurrentChange, labels, readOnly }: LayerPanelProps) {
  const text = { ...DEFAULT_LAYER_LABELS, ...labels }
  const layers = document.layers ?? []

  function add() {
    const taken = new Set(layers.map((layer) => layer.id))
    let number = 1
    while (taken.has(`layer-${number}`)) number += 1
    const layer = createLayer({ id: `layer-${number}`, name: text['new-layer'].replace('{number}', String(number)), color: '#111827' })
    onChange(addLayer(document, layer))
    onCurrentChange(layer.id)
  }

  const change = (layer: EditorLayer, changes: Partial<Omit<EditorLayer, 'id'>>) =>
    onChange(updateLayer(document, layer.id, changes))

  /** A name is taken when the field is left or Enter is pressed, so that undo goes back a whole name. */
  function rename(layer: EditorLayer, input: HTMLInputElement) {
    const name = input.value.trim()
    if (name && name !== layer.name) change(layer, { name })
    else input.value = layer.name
  }

  return (
    <fieldset className="flowmat-drafting-layers">
      <legend>{text.layers}</legend>
      {!readOnly && (
        <>
          <button type="button" onClick={add}>{text['add-layer']}</button>
          <label>
            <input type="radio" checked={current === null} onChange={() => onCurrentChange(null)} />
            {text['no-layer']}
          </label>
        </>
      )}
      <table>
        <thead>
          <tr>
            {(['current', 'name', 'color', 'line-type', 'line-weight', 'visible', 'locked'] as const).map((column) => (
              <th key={column} scope="col">{text[column]}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {layers.map((layer) => (
            <tr key={layer.id}>
              <td>
                <input
                  type="radio"
                  aria-label={`${text.current}: ${layer.name}`}
                  disabled={readOnly}
                  checked={current === layer.id}
                  onChange={() => onCurrentChange(layer.id)}
                />
              </td>
              <td>
                <input
                  // Undo changes the name from outside, so the field is made anew for each name.
                  key={layer.name}
                  aria-label={`${text.name}: ${layer.name}`}
                  disabled={readOnly}
                  defaultValue={layer.name}
                  size={12}
                  onBlur={(event) => rename(layer, event.currentTarget)}
                  onKeyDown={(event) => event.key === 'Enter' && rename(layer, event.currentTarget)}
                />
              </td>
              <td>
                <input
                  type="color"
                  aria-label={`${text.color}: ${layer.name}`}
                  disabled={readOnly}
                  value={/^#[0-9a-f]{6}$/i.test(layer.color ?? '') ? layer.color : '#111827'}
                  onChange={(event) => change(layer, { color: event.target.value })}
                />
              </td>
              <td>
                <select
                  aria-label={`${text['line-type']}: ${layer.name}`}
                  disabled={readOnly}
                  value={layer.lineType ?? 'solid'}
                  onChange={(event) => change(layer, { lineType: event.target.value as StrokeStyle })}
                >
                  {LINE_TYPES.map((type) => (
                    <option key={type} value={type}>{text[type]}</option>
                  ))}
                </select>
              </td>
              <td>
                <select
                  aria-label={`${text['line-weight']}: ${layer.name}`}
                  disabled={readOnly}
                  value={layer.lineWeight ?? ''}
                  onChange={(event) =>
                    change(layer, { lineWeight: event.target.value === '' ? undefined : Number(event.target.value) })
                  }
                >
                  <option value="">{text['default-weight']}</option>
                  {[...new Set([...LINE_WEIGHTS, ...(layer.lineWeight === undefined ? [] : [layer.lineWeight])])].map(
                    (weight) => (
                      <option key={weight} value={weight}>{weight}</option>
                    ),
                  )}
                </select>
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${text.visible}: ${layer.name}`}
                  checked={layer.visible}
                  onChange={(event) => change(layer, { visible: event.target.checked })}
                />
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${text.locked}: ${layer.name}`}
                  disabled={readOnly}
                  checked={layer.locked}
                  onChange={(event) => change(layer, { locked: event.target.checked })}
                />
              </td>
              <td>
                <button
                  type="button"
                  disabled={readOnly}
                  aria-label={`${text.remove}: ${layer.name}`}
                  onClick={() => {
                    onChange(removeLayer(document, layer.id))
                    if (current === layer.id) onCurrentChange(null)
                  }}
                >
                  {text.remove}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </fieldset>
  )
}
