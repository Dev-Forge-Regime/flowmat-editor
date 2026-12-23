import { useEffect, useState } from 'react'
import { parseLength } from '../input/PointInput'
import type { LengthUnit } from '../model/EditorDocument'
import type { Hatch } from '../model/EditorElement'

export type HatchLabel = 'hatch' | 'hatch-pattern' | 'hatch-lines' | 'hatch-cross' | 'hatch-angle' | 'hatch-spacing' | 'hatch-color' | 'hatch-own-color' | 'apply-hatch' | 'remove-hatch'

/**
 * The hatching of the chosen shapes: it starts from what the first of them has. The angle is typed as other angles are,
 * counterclockwise, and the colour follows the outline unless one is picked.
 */
export function HatchFields({ hatch, spacing: usual, stroke, units, text, onApply, onSettings }: {
  hatch: Hatch | undefined
  /** The spacing when none is typed. */
  spacing: number
  stroke: string
  units?: LengthUnit
  text: Record<HatchLabel, string>
  /** Puts the hatching on the chosen shapes, or takes it off; left out, the fields only say what to hatch with. */
  onApply?: (hatch: Hatch | null) => void
  /** Told what the fields say whenever that is a usable hatch. */
  onSettings?: (hatch: Hatch) => void
}) {
  const [pattern, setPattern] = useState<Hatch['pattern']>(hatch?.pattern ?? 'lines')
  const [angle, setAngle] = useState(String(hatch ? -hatch.angle + 0 : 45))
  const [spacing, setSpacing] = useState(hatch ? String(Number(hatch.spacing.toFixed(4))) : '')
  const [color, setColor] = useState(hatch?.color ?? null)

  /** What the fields say, or null while a number is not usable. */
  function said(): Hatch | null {
    const degrees = parseLength(angle)
    const apart = spacing.trim() === '' ? usual : parseLength(spacing, units)
    if (degrees === null || apart === null || !(apart > 0)) return null
    return { pattern, angle: -degrees + 0, spacing: apart, ...(color === null ? null : { color }) }
  }
  const settings = said()
  const key = JSON.stringify(settings)
  useEffect(() => {
    if (settings) onSettings?.(settings)
    // Told once for each thing the fields come to say.
  }, [key])

  const shown = /^#[0-9a-f]{6}$/i.test(color ?? stroke) ? (color ?? stroke) : '#111827'
  return (
    <span role="group" aria-label={text.hatch} className="flowmat-drafting-group flowmat-drafting-hatch">
      <label>
        {text['hatch-pattern']}{' '}
        <select value={pattern} onChange={(event) => setPattern(event.target.value as Hatch['pattern'])}>
          <option value="lines">{text['hatch-lines']}</option>
          <option value="cross">{text['hatch-cross']}</option>
        </select>
      </label>
      <label>
        {text['hatch-angle']} <input size={4} value={angle} onChange={(event) => setAngle(event.target.value)} />
      </label>
      <label>
        {text['hatch-spacing']}{' '}
        <input size={6} value={spacing} placeholder={String(Number(usual.toFixed(4)))} onChange={(event) => setSpacing(event.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={color === null} onChange={(event) => setColor(event.target.checked ? null : shown)} />
        {text['hatch-own-color']}
      </label>
      {color !== null && (
        <label>
          {text['hatch-color']} <input type="color" value={shown} onChange={(event) => setColor(event.target.value)} />
        </label>
      )}
      {onApply && (
        <>
          <button type="button" onClick={() => settings && onApply(settings)}>{text['apply-hatch']}</button>
          <button type="button" onClick={() => onApply(null)} disabled={!hatch}>{text['remove-hatch']}</button>
        </>
      )}
    </span>
  )
}
