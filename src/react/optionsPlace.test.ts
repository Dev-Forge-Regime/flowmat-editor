import { describe, expect, it } from 'vitest'
import { optionsPlace } from './optionsPlace'

describe('where the fields for a selection go', () => {
  const place = (x: number, y: number, height = 40) => optionsPlace({ x, y, width: 100, height }, { width: 600, height: 30 }, { height: 700 })

  it('is the top, unless that would cover the selection and the bottom would not', () => {
    expect(place(200, 300)).toBe('top')
    expect(place(200, 10)).toBe('bottom')
    // Its grips reach a little further than its box.
    expect(place(200, 36)).toBe('bottom')
    expect(place(200, 40)).toBe('top')
    // Beside the row, not under it.
    expect(place(620, 10)).toBe('top')
    // So large that either end covers it: the top, as usual.
    expect(place(200, 0, 700)).toBe('top')
  })
})
