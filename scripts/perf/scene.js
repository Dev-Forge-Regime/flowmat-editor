// A factory-sized drawing in millimetres: 5,000 elements of lines, polylines, text, rectangles and block inserts.
import * as core from '../../dist/index.js'

export function buildDocument() {
  const id = core.toElementId
  const block = core.createSymbolBlock('pump', 'mm')
  const elements = []
  for (let i = 0; i < 5000; i += 1) {
    const x = (i % 100) * 1200
    const y = Math.floor(i / 100) * 900
    const order = i + 1
    const kind = i % 10
    if (kind < 3) {
      elements.push(core.createLineElement({ id: id(`l${i}`), start: { x, y }, end: { x: x + 1000, y: y + 300 }, order }))
    } else if (kind < 6) {
      const points = [{ x, y }, { x: x + 500, y, bulge: 0.4 }, { x: x + 900, y: y + 400 }, { x: x + 900, y: y + 700 }]
      elements.push(core.createPolylineElement({ id: id(`p${i}`), points, order }))
    } else if (kind < 8) {
      elements.push(core.createTextElement({ id: id(`t${i}`), x, y, width: 800, height: 200, text: `설비 ${i}`, order, style: { fontSize: 160 } }))
    } else if (kind === 8) {
      elements.push(core.createRectangleElement({ id: id(`r${i}`), x, y, width: 1000, height: 600, order, style: { fill: 'none' } }))
    } else {
      elements.push(core.createInsertElement(block, { id: id(`i${i}`), at: { x: x + 400, y: y + 400 }, order }))
    }
  }
  return { ...core.createEmptyEditorDocument(), units: 'mm', blocks: [block], elements }
}
