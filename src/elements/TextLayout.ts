import type { Vec2 } from '../geometry/Vec2'
import type { TextElement } from '../model/EditorElement'

/** From one baseline to the next, as a share of the font size: what AutoCAD's single line spacing comes to. */
const LINE_HEIGHT = 1.2
/** The top of a capital letter below the top of the box, as a share of the font size. */
export const CAP_TOP = 1 - 0.72

/** A rough width without a font to measure with: Hangul and other wide letters take an em, the rest less. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let ems = 0
  for (const char of text) ems += char.codePointAt(0)! >= 0x1100 ? 1 : 0.65
  return ems * fontSize
}

/** A letter's width in ems, near what common sans-serif fonts give it; lines are broken by these. */
function letterWidth(letter: string): number {
  if (letter.codePointAt(0)! >= 0x1100) return 1
  if (/[ !,.:;'`|ijlI()[\]]/.test(letter)) return 0.28
  if (/[frt\-{}"*]/.test(letter)) return 0.36
  if (/[MWm@%]/.test(letter)) return 0.86
  return /[A-Zw]/.test(letter) ? 0.68 : 0.54
}

function lineWidth(text: string, fontSize: number): number {
  let ems = 0
  for (const letter of text) ems += letterWidth(letter)
  return ems * fontSize
}

/** Whether a text is laid out in lines; else it is one line starting at its left, as texts always were. */
export function isTextBlock(element: Pick<TextElement, 'text' | 'wrapWidth' | 'lineSpacing' | 'align'>): boolean {
  return (
    element.text.includes('\n') || element.wrapWidth !== undefined || element.lineSpacing !== undefined ||
    (element.align !== undefined && element.align !== 'left')
  )
}

/**
 * The lines a text is shown in: broken where it says, and, with a width to keep to, between words. A word too long for a
 * line of its own is broken between letters.
 */
export function wrapText(text: string, fontSize: number, wrapWidth?: number): string[] {
  const paragraphs = text.split('\n')
  if (wrapWidth === undefined || !(wrapWidth > 0)) return paragraphs
  const fits = (line: string) => lineWidth(line, fontSize) <= wrapWidth * (1 + 1e-9)
  return paragraphs.flatMap((paragraph) => {
    const lines: string[] = []
    let line = ''
    for (const word of paragraph.split(' ')) {
      const joined = line === '' ? word : `${line} ${word}`
      if (fits(joined)) {
        line = joined
        continue
      }
      if (line !== '') lines.push(line)
      line = ''
      for (const letter of word) {
        if (line !== '' && !fits(line + letter)) {
          lines.push(line)
          line = ''
        }
        line += letter
      }
    }
    lines.push(line)
    return lines
  })
}

export interface TextLayout {
  lines: string[]
  /** From one baseline to the next; the first is at `fontSize` below the top of the box. */
  lineHeight: number
  /** Where each line is placed across the box, and by which of its ends. */
  x: number
  anchor: 'start' | 'middle' | 'end'
  width: number
  height: number
}

export function layoutText(element: Pick<TextElement, 'text' | 'wrapWidth' | 'lineSpacing' | 'align' | 'style'>): TextLayout {
  const { fontSize } = element.style
  const lines = wrapText(element.text, fontSize, element.wrapWidth)
  const lineHeight = fontSize * LINE_HEIGHT * (element.lineSpacing ?? 1)
  const width = element.wrapWidth ?? Math.max(fontSize, ...lines.map((line) => lineWidth(line, fontSize)))
  const align = element.align ?? 'left'
  return {
    lines,
    lineHeight,
    x: align === 'left' ? 0 : align === 'center' ? width / 2 : width,
    anchor: align === 'left' ? 'start' : align === 'center' ? 'middle' : 'end',
    width,
    height: fontSize * 1.3 + (lines.length - 1) * lineHeight,
  }
}

/** Where a box of this size and turn has to stand for a point of its own to be at a point of the canvas. */
export function placeByPoint(box: { width: number; height: number; rotation: number }, local: Vec2, at: Vec2): Vec2 {
  const radians = (box.rotation * Math.PI) / 180
  const dx = local.x - box.width / 2
  const dy = local.y - box.height / 2
  return {
    x: at.x - box.width / 2 - (dx * Math.cos(radians) - dy * Math.sin(radians)),
    y: at.y - box.height / 2 - (dx * Math.sin(radians) + dy * Math.cos(radians)),
  }
}

/** A text's box made to fit what it now says, its top left corner staying where it was. */
export function fitTextBox(element: TextElement): TextElement {
  const { fontSize } = element.style
  const size = isTextBlock(element)
    ? layoutText(element)
    : { width: Math.max(fontSize, Array.from(element.text).length * fontSize * 0.6), height: fontSize * 1.3 }
  const radians = (element.rotation * Math.PI) / 180
  const dx = -element.width / 2
  const dy = -element.height / 2
  const corner = {
    x: element.x + element.width / 2 + dx * Math.cos(radians) - dy * Math.sin(radians),
    y: element.y + element.height / 2 + dx * Math.sin(radians) + dy * Math.cos(radians),
  }
  const box = { width: size.width, height: size.height, rotation: element.rotation }
  return { ...element, ...placeByPoint(box, { x: 0, y: 0 }, corner), width: size.width, height: size.height }
}
