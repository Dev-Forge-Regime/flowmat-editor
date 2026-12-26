import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getDimensionGeometry } from '../geometry/Dimension'
import { applyDimensionStyle } from './DimensionStyles'
import { requiredSchemaVersion } from './EditorDocument'
import type { DimensionElement } from './EditorElement'
import { deserializeEditorDocument, serializeEditorDocument } from './EditorDocumentSerializer'
import { toElementId } from './ElementId'

const folder = (name: string) => new URL(`../../test/fixtures/version-7/${name}/`, import.meta.url)
const files = (name: string) => readdirSync(folder(name)).map((file) => [file, readFileSync(new URL(file, folder(name)), 'utf8')] as const)

describe('version 7 documents', () => {
  it.each(files('accept'))('takes %s and writes it back as version 7', (_, source) => {
    const document = deserializeEditorDocument(source)
    expect(requiredSchemaVersion(document)).toBe(7)
    const written = JSON.parse(serializeEditorDocument(document))
    expect(written).toMatchObject(JSON.parse(source))
  })

  it.each(files('reject'))('refuses %s', (_, source) => {
    expect(() => deserializeEditorDocument(source)).toThrow()
  })

  const read = (name: string) => deserializeEditorDocument(readFileSync(new URL(`${name}.json`, folder('accept')), 'utf8'))

  it('says a diameter and a distance from the datum', () => {
    const [diameter, ordinate] = read('diameter-and-ordinate').elements as DimensionElement[]
    expect(getDimensionGeometry(diameter).text).toBe('⌀50')
    expect(getDimensionGeometry({ ...ordinate, from: { x: -12, y: 30 } }).text).toBe('12')
    expect(getDimensionGeometry({ ...ordinate, axis: 'vertical', from: { x: -12, y: 30 } }).text).toBe('30')
  })

  it('writes a style’s tolerance on the dimensions it is applied to', () => {
    const made = applyDimensionStyle(read('tolerance-of-a-style'), [toElementId('s')], 'st').elements[0] as DimensionElement
    expect(made.style.tolerance).toEqual({ upper: 0.2, lower: 0.2 })
  })
})
