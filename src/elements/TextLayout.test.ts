import { describe, expect, it } from 'vitest'
import { toCanvasPoint } from '../geometry/Placement'
import { toElementId } from '../model/ElementId'
import { getSvgElementShape } from '../renderer/svg/SvgShapes'
import { createTextElement } from './TextElement'
import { fitTextBox, isTextBlock, layoutText, wrapText } from './TextLayout'

const text = (words: string, more: object = {}) => ({
  ...createTextElement({ id: toElementId('t'), x: 10, y: 20, width: 60, height: 13, text: words, style: { fontSize: 10 } }),
  ...more,
})

describe('text in lines', () => {
  it('breaks where the text says and between words at a width', () => {
    expect(wrapText('one two\nthree', 10)).toEqual(['one two', 'three'])
    // Letters are taken at about their width in a sans-serif font, Hangul as the whole size.
    expect(wrapText('one two three', 10, 50)).toEqual(['one two', 'three'])
    expect(wrapText('abcdefghij', 10, 20)).toEqual(['abc', 'defg', 'hij'])
    expect(wrapText('가나다 라', 10, 30)).toEqual(['가나다', '라'])
    expect(wrapText('가나다 라', 10, 27)).toEqual(['가나', '다 라'])
    expect(wrapText('a\n\nb', 10, 100)).toEqual(['a', '', 'b'])
  })

  it('places lines by their alignment', () => {
    expect(layoutText(text('ab\ncdef', { align: 'right' }))).toMatchObject({ width: expect.closeTo(19.8, 6), height: 25, x: expect.closeTo(19.8, 6), anchor: 'end', lineHeight: 12 })
    expect(layoutText(text('ab', { wrapWidth: 100, align: 'center', lineSpacing: 2 }))).toMatchObject({ x: 50, anchor: 'middle', lineHeight: 24 })
  })

  it('leaves a plain single line drawn as it always was', () => {
    for (const plain of [text('hello'), text('hello', { align: 'left' })]) {
      expect(isTextBlock(plain)).toBe(false)
      expect(getSvgElementShape(plain)).toMatchObject({ tag: 'text', attrs: { x: 0, y: 10 }, text: 'hello' })
    }
    const block = getSvgElementShape(text('a\nb'))!
    expect(block.tag).toBe('g')
    expect(block.children!.map((line) => [line.text, line.attrs.y])).toEqual([['a', 10], ['b', 22]])
  })

  it('keeps the top left corner when the box is fitted, turned or not', () => {
    for (const rotation of [0, 30]) {
      const was = text('a', { rotation })
      const now = fitTextBox({ ...was, text: 'a\nbbbbbbbbbb' })
      const corner = (element: typeof was) => Object.values(toCanvasPoint(element)({ x: 0, y: 0 })).map((v) => Math.round(v * 1000))
      expect(corner(now)).toEqual(corner(was))
      expect([now.width, now.height]).toEqual([expect.closeTo(54, 6), 25])
    }
  })
})
