/**
 * Colours on screen only. Like AutoCAD's colour 7, the drawing's "ink" turns with the background: black and the default
 * near-black become `--flowmat-ink`, and white fills become `--flowmat-paper`. Without those variables each keeps its own
 * colour. Once the background is known, line work that would be lost in it is changed too: on a dark one a grey of less
 * than 3:1 contrast becomes ink and a colour is made lighter, and on a light one a near-white becomes ink. Documents and
 * exports are not touched.
 */
const INK = new Set(['#000', '#000000', '#111827', 'black'])
const PAPER = new Set(['#fff', '#ffffff', 'white'])
const NAMED: Record<string, string> = { white: '#ffffff', black: '#000000', gray: '#808080', grey: '#808080', silver: '#c0c0c0' }

/** How far apart its channels may be for a colour to count as grey. */
const GREY = 0.16

type Rgb = [number, number, number]

export function parseColor(value: string): Rgb | null {
  const color = NAMED[value.trim().toLowerCase()] ?? value.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(color)?.[1]
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as Rgb
  }
  // As computed styles give it. A see-through background says nothing about what is behind.
  const parts = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(color)
  if (!parts || (parts[4] !== undefined && parseFloat(parts[4]) === 0)) return null
  return [Number(parts[1]), Number(parts[2]), Number(parts[3])]
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const share = channel / 255
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

/** The same hue, mixed towards white just far enough to stand out. */
function lighten(color: Rgb, background: Rgb): string {
  // Scaling the brightest channel up first keeps a dark colour saturated instead of washing it out.
  const scale = 255 / Math.max(...color)
  for (let step = 0; step <= 40; step += 1) {
    const share = step / 20
    const mixed = color.map((channel) =>
      share <= 1 ? channel * (1 + (scale - 1) * share) : channel * scale + (255 - channel * scale) * (share - 1),
    ) as Rgb
    const rounded = mixed.map(Math.round) as Rgb
    if (contrast(rounded, background) >= 3) return `#${rounded.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
  }
  return '#ffffff'
}

/** What a line colour that is lost in the background is drawn as; null when it shows well enough. */
function legible(value: string, background: Rgb): string | null {
  const color = parseColor(value)
  if (!color) return null
  const dark = luminance(background) < 0.18
  if (contrast(color, background) >= (dark ? 3 : 1.5)) return null
  const grey = (Math.max(...color) - Math.min(...color)) / 255 < GREY
  if (grey) return `var(--flowmat-ink, ${dark ? '#e5e7eb' : '#111827'})`
  return dark ? lighten(color, background) : null
}

export function screenColors<T extends Record<string, unknown>>(attrs: T, tag?: string, background?: string): T {
  let changed: Record<string, unknown> | null = null
  const behind = background === undefined ? null : parseColor(background)
  for (const key of ['stroke', 'fill']) {
    const value = attrs[key]
    if (typeof value !== 'string') continue
    const color = value.trim().toLowerCase()
    let drawn: string | null = null
    if (INK.has(color)) drawn = `var(--flowmat-ink, ${value})`
    else if (key === 'fill' && PAPER.has(color)) drawn = `var(--flowmat-paper, ${value})`
    // Lines, text and arrowheads; an area's fill stays. White text on a light page usually sits on a dark box.
    else if (behind && (key === 'stroke' || tag === 'text' || attrs.stroke === undefined)) {
      drawn = tag === 'text' && luminance(behind) >= 0.18 ? null : legible(color, behind)
    }
    if (drawn === null) continue
    changed ??= { ...attrs }
    changed[key] = drawn
  }
  return (changed as T | null) ?? attrs
}
