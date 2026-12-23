import type { Arc } from '../geometry/Arc'
import type { Vec2 } from '../geometry/Vec2'
import type { StrokeStyle } from '../model/EditorElement'

// What the R12 and the newer writer share.

export const UNIT_CODES = { none: 0, in: 1, ft: 2, mm: 4, cm: 5, m: 6 } as const
export const LINE_TYPES: Record<StrokeStyle, string> = { solid: 'CONTINUOUS', dashed: 'DASHED', dotted: 'DOTTED', dashdot: 'DASHDOT' }
/** The height of a capital letter as a share of the font size; DXF sizes text by it. */
export const CAP_HEIGHT = 0.72

export class Writer {
  private readonly lines: string[] = []

  pair(code: number, value: string | number): this {
    this.lines.push(String(code), typeof value === 'number' ? number(value) : value)
    return this
  }

  point(point: Vec2, code = 10): this {
    return this.pair(code, point.x).pair(code + 10, -point.y).pair(code + 20, 0)
  }

  /** The values written so far, without their codes. */
  values(): string[] {
    return this.lines.filter((_, index) => index % 2 === 1)
  }

  section(name: string, body: () => void): void {
    this.pair(0, 'SECTION').pair(2, name)
    body()
    this.pair(0, 'ENDSEC')
  }

  append(other: Writer): void {
    for (const line of other.lines) this.lines.push(line)
  }

  toString(): string {
    return `${this.lines.join('\r\n')}\r\n`
  }
}

export function number(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (Number.isInteger(value)) return String(value + 0)
  const rounded = value.toFixed(8).replace(/\.?0+$/, '')
  return rounded === '-0' ? '0' : rounded
}

/** One line of text: control characters would break the file's line structure. Beyond ASCII becomes `\U+XXXX`. */
export function text(value: string): string {
  return Array.from(value.replace(/[\u0000-\u001F\u007F]+/g, ' '), (char) => {
    const code = char.codePointAt(0)!
    if (code < 0x80) return char
    return code > 0xffff ? '?' : `\\U+${code.toString(16).toUpperCase().padStart(4, '0')}`
  }).join('')
}

/** The nearest AutoCAD colour index among 1 to 9. Black and white are both 7. */
export function colorIndex(color: string): number {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!match) return 7
  const hex = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join('') : match[1]
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16))
  const palette: [number, number, number, number][] = [
    [1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255], [5, 0, 0, 255], [6, 255, 0, 255],
    [7, 0, 0, 0], [7, 255, 255, 255], [8, 128, 128, 128], [9, 192, 192, 192],
  ]
  const distance = ([, x, y, z]: [number, number, number, number]) => (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2
  return palette.reduce((best, entry) => (distance(entry) < distance(best) ? entry : best))[0]
}


/** An arc as DXF says it: its centre, and the angles it runs between counterclockwise, measured the other way from the canvas. */
export function arcToAngles(arc: Arc): [Vec2, number, number] {
  const degrees = (radians: number) => (((-radians * 180) / Math.PI) % 360 + 360) % 360
  const from = arc.sweep < 0 ? arc.startAngle : arc.startAngle + arc.sweep
  return [arc.center, degrees(from), degrees(from - Math.abs(arc.sweep))]
}
