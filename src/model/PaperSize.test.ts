import { describe, expect, it } from 'vitest'
import { createDimensionElement } from '../elements/DimensionElement'
import { createLineElement } from '../elements/LineElement'
import { createPolylineElement } from '../elements/PolylineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createEmptyEditorDocument } from './EditorDocument'
import { toElementId } from './ElementId'
import { fromPaper, paperFontSize, paperTextHeight, setDimensionTextSize, setHatch } from './PaperSize'

describe('sizes that are meant on paper', () => {
  it('follow the drawing scale and its units', () => {
    expect(fromPaper({ drawingScale: 100, units: 'mm' }, 2.5)).toBe(250)
    expect(fromPaper({ drawingScale: 100, units: 'm' }, 2.5)).toBe(0.25)
    expect(fromPaper({ drawingScale: 1 }, 25.4)).toBeCloseTo(96)
    expect(paperFontSize({ drawingScale: 50, units: 'mm' })! * 0.72).toBeCloseTo(125)
    expect(paperTextHeight({ drawingScale: 50, units: 'mm' }, 125 / 0.72)).toBeCloseTo(2.5)
  })

  it('are not guessed for a drawing without a scale', () => {
    expect([fromPaper({ units: 'mm' }, 2.5), paperFontSize({}), paperTextHeight({}, 14)]).toEqual([null, null, null])
  })
})

const id = toElementId
const document = {
  ...createEmptyEditorDocument(),
  elements: [
    createRectangleElement({ id: id('r'), x: 0, y: 0, width: 10, height: 10 }),
    createPolylineElement({ id: id('p'), points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }),
    createLineElement({ id: id('l'), start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }),
    createDimensionElement({ id: id('d'), from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, offset: 5 }),
  ],
}
const all = document.elements.map((element) => element.id)

describe('changing many at once', () => {
  it('hatches only what has an inside, and takes it off again', () => {
    const hatched = setHatch(document, all, { pattern: 'cross', angle: -45, spacing: 3 })
    expect(hatched.elements.map((element) => 'style' in element && 'hatch' in element.style)).toEqual([true, false, false, false])
    const bare = setHatch(hatched, all, null)
    expect(bare.elements.map((element) => 'style' in element && 'hatch' in element.style)).toEqual([false, false, false, false])
    expect(setHatch(document, all, null)).toBe(document)
    expect(setHatch(document, all, { pattern: 'lines', angle: 0, spacing: 0 })).toBe(document)
  })

  it('sizes the text of dimensions only', () => {
    const sized = setDimensionTextSize(document, all, 30)
    expect(sized.elements[3]).toMatchObject({ style: { fontSize: 30 } })
    expect(sized.elements.slice(0, 3)).toEqual(document.elements.slice(0, 3))
    expect(setDimensionTextSize(sized, all, 30)).toBe(sized)
    expect(setDimensionTextSize(document, all, -1)).toBe(document)
  })
})
