import { useState } from 'react'
import { parseLength } from '../input/PointInput'
import {
  applyDimensionStyle,
  removeDimensionStyle,
  saveDimensionStyle,
  type DimensionStyleDefinition,
} from '../model/DimensionStyles'
import type { EditorDocument } from '../model/EditorDocument'
import type { ElementId } from '../model/ElementId'
import { usePanel } from './FindPanel'

const LENGTHS = ['textHeight', 'arrowSize', 'extensionOffset', 'extensionBeyond', 'textGap', 'baselineSpacing', 'precision'] as const
const WORDING = ['factor', 'prefix', 'suffix'] as const
const TOLERANCE = ['upper', 'lower', 'tolerance-precision'] as const
/** Characters of a prefix and a suffix together. */
const MOST_WORDING = 80
const HEADS = ['arrow', 'tick', 'dot', 'none'] as const

export type DimensionStyleLabel =
  | 'dimstyle' | 'dimstyle-style' | 'dimstyle-new' | 'dimstyle-name' | 'dimstyle-arrow' | 'dimstyle-color' | 'dimstyle-text-color'
  | 'dimstyle-save' | 'dimstyle-apply' | 'dimstyle-delete' | 'dimstyle-changes' | 'dimstyle-refused'
  | `dimstyle-${(typeof LENGTHS)[number]}`
  | `head-${(typeof HEADS)[number]}`
  | `dimstyle-${(typeof WORDING)[number]}`
  | `dimstyle-${(typeof TOLERANCE)[number]}` | 'dimstyle-limits'

type Draft = Record<(typeof LENGTHS)[number] | (typeof WORDING)[number] | (typeof TOLERANCE)[number] | 'limits' | 'name' | 'arrow' | 'color' | 'textColor', string>

const draftOf = (style: DimensionStyleDefinition | undefined): Draft => ({
  name: style?.name ?? '',
  textHeight: String(style?.textHeight ?? 2.5),
  arrowSize: String(style?.arrowSize ?? ''),
  arrow: style?.arrow ?? '',
  extensionOffset: String(style?.extensionOffset ?? ''),
  extensionBeyond: String(style?.extensionBeyond ?? ''),
  textGap: String(style?.textGap ?? ''),
  baselineSpacing: String(style?.baselineSpacing ?? ''),
  precision: String(style?.precision ?? ''),
  factor: String(style?.factor ?? ''),
  prefix: style?.prefix ?? '',
  suffix: style?.suffix ?? '',
  upper: String(style?.tolerance?.upper ?? ''),
  lower: String(style?.tolerance?.lower ?? ''),
  'tolerance-precision': String(style?.tolerance?.precision ?? ''),
  limits: style?.tolerance?.limits ? 'on' : '',
  color: style?.color ?? '',
  textColor: style?.textColor ?? '',
})

/** The draft as a style, or null where a field cannot be read. An empty field says nothing. */
function styleOf(draft: Draft, id: string): DimensionStyleDefinition | null {
  const made: Record<string, unknown> = { id, name: draft.name.trim() }
  for (const key of LENGTHS) {
    if (draft[key].trim() === '') continue
    const value = parseLength(draft[key])
    if (value === null || value < 0) return null
    made[key] = key === 'precision' ? Math.min(8, Math.round(value)) : value
  }
  if (draft.factor.trim() !== '') {
    const factor = Number(draft.factor)
    if (!(factor > 0 && Number.isFinite(factor))) return null
    // Times 1 says nothing, and is not worth the newer document version.
    if (factor !== 1) made.factor = factor
  }
  // One difference alone is both.
  if (draft.upper.trim() !== '' || draft.lower.trim() !== '') {
    const [upper, lower] = [parseLength(draft.upper.trim() || draft.lower), parseLength(draft.lower.trim() || draft.upper)]
    const places = draft['tolerance-precision'].trim() === '' ? undefined : parseLength(draft['tolerance-precision'])
    if (upper === null || lower === null || upper < 0 || lower < 0 || places === null || (places !== undefined && places < 0)) return null
    made.tolerance = {
      upper,
      lower,
      ...(draft.limits ? { limits: true } : null),
      ...(places === undefined ? null : { precision: Math.min(8, Math.round(places)) }),
    }
  }
  // DXF holds the two in one string of 255 bytes.
  if (draft.prefix.length + draft.suffix.length > MOST_WORDING) return null
  // As typed: a space before a unit is meant.
  for (const key of ['prefix', 'suffix'] as const) if (draft[key] !== '') made[key] = draft[key]
  for (const key of ['arrow', 'color', 'textColor'] as const) if (draft[key].trim() !== '') made[key] = draft[key].trim()
  const style = made as unknown as DimensionStyleDefinition
  return style.name && style.textHeight > 0 ? style : null
}

