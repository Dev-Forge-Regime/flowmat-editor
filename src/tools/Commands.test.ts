import { describe, expect, it } from 'vitest'
import { findCommand, toEnglishKeys } from './Commands'

describe('typed commands', () => {
  it('are found by name or short name, in any case', () => {
    const words = ['L', 'pl', 'C', 'REC', 'a', 'M', 'co', 'RO', 'sc', 'MI', 'o', 'TR', 'ex', 'F', 'cha', 'S', 'br', 'E', 'h', 'DLI', 'dal', 'DRA', 'dan', 'I', 'u', 'Z', ' Line ']
    expect(words.map(findCommand)).toEqual([
      'line', 'polyline', 'circle', 'rectangle', 'arc', 'move', 'copy', 'rotate', 'scale', 'mirror', 'offset', 'trim', 'extend',
      'fillet', 'chamfer', 'stretch', 'break', 'erase', 'hatch', 'dimension-linear', 'dimension-aligned', 'dimension-radius',
      'dimension-angle', 'insert', 'undo', 'zoom-extents', 'line',
    ])
    expect([findCommand('xyz'), findCommand(''), findCommand('10,20')]).toEqual([null, null, null])
  })

  it('are found when the keyboard was left in Korean', () => {
    // The keys l, p l, c o, r e c, d l i: syllables come apart again.
    expect(['ㅣ', 'ㅔㅣ', '채', 'ㄱㄷㅊ', '이ㅑ'].map(toEnglishKeys)).toEqual(['l', 'pl', 'co', 'rec', 'dli'])
    expect(toEnglishKeys('@10,5 값')).toBe('@10,5 rkqt')
    expect(['ㅣ', '채'].map(findCommand)).toEqual(['line', 'copy'])
  })
})
