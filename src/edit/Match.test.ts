import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createTextElement } from '../elements/TextElement'
import { createInsertElement } from '../model/Block'
import { toElementId } from '../model/ElementId'
import { createSymbolBlock } from '../model/Symbols'
import { matchProperties } from './Match'

const id = toElementId
const source = {
  ...createRectangleElement({
    id: id('s'), x: 0, y: 0, width: 10, height: 10, layerId: 'w', byLayer: { lineType: true },
    style: { stroke: '#ff0000', fill: '#00ff00', lineWeight: 0.5, strokeStyle: 'dashed', hatch: { pattern: 'lines', angle: 45, spacing: 3 } },
  }),
}
const rect = createRectangleElement({ id: id('r'), x: 5, y: 5, width: 40, height: 20 })
const line = createLineElement({ id: id('l'), start: { x: 0, y: 0 }, end: { x: 9, y: 0 }, style: { endArrow: 'arrow' } })
const text = createTextElement({ id: id('t'), x: 0, y: 0, width: 30, height: 20, text: 'a' })

describe('matching properties', () => {
  it('gives layer, line looks, fill and hatching, and leaves the shape', () => {
    expect(matchProperties(source, rect)).toMatchObject({
      x: 5, width: 40, layerId: 'w', byLayer: { lineType: true },
      style: { stroke: '#ff0000', fill: '#00ff00', lineWeight: 0.5, strokeStyle: 'dashed', hatch: { spacing: 3 } },
    })
    const onto = matchProperties(source, line)
    expect(onto).toMatchObject({ layerId: 'w', style: { stroke: '#ff0000', lineWeight: 0.5, endArrow: 'arrow' } })
    expect(onto).not.toHaveProperty('style.fill')
    expect(onto).not.toHaveProperty('style.hatch')
  })

  it('takes away what the source does not have', () => {
    const plain = matchProperties(rect, { ...source, id: id('x') })
    expect(plain).not.toHaveProperty('layerId')
    expect(plain).not.toHaveProperty('byLayer')
    expect(plain).not.toHaveProperty('style.hatch')
    expect(plain).not.toHaveProperty('style.lineWeight')
    expect(matchProperties(rect, { ...rect, id: id('y') })).toEqual({ ...rect, id: id('y') })
    const twin = { ...rect, id: id('y') }
    expect(matchProperties(rect, twin)).toBe(twin)
  })

  it('carries lettering between texts, and between dimensions', () => {
    const big = createTextElement({ id: id('b'), x: 0, y: 0, width: 1, height: 1, text: 'b', style: { fontSize: 28, color: '#0000ff' } })
    expect(matchProperties(big, text)).toMatchObject({ text: 'a', width: 60, height: 40, style: { fontSize: 28, color: '#0000ff' } })
    expect(matchProperties(big, rect)).toMatchObject({ style: { stroke: '#0000ff', fill: '#ffffff' } })
    const a = createDimensionElement({ id: id('a'), from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, precision: 3, style: { fontSize: 7, stroke: '#123456' } })
    const b = createDimensionElement({ id: id('c'), from: { x: 0, y: 5 }, to: { x: 9, y: 5 } })
    expect(matchProperties(a, b)).toMatchObject({ precision: 3, style: { fontSize: 7, stroke: '#123456', color: '#123456' } })
  })

  it('gives a block the layer only, and keeps an area without an outline without one', () => {
    const insert = createInsertElement(createSymbolBlock('pump'), { id: id('i'), at: { x: 0, y: 0 } })
    expect(matchProperties(source, insert)).toEqual({ ...insert, layerId: 'w' })
    const area = { ...rect, id: id('n'), style: { ...rect.style, stroke: 'none' } }
    expect(matchProperties(source, area)).toMatchObject({ style: { stroke: 'none', hatch: { spacing: 3 } } })
  })
})
