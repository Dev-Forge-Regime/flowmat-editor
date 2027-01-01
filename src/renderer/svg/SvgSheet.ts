import type { ImageUrls } from './ImageUrls'
import type { EditorDocument, LengthUnit } from '../../model/EditorDocument'
import { escapeXml, toSvgFragment } from './SvgExport'
import { formatNumber } from './SvgRenderer'

/** ISO paper sizes in millimetres, upright. */
export const PAPER_SIZES = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189] } as const

export type PaperSize = keyof typeof PAPER_SIZES

export interface SheetOptions {
  /** Where underlays' pictures are, as for `toSvgDocument`. */
  images?: ImageUrls
  paper?: PaperSize
  orientation?: 'portrait' | 'landscape'
  /** The n of 1:n. Left out, the drawing is made to fill the sheet. */
  scale?: number
  /** Around the frame, in millimetres. Defaults to 10. */
  margin?: number
  /** A box in the lower right with the title and the fields, in the order given. */
  titleBlock?: { title: string; fields?: readonly (readonly [string, string])[] }
}

export interface Sheet {
  /** An SVG file as large as the paper. */
  svg: string
  /** Paper size in millimetres. */
  width: number
  height: number
  /** The n of the 1:n the drawing is at. */
  scale: number
  /** False when the drawing is larger than the sheet at this scale and is cut off. */
  fits: boolean
}

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
/** A canvas unit of a drawing without units: a CSS pixel. */
const PIXEL = 25.4 / 96
const ROW = 6
const TITLE_WIDTH = 120

/**
 * The document laid out on a sheet of paper at a scale: a frame, the drawing centred in it and a title block. Line widths
 * are true millimetres on the paper.
 */
export function toSvgSheet(document: EditorDocument, options: SheetOptions = {}): Sheet {
  const [short, long] = PAPER_SIZES[options.paper ?? 'A4']
  const landscape = (options.orientation ?? 'landscape') === 'landscape'
  const width = landscape ? long : short
  const height = landscape ? short : long
  const margin = Math.min(Math.max(0, Number.isFinite(options.margin) ? options.margin! : 10), short / 4)

  const fields = options.titleBlock?.fields ?? []
  const titleHeight = options.titleBlock ? ROW * (fields.length + 1.5) : 0
  const frame = { x: margin, y: margin, width: width - margin * 2, height: height - margin * 2 }
  // The drawing keeps a little clear of the frame and of the title block.
  const clear = 4
  const area = {
    x: frame.x + clear,
    y: frame.y + clear,
    width: frame.width - clear * 2,
    height: Math.max(10, frame.height - titleHeight - clear * 2),
  }

  const unit = document.units ? MILLIMETRES[document.units] : PIXEL
  const options_ = { layers: document.layers, blocks: document.blocks, images: options.images }
  const { bounds } = toSvgFragment(document.elements, options_)
  const box = bounds ?? { x: 0, y: 0, width: 0, height: 0 }

  let scale = options.scale !== undefined && options.scale > 0 && Number.isFinite(options.scale) ? options.scale : 0
  if (!scale) {
    const needed = Math.max((box.width * unit) / area.width, (box.height * unit) / area.height)
    scale = needed > 0 ? needed : 1
  }
  /** Millimetres of paper for one drawing unit. */
  const k = unit / scale
  const fits = box.width * k <= area.width * (1 + 1e-9) && box.height * k <= area.height * (1 + 1e-9)
  // Drawn again, knowing how many drawing units one output pixel covers.
  const { defs, content } = toSvgFragment(document.elements, { ...options_, idPrefix: 'sheet-', pixel: PIXEL / k })
  const x = area.x + area.width / 2 - (box.x + box.width / 2) * k
  const y = area.y + area.height / 2 - (box.y + box.height / 2) * k

  const n = formatNumber
  const rect = (r: typeof frame, extra = '') =>
    `<rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.width)}" height="${n(r.height)}" fill="none" stroke="#000000" stroke-width="0.35"${extra}/>`
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">`,
    `<defs><clipPath id="sheet-area"><rect x="${n(frame.x)}" y="${n(frame.y)}" width="${n(frame.width)}" height="${n(frame.height - titleHeight)}"/></clipPath></defs>`,
    `<g clip-path="url(#sheet-area)"><g transform="translate(${n(x)} ${n(y)}) scale(${formatScale(k)})">${defs}${content}</g></g>`,
    rect(frame),
    options.titleBlock ? titleBlock(frame, options.titleBlock.title, fields, titleHeight) : '',
    '</svg>',
  ].join('')
  return { svg, width, height, scale, fits }
}

/** An HTML page that prints the sheet at its true size; the browser's print dialog saves it as PDF. */
export function toPrintHtml(sheet: Sheet, title = 'Drawing'): string {
  return [
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeXml(title)}</title>`,
    `<style>@page { size: ${sheet.width}mm ${sheet.height}mm; margin: 0 } html, body { margin: 0; padding: 0 }`,
    ' svg { display: block } * { -webkit-print-color-adjust: exact; print-color-adjust: exact }</style></head>',
    `<body>${sheet.svg}</body></html>`,
  ].join('')
}

/** Enough digits for scales such as 1:5000 of a drawing in millimetres. */
function formatScale(value: number): string {
  return String(Number(value.toPrecision(10)))
}

function titleBlock(
  frame: { x: number; y: number; width: number; height: number },
  title: string,
  fields: readonly (readonly [string, string])[],
  height: number,
): string {
  const width = Math.min(TITLE_WIDTH, frame.width)
  const x = frame.x + frame.width - width
  const y = frame.y + frame.height - height
  const n = formatNumber
  const text = (tx: number, ty: number, size: number, value: string, extra = '') =>
    `<text x="${n(tx)}" y="${n(ty)}" font-family="system-ui, sans-serif" font-size="${size}" fill="#000000"${extra}>${escapeXml(value)}</text>`
  const rule = (at: number) =>
    `<line x1="${n(x)}" y1="${n(at)}" x2="${n(x + width)}" y2="${n(at)}" stroke="#000000" stroke-width="0.18"/>`
  return [
    `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" fill="#ffffff" stroke="#000000" stroke-width="0.35"/>`,
    text(x + 3, y + ROW * 1.05, 4.5, title, ' font-weight="600"'),
    ...fields.map(([label, value], index) => {
      const top = y + ROW * (index + 1.5)
      return rule(top) + text(x + 3, top + ROW * 0.7, 3, label) + text(x + 35, top + ROW * 0.7, 3, value)
    }),
  ].join('')
}
