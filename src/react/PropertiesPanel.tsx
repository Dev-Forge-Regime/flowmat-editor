import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { PROPERTY_KEYS, propertiesOf, setProperty, SIZES, type PropertyKey } from '../edit/Properties'
import { parseLength } from '../input/PointInput'
import type { EditorDocument } from '../model/EditorDocument'
import type { EditorElement } from '../model/EditorElement'
import { applyLayers, setElementLayer } from '../model/EditorLayer'
import type { ElementId } from '../model/ElementId'
import { usePanel } from './FindPanel'

export type PropertiesLabel =
  | 'properties' | 'prop-none' | 'prop-count' | 'prop-several' | 'prop-locked' | 'prop-layer' | 'prop-no-layer'
  | 'prop-color' | 'prop-bylayer' | 'prop-not-number' | 'prop-not-positive' | 'prop-not-colour' | `prop-${PropertyKey}`

const COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%/]+\)|var\(--[\w-]+(,[^()]*)?\))$/i

const coloured = (element: EditorElement) => element.type !== 'group' && element.type !== 'insert'
/** The colour the element says of its own; '' where its layer says it. */
function colorOf(element: EditorElement): string {
  if (!coloured(element) || element.byLayer?.color) return ''
  const style = element.style as { stroke?: string; color?: string }
  return (element.type === 'text' ? style.color : style.stroke) ?? ''
}
function inColor(element: EditorElement, color: string): EditorElement {
  if (!coloured(element)) return element
  const style =
    element.type === 'text'
      ? { ...element.style, color }
      : // What letters takes the colour with what draws.
        { ...element.style, stroke: color, ...('color' in element.style ? { color } : null) }
  const next = { ...element, style } as EditorElement
  if (!next.byLayer?.color) return next
  const { color: _, ...rest } = next.byLayer
  return { ...next, byLayer: rest }
}

/** Commas that set off thousands, as in 1,000.5. */
const THOUSANDS = /^[+-]?\d{1,3}(,\d{3})+(\.\d*)?(?!\d)/

/** A value to be typed over; taken on Enter or on leaving, and only when it was changed. */
function Field({ label, value, several, disabled, onValue }: {
  label: string
  /** What all the chosen say; null where they differ. */
  value: string | null
  several: string
  disabled?: boolean
  /** Null when taken; else why not, to be said beside the field with what was typed left in it. */
  onValue: (typed: string) => string | null
}) {
  const said = value ?? ''
  const [typed, setTyped] = useState(said)
  // Changed from elsewhere, the field says the new value; it stays the same field, so the focus stays on it.
  const [seen, setSeen] = useState(said)
  const [refused, setRefused] = useState<string | null>(null)
  const reason = useId()
  if (seen !== said) {
    setSeen(said)
    setTyped(said)
    setRefused(null)
  }
  const submit = () => {
    const next = typed.trim()
    const why = next !== '' && next !== said ? onValue(next) : null
    setRefused(why)
    // What is kept may not be what was typed: the field says the drawing's value, the new one when it comes.
    if (why === null) setTyped(said)
  }
  return (
    <span>
      <label>
        {label}{' '}
        <input
          size={9}
          value={typed}
          placeholder={value === null ? several : undefined}
          disabled={disabled}
          data-settled={typed === said || undefined}
          aria-invalid={refused !== null || undefined}
          aria-describedby={refused !== null ? reason : undefined}
          onChange={(event) => {
            setTyped(event.target.value)
            setRefused(null)
          }}
          onBlur={submit}
          onKeyDown={(event) => event.key === 'Enter' && submit()}
        />
      </label>
      {/* Beside the label, not in it, so that the field keeps its name. */}
      {refused !== null && <span role="alert" id={reason}> {refused}</span>}
    </span>
  )
}

const shown = (value: number) => String(Number(value.toFixed(4)) + 0)
/** What all say alike, or null where they differ. */
const common = (values: readonly string[]) => (values.every((value) => value === values[0]) ? values[0] : null)

