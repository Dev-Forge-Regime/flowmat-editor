import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ko } from './ko'

describe('Korean texts', () => {
  it('keep every placeholder of the English', () => {
    const source = readFileSync(new URL('./ko.ts', import.meta.url), 'utf8')
    expect(ko.editor.labels['unknown-command']).toContain('{command}')
    expect(ko.editor.layerLabels['new-layer']).toContain('{number}')
    for (const [key, name] of [['dxf-too-large', 'limit'], ['dxf-too-many-entities', 'limit'], ['dxf-not-dxf', 'line'], ['dxf-bad-number', 'value']] as const) {
      expect(ko.editor.labels[key]).toContain(`{${name}}`)
    }
    // Only types come from elsewhere: importing this loads nothing else.
    expect(source.match(/^import (?!type )/gm)).toBeNull()
  })

  it('leave nothing empty', () => {
    const all = [ko.editor.labels, ko.editor.layerLabels, ko.editor.blockLabels, ko.editor.symbolNames, ko.prompts, ko.dxfExportReasons]
    for (const texts of all) for (const value of Object.values(texts)) expect(value.trim()).not.toBe('')
  })
})
