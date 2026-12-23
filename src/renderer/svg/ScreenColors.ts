/**
 * Colours on screen only. Like AutoCAD's colour 7, the drawing's "ink" turns with the background: black and the default
 * near-black become `--flowmat-ink`, and white fills become `--flowmat-paper`. Without those variables each keeps its own
 * colour. Documents and exports are not touched.
 */
const INK = new Set(['#000', '#000000', '#111827', 'black'])
const PAPER = new Set(['#fff', '#ffffff', 'white'])

export function screenColors<T extends Record<string, unknown>>(attrs: T): T {
  let changed: Record<string, unknown> | null = null
  for (const key of ['stroke', 'fill']) {
    const value = attrs[key]
    if (typeof value !== 'string') continue
    const color = value.trim().toLowerCase()
    const variable = INK.has(color) ? '--flowmat-ink' : key === 'fill' && PAPER.has(color) ? '--flowmat-paper' : null
    if (!variable) continue
    changed ??= { ...attrs }
    changed[key] = `var(${variable}, ${value})`
  }
  return (changed as T | null) ?? attrs
}
