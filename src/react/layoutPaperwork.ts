import { createRectangleElement } from '../elements/RectangleElement'
import { createLineElement } from '../elements/LineElement'
import { fitTextBox } from '../elements/TextLayout'
import { createTextElement } from '../elements/TextElement'
import type { EditorElement, TextElement } from '../model/EditorElement'
import { toElementId } from '../model/ElementId'
import { paperSizeOf, type Layout } from '../model/Layout'
import { freshId } from './layoutWindows'

/** The rows of a title block, top down. */
export const TITLE_ROWS = ['title', 'number', 'drawn', 'date', 'scale'] as const
export type TitleRow = (typeof TITLE_ROWS)[number]

const MARGIN = 10
const WIDTH = 180
const ROW = 7
const NAMES = 30
const INK = '#111827'

/** A paper element's id says what it is in the title block; the rest keeps it apart from every other. */
const made = (kind: string) => toElementId(freshId(`paper-${kind}`))
const words = (kind: string, value: string, x: number, y: number, size: number, order: number): TextElement =>
  fitTextBox(createTextElement({ id: made(kind), x, y, width: 0, height: 0, text: value, order, style: { fontSize: size, color: INK } }))

/** Whether the layout has a title block of this editor's making. */
export const hasTitleBlock = (layout: Layout) => layout.elements.some((element) => element.id.startsWith('paper-value-'))

/**
 * A frame round the sheet and a title block in its lower right, in paper millimetres. `names` are the rows' headings,
 * `values` what stands beside them.
 */
export function titleBlock(layout: Layout, names: Record<TitleRow, string>, values: Record<TitleRow, string>): EditorElement[] {
  const paper = paperSizeOf(layout)
  const width = Math.min(WIDTH, paper.width - MARGIN * 2)
  const height = ROW * TITLE_ROWS.length
  const left = paper.width - MARGIN - width
  const top = paper.height - MARGIN - height
  let order = Math.max(0, ...layout.elements.map((element) => element.order))
  const next = () => (order += 1)
  const box = (kind: string, x: number, y: number, w: number, h: number, fill: string) =>
    createRectangleElement({ id: made(kind), x, y, width: w, height: h, order: next(), style: { fill, stroke: INK } })
  const rule = (x1: number, y1: number, x2: number, y2: number) =>
    createLineElement({ id: made('rule'), start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, order: next(), style: { stroke: INK } })
  return [
    box('frame', MARGIN, MARGIN, paper.width - MARGIN * 2, paper.height - MARGIN * 2, 'none'),
    // White, so that what a window shows under it does not run through the words.
    box('block', left, top, width, height, '#ffffff'),
    rule(left + NAMES, top, left + NAMES, top + height),
    ...TITLE_ROWS.slice(1).map((_, index) => rule(left, top + ROW * (index + 1), left + width, top + ROW * (index + 1))),
    ...TITLE_ROWS.flatMap((row, index) => [
      words(`label-${row}`, names[row], left + 2, top + ROW * index + 1.5, 3, next()),
      words(`value-${row}`, values[row], left + NAMES + 2, top + ROW * index + 1, row === 'title' ? 4 : 3.5, next()),
    ]),
  ]
}

export interface PaperText {
  element: TextElement
  /** The heading it stands beside in a title block; null for a text that has none. */
  name: string | null
}

/** The texts on a sheet whose words can be changed: all but a title block's headings. */
export function paperTexts(layout: Layout): PaperText[] {
  const texts = layout.elements.filter((element): element is TextElement => element.type === 'text')
  const names = new Map(
    texts.flatMap((element) => {
      const row = /^paper-label-([a-z]+)-/.exec(element.id)?.[1]
      return row ? [[row, element.text] as const] : []
    }),
  )
  return texts
    .filter((element) => !element.id.startsWith('paper-label-'))
    .map((element) => ({ element, name: names.get(/^paper-value-([a-z]+)-/.exec(element.id)?.[1] ?? '') ?? null }))
}

/** The layout with a text's words changed; its box grows or shrinks with them. */
export const withWords = (layout: Layout, element: TextElement, value: string): Layout => ({
  ...layout,
  elements: layout.elements.map((entry) => (entry.id === element.id ? fitTextBox({ ...element, text: value }) : entry)),
})

/** The layout with its frame and title block drawn anew for the paper it now has, its words kept. */
export function retitled(layout: Layout): Layout {
  if (!hasTitleBlock(layout)) return layout
  const said = (kind: 'label' | 'value') =>
    Object.fromEntries(
      TITLE_ROWS.map((row) => {
        const found = layout.elements.find((element) => element.type === 'text' && element.id.startsWith(`paper-${kind}-${row}-`))
        return [row, found?.type === 'text' ? found.text : '-']
      }),
    ) as Record<TitleRow, string>
  const rest = layout.elements.filter((element) => !element.id.startsWith('paper-'))
  return { ...layout, elements: [...rest, ...titleBlock({ ...layout, elements: rest }, said('label'), said('value'))] }
}
