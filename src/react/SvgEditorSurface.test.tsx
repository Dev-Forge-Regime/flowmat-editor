import { describe, expect, it } from 'vitest'
import { shownArea } from './SvgEditorSurface'

describe('the area a surface shows', () => {
  it('is wider than the viewBox in a wide, low window', () => {
    const area = shownArea(1200, 800, { width: 2400, height: 620 })
    expect(area.width).toBeCloseTo(2400 / 0.775, 6)
    expect(area.height).toBeCloseTo(800, 6)
    expect(area.x).toBeCloseTo((1200 - area.width) / 2, 6)
    expect(area.x).toBeLessThan(-900)
  })

  it('is taller than it in a narrow, tall one', () => {
    expect(shownArea(1200, 800, { width: 400, height: 900 })).toEqual({ x: 0, y: -950, width: 1200, height: 2700 })
  })

  it('is the viewBox before the element is measured', () => {
    for (const element of [null, { width: 0, height: 0 }]) {
      expect(shownArea(1200, 800, element)).toEqual({ x: 0, y: 0, width: 1200, height: 800 })
    }
  })
})
