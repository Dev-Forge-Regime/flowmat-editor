import type { ImageUrls } from './ImageUrls'
import type { EditorDocument, LengthUnit } from '../../model/EditorDocument'
import { paperSizeOf, type Viewport } from '../../model/Layout'
import { toSvgFragment } from './SvgExport'
import { formatNumber } from './SvgRenderer'
import { toIdPart } from './SvgShapes'

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
/** A canvas unit of a drawing without units, and a pixel of the output: a CSS pixel. */
const PIXEL = 25.4 / 96

export interface LayoutSheet {
  /** An SVG file as large as the paper. */
  svg: string
  /** Paper size in millimetres. */
  width: number
  height: number
}

/**
 * A layout on its paper: each viewport's piece of the model at its scale, and the layout's own elements over them.
 * Null when the drawing has no layout of that id. Line widths are true millimetres. A viewport's border is not drawn.
 * The ids the SVG defines start with `idPrefix`, or with one made of the layout's id, so that several sheets can stand
 * in one page; give one where sheets of different drawings may share a page.
 */
export function toSvgLayout(document: EditorDocument, layoutId: string, options: { idPrefix?: string; images?: ImageUrls } = {}): LayoutSheet | null {
  const layout = document.layouts?.find((entry) => entry.id === layoutId)
  if (!layout) return null
  const { width, height } = paperSizeOf(layout)
  const unit = document.units ? MILLIMETRES[document.units] : PIXEL
  const n = formatNumber
  const prefix = options.idPrefix === undefined ? `layout-${toIdPart(layoutId)}-` : toIdPart(options.idPrefix)
  // An id may not start with a digit or a hyphen.
  const ids = prefix === '' || /^[A-Za-z_]/.test(prefix) ? prefix : `_${prefix}`

  const view = (viewport: Viewport, index: number) => {
    /** Millimetres of paper for one unit of the model. */
    const k = unit / viewport.scale
    const hidden = new Set(viewport.hiddenLayerIds)
    const layers = document.layers?.map((layer) => (hidden.has(layer.id) ? { ...layer, visible: false } : layer))
    const { defs, content } = toSvgFragment(document.elements, {
      layers,
      blocks: document.blocks,
      images: options.images,
      idPrefix: `${ids}viewport-${index}-`,
      pixel: PIXEL / k,
      scaledStrokes: true,
    })
    const clip = `${ids}viewport-${index}-clip`
    const x = viewport.x + viewport.width / 2 - viewport.center.x * k
    const y = viewport.y + viewport.height / 2 - viewport.center.y * k
    return [
      `<clipPath id="${clip}"><rect x="${n(viewport.x)}" y="${n(viewport.y)}" width="${n(viewport.width)}" height="${n(viewport.height)}"/></clipPath>`,
      // Enough digits for scales such as 1:5000 of a drawing in millimetres.
      `<g clip-path="url(#${clip})"><g transform="translate(${n(x)} ${n(y)}) scale(${Number(k.toPrecision(10))})">${defs}${content}</g></g>`,
    ].join('')
  }

  const paper = toSvgFragment(layout.elements, { layers: document.layers, blocks: document.blocks, images: options.images, idPrefix: `${ids}paper-`, pixel: PIXEL, scaledStrokes: true })
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">`,
    ...layout.viewports.map(view),
    paper.defs,
    paper.content,
    '</svg>',
  ].join('')
  return { svg, width, height }
}