/** PROPERTIES: what the chosen elements share, to be read and typed over. */
export function PropertiesPanel({ document, selected, labels, readOnly, autoFocus, onChange, onClose }: {
  document: EditorDocument
  selected: readonly ElementId[]
  labels: Record<PropertiesLabel, string>
  readOnly?: boolean
  autoFocus?: boolean
  onChange: (next: EditorDocument) => void
  onClose: () => void
}) {
  const panel = usePanel(autoFocus, onClose)
  const chosenIds = new Set(selected)
  const applied = applyLayers(document.elements, document.layers)
  const open = new Set(applied.filter((element) => chosenIds.has(element.id) && !element.locked).map((element) => element.id))
  const chosen = document.elements.filter((element) => chosenIds.has(element.id))
  const fixed = readOnly || open.size === 0

  // The canvas keeps the focus where it is as it is pressed: a field is left first, so that what was typed goes to
  // what was chosen as it was typed, and not to what the press chooses.
  useEffect(() => {
    const leave = (event: Event) => {
      const active = window.document.activeElement as HTMLElement | null
      if (active && panel.ref.current?.contains(active) && !panel.ref.current.contains(event.target as Node)) active.blur()
    }
    window.document.addEventListener('pointerdown', leave, true)
    return () => window.document.removeEventListener('pointerdown', leave, true)
  }, [])

  // Fields that go, with an undo or another choice, would take the keyboard out of the editor with them.
  const held = useRef(false)
  useLayoutEffect(() => {
    const active = window.document.activeElement
    if (held.current && (!active || active === window.document.body)) panel.ref.current?.focus()
  })

  const change = (edit: (element: EditorElement) => EditorElement | null) => {
    let changed = false
    const elements = document.elements.map((element) => {
      const next = open.has(element.id) ? edit(element) : null
      if (!next || next === element) return element
      changed = true
      return next
    })
    if (changed) onChange({ ...document, elements })
  }

  const read = chosen.map((element) => propertiesOf(element, document.blocks))
  const fields: ReactNode[] = PROPERTY_KEYS.filter((key) => read.length > 0 && read.every((found) => found.has(key))).map((key) => (
    <Field
      key={key}
      label={labels[`prop-${key}`]}
      value={common(read.map((found) => shown(found.get(key)!.value)))}
      several={labels['prop-several']}
      disabled={fixed || !read.every((found) => found.get(key)!.editable)}
      onValue={(typed) => {
        const plain = THOUSANDS.test(typed) ? typed.replace(THOUSANDS, (grouped) => grouped.replace(/,/g, '')) : typed
        // A length may carry its unit, as typed points do; angles, turns and scales are plain numbers.
        const lengthless = key === 'angle' || key === 'rotation' || key === 'scale' || key === 'area'
        const value = parseLength(plain, lengthless ? undefined : document.units)
        if (value === null) return labels['prop-not-number']
        if (SIZES.has(key) && !(value > 0)) return labels['prop-not-positive']
        change((element) => setProperty(element, key, value, document.blocks))
        return null
      }}
    />
  ))
  const layer = common(chosen.map((element) => element.layerId ?? ''))
  const colors = chosen.filter(coloured)
  const color = common(colors.map(colorOf))

  return (
    <fieldset
      className="flowmat-drafting-find"
      {...panel}
      tabIndex={-1}
      onFocus={() => (held.current = true)}
      onBlur={(event) => {
        // Gone to something else; a field that is taken away says nothing.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) held.current = false
      }}
    >
      <legend>{labels.properties}</legend>
      {chosen.length === 0 ? (
        <span>{labels['prop-none']}</span>
      ) : (
        // Made anew for another choice, so that what was being typed does not go to it.
        <div key={selected.join()} className="flowmat-drafting-properties">
          {chosen.length > 1 && <span>{labels['prop-count'].replace('{count}', String(chosen.length))}</span>}
          {!readOnly && open.size === 0 && <span role="note">{labels['prop-locked']}</span>}
          {(document.layers?.length ?? 0) > 0 && (
            <label>
              {labels['prop-layer']}{' '}
              <select
                value={layer ?? '\n'}
                disabled={fixed}
                onChange={(event) => {
                  const next = setElementLayer(document, [...open], event.target.value || null)
                  if (next !== document) onChange(next)
                }}
              >
                {layer === null && <option value={'\n'} disabled>{labels['prop-several']}</option>}
                <option value="">{labels['prop-no-layer']}</option>
                {document.layers!.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.name}</option>
                ))}
              </select>
            </label>
          )}
          {colors.length === chosen.length && (
            <Field
              label={labels['prop-color']}
              // Where the layer gives the colour, the field says so and takes another.
              value={color === '' ? labels['prop-bylayer'] : color}
              several={labels['prop-several']}
              disabled={fixed}
              onValue={(typed) => {
                if (!COLOR.test(typed)) return labels['prop-not-colour']
                change((element) => inColor(element, typed))
                return null
              }}
            />
          )}
          {fields}
        </div>
      )}
    </fieldset>
  )
}
