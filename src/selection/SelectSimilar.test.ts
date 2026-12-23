import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createRectangleElement } from '../elements/RectangleElement'
import { createInsertElement } from '../model/Block'
import { toElementId } from '../model/ElementId'
import { createSymbolBlock } from '../model/Symbols'
import { findSimilar } from './SelectSimilar'

const id = toElementId
const line = (name: string, layerId?: string | null) =>
  createLineElement({ id: id(name), start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, layerId })
const insert = (name: string, block: 'pump' | 'tank') => createInsertElement(createSymbolBlock(block), { id: id(name), at: { x: 0, y: 0 } })
const all = [
  line('a'), line('b', null), line('c', 'w'), createRectangleElement({ id: id('r'), x: 0, y: 0, width: 1, height: 1 }),
  insert('p', 'pump'), insert('q', 'pump'), insert('t', 'tank'),
]

describe('select similar', () => {
  it('takes the same type on the same layer, and the same block', () => {
    expect(findSimilar(all, [id('a')])).toEqual(['a', 'b'])
    expect(findSimilar(all, [id('c')])).toEqual(['c'])
    expect(findSimilar(all, [id('p')])).toEqual(['p', 'q'])
    expect(findSimilar(all, [id('r'), id('t')])).toEqual(['r', 't'])
    expect(findSimilar(all, [id('gone')])).toEqual([])
  })
})