/** DIMSTYLE: the styles of the drawing, what each says, and the one new dimensions are drawn in. */
export function DimensionStylePanel({ document, current, onCurrent, selected, labels, readOnly, onChange, onClose }: {
  document: EditorDocument
  current: string | null
  onCurrent: (id: string | null) => void
  selected: readonly ElementId[]
  labels: Record<DimensionStyleLabel, string>
  readOnly?: boolean
  onChange: (next: EditorDocument) => void
  onClose: () => void
}) {
  const panel = usePanel(true, onClose)
  const styles = document.dimensionStyles ?? []
  const chosen = styles.find((style) => style.id === current)
  const [draft, setDraft] = useState(() => draftOf(chosen))
  // Another style chosen, or this one changed from elsewhere (undo), brings its fields.
  const shown = JSON.stringify(chosen ?? null)
  const [seen, setSeen] = useState(shown)
  if (seen !== shown) {
    setSeen(shown)
    setDraft(draftOf(chosen))
  }

  let id = chosen?.id
  if (!id) for (let n = 1; !id; n++) if (!styles.some((style) => style.id === `dimstyle-${n}`)) id = `dimstyle-${n}`
  const made = styleOf(draft, id)
  const taken = made && styles.some((style) => style.id !== made.id && style.name === made.name)
  const saved = made && !taken ? saveDimensionStyle(document, made) : null
  const field = (key: keyof Draft, label: string) => (
    <label key={key}>
      {label} <input size={key === 'name' ? 14 : 6} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
    </label>
  )

  return (
    <fieldset className="flowmat-drafting-find" {...panel}>
      <legend>{labels.dimstyle}</legend>
      <label>
        {labels['dimstyle-style']}{' '}
        <select value={chosen?.id ?? ''} onChange={(event) => onCurrent(event.target.value || null)}>
          <option value="">{labels['dimstyle-new']}</option>
          {styles.map((style) => (
            <option key={style.id} value={style.id}>{style.name}</option>
          ))}
        </select>
      </label>
      {!readOnly && (
        <>
          {field('name', labels['dimstyle-name'])}
          {LENGTHS.map((key) => field(key, labels[`dimstyle-${key}`]))}
          {WORDING.map((key) => field(key, labels[`dimstyle-${key}`]))}
          {TOLERANCE.map((key) => field(key, labels[`dimstyle-${key}`]))}
          <label>
            <input type="checkbox" checked={draft.limits === 'on'} onChange={(event) => setDraft({ ...draft, limits: event.target.checked ? 'on' : '' })} />{' '}
            {labels['dimstyle-limits']}
          </label>
          <label>
            {labels['dimstyle-arrow']}{' '}
            <select value={draft.arrow} onChange={(event) => setDraft({ ...draft, arrow: event.target.value })}>
              <option value="" />
              {HEADS.map((head) => (
                <option key={head} value={head}>{labels[`head-${head}`]}</option>
              ))}
            </select>
          </label>
          {field('color', labels['dimstyle-color'])}
          {field('textColor', labels['dimstyle-text-color'])}
          {/* How many would change is said before they do. */}
          <span role="status">
            {!saved ? labels['dimstyle-refused'] : chosen ? labels['dimstyle-changes'].replace('{count}', String(saved.changed)) : ''}
          </span>
          <button
            type="button"
            disabled={!saved}
            onClick={() => {
              onChange(saved!.document)
              onCurrent(made!.id)
            }}
          >
            {labels['dimstyle-save']}
          </button>
          <button
            type="button"
            disabled={!chosen || selected.length === 0}
            onClick={() => onChange(applyDimensionStyle(document, selected, chosen!.id))}
          >
            {labels['dimstyle-apply']}
          </button>
          <button
            type="button"
            disabled={!chosen}
            onClick={() => {
              onChange(removeDimensionStyle(document, chosen!.id))
              onCurrent(null)
            }}
          >
            {labels['dimstyle-delete']}
          </button>
        </>
      )}
    </fieldset>
  )
}
