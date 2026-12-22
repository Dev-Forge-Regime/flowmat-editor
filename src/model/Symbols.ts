import { createEllipseElement } from '../elements/EllipseElement'
import { createLineElement } from '../elements/LineElement'
import { createPolygonElement } from '../elements/PolygonElement'
import { createArcElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createBlock, type BlockDefinition } from './Block'
import type { LengthUnit } from './EditorDocument'
import type { EditorElement } from './EditorElement'
import { toElementId } from './ElementId'

/** Generic layout symbols drawn for this editor. Sizes are typical ones, in millimetres. */
export const BUILT_IN_SYMBOLS = ['tank', 'pump', 'valve', 'motor', 'conveyor', 'workbench', 'rack', 'column', 'door'] as const

export type SymbolName = (typeof BUILT_IN_SYMBOLS)[number]

const MILLIMETRES: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
/** In a drawing without units, one canvas unit stands for this many millimetres. */
const UNITLESS = 10

const OUTLINE = { fill: 'none' }

/** The block id a built-in symbol is stored under. */
export function symbolBlockId(name: SymbolName): string {
  return `symbol-${name}`
}

/** A built-in symbol as a block definition, sized for a drawing in `units`. */
export function createSymbolBlock(name: SymbolName, units?: LengthUnit): BlockDefinition {
  const unit = units ? MILLIMETRES[units] : UNITLESS
  let count = 0
  const id = () => toElementId(`part-${(count += 1)}`)
  const at = (x: number, y: number) => ({ x: x / unit, y: y / unit })
  const next = () => ({ id: id(), order: count })
  const rect = (x: number, y: number, width: number, height: number) =>
    createRectangleElement({ ...next(), ...at(x, y), width: width / unit, height: height / unit, style: OUTLINE })
  const circle = (x: number, y: number, radius: number) =>
    createEllipseElement({ ...next(), ...at(x - radius, y - radius), width: (radius * 2) / unit, height: (radius * 2) / unit, style: OUTLINE })
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    createLineElement({ ...next(), start: at(x1, y1), end: at(x2, y2) })
  const triangle = (...points: [number, number][]) =>
    createPolygonElement({ ...next(), points: points.map(([x, y]) => at(x, y)), style: OUTLINE })

  const draw: Record<SymbolName, () => { elements: EditorElement[]; base: [number, number] }> = {
    tank: () => ({ elements: [circle(0, 0, 750), circle(0, 0, 650)], base: [0, 0] }),
    pump: () => ({ elements: [circle(0, 0, 300), triangle([-150, -260], [300, 0], [-150, 260])], base: [0, 0] }),
    valve: () => ({
      elements: [triangle([-200, -120], [0, 0], [-200, 120]), triangle([200, -120], [0, 0], [200, 120])],
      base: [0, 0],
    }),
    motor: () => ({
      elements: [
        circle(0, 0, 300),
        line(-150, 130, -150, -130), line(-150, -130, 0, 40), line(0, 40, 150, -130), line(150, -130, 150, 130),
      ],
      base: [0, 0],
    }),
    conveyor: () => ({
      elements: [rect(0, 0, 3000, 600), ...[300, 900, 1500, 2100, 2700].map((x) => circle(x, 300, 250))],
      base: [0, 300],
    }),
    workbench: () => ({ elements: [rect(0, 0, 1500, 750), rect(100, 100, 1300, 550)], base: [0, 750] }),
    rack: () => ({
      elements: [rect(0, 0, 2000, 800), line(0, 0, 2000, 800), line(2000, 0, 0, 800)],
      base: [0, 800],
    }),
    column: () => ({
      elements: [
        createRectangleElement({
          ...next(), x: 0, y: 0, width: 400 / unit, height: 400 / unit,
          style: { fill: 'none', hatch: { pattern: 'lines', angle: 45, spacing: 60 / unit } },
        }),
      ],
      base: [200, 200],
    }),
    door: () => ({
      elements: [
        // The leaf, open, and the quarter circle it swings through.
        line(0, 0, 0, -900),
        createArcElement({ ...next(), start: at(0, -900), through: at(636.4, -636.4), end: at(900, 0) }),
      ],
      base: [0, 0],
    }),
  }

  const { elements, base } = draw[name]()
  return createBlock({ id: symbolBlockId(name), name, base: at(...base), elements })
}
