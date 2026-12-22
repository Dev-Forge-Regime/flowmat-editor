import { describe, expect, it } from 'vitest'
import { applyOrtho, findPolarTracking } from '../snapping/Tracking'
import { parseLength, parsePointInput } from './PointInput'

const from = { x: 10, y: 20 }

describe('parsePointInput', () => {
  it('reads coordinates with y up unless told otherwise', () => {
    expect(parsePointInput('3,4')).toEqual({ x: 3, y: -4 })
    expect(parsePointInput(' 3 , 4 ', { yAxis: 'down' })).toEqual({ x: 3, y: 4 })
    expect(parsePointInput('@5,0', { from })).toEqual({ x: 15, y: 20 })
    expect(parsePointInput('@0,5', { from })).toEqual({ x: 10, y: 15 })
    expect(parsePointInput('0,0')).toEqual({ x: 0, y: 0 })
  })

  it('reads polar input', () => {
    expect(parsePointInput('@100<90', { from })).toEqual({ x: 10, y: -80 })
    expect(parsePointInput('@100<90', { from, yAxis: 'down' })).toEqual({ x: 10, y: 120 })
    expect(parsePointInput('10<-180')).toEqual({ x: -10, y: 0 })
    const slanted = parsePointInput('@10<45', { from })!
    expect(slanted.x).toBeCloseTo(10 + 10 * Math.SQRT1_2, 9)
    expect(slanted.y).toBeCloseTo(20 - 10 * Math.SQRT1_2, 9)
  })

  it('goes a typed distance towards the cursor', () => {
    expect(parsePointInput('10', { from, cursor: { x: 13, y: 24 } })).toEqual({ x: 16, y: 28 })
    expect(parsePointInput('10', { from, cursor: from })).toBeNull()
    expect(parsePointInput('10', { from })).toBeNull()
  })

  it('converts units only when the drawing has them', () => {
    expect(parseLength('1.5m', 'mm')).toBe(1500)
    expect(parseLength('2 ft', 'in')).toBeCloseTo(24, 9)
    expect(parseLength('7', 'cm')).toBe(7)
    expect(parseLength('1m')).toBeNull()
    expect(parsePointInput('1m,50cm', { units: 'mm', yAxis: 'down' })).toEqual({ x: 1000, y: 500 })
  })

  it.each(['', 'a,1', '1,2,3', '1<', '<90', '1<2<3', '@', '@5', '0x10,1', 'Infinity,0', '1e999,0', '1,,', '5 5'])(
    'refuses %o',
    (input) => {
      expect(parsePointInput(input, { from, cursor: { x: 0, y: 0 } })).toBeNull()
    },
  )

  it('refuses relative input without a previous point', () => {
    expect(parsePointInput('@1,1')).toBeNull()
  })
})

describe('tracking', () => {
  it('keeps ortho points on the nearer axis', () => {
    expect(applyOrtho(from, { x: 40, y: 25 })).toEqual({ x: 40, y: 20 })
    expect(applyOrtho(from, { x: 12, y: -30 })).toEqual({ x: 10, y: -30 })
  })

  it('draws the cursor to a tracked angle only when it is near one', () => {
    const options = { increment: 45, tolerance: 3 }
    expect(findPolarTracking(from, { x: 110, y: 22 }, options)).toEqual({ point: { x: 110, y: 20 }, angle: 0 })
    expect(findPolarTracking(from, { x: 11, y: -80 }, options)).toEqual({ point: { x: 10, y: -80 }, angle: 270 })
    const diagonal = findPolarTracking({ x: 0, y: 0 }, { x: 100, y: 101 }, options)!
    expect(diagonal.angle).toBe(45)
    expect(diagonal.point.x).toBeCloseTo(diagonal.point.y, 9)
    expect(findPolarTracking(from, { x: 110, y: 40 }, options)).toBeNull()
    expect(findPolarTracking(from, from, options)).toBeNull()
  })
})
