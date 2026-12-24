import { fitTextBox } from '../elements/TextLayout'
import type { EditorDocument } from './EditorDocument'
import type { EditorElement } from './EditorElement'
import { applyLayers } from './EditorLayer'
import type { ElementId } from './ElementId'
import { setCellText } from './Table'

export interface FindOptions {
  matchCase?: boolean
  /** Only where no letter or digit stands against either end. */
  wholeWord?: boolean
}

export interface FindResult {
  /** Places the words stand in that may be changed, counting each time they are written. */
  count: number
  /** The elements holding them. */
  ids: ElementId[]
  /** How many further places are on locked elements or layers. */
  locked: number
}

export interface ReplaceResult {
  /** The same document as was given when nothing was changed. */
  document: EditorDocument
  replaced: number
  locked: number
  /** Places left because the change would empty a text or overfill a table's cell. */
  refused: number
}

function pattern(query: string, { matchCase, wholeWord }: FindOptions): RegExp | null {
  if (query === '') return null
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const whole = wholeWord ? `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])` : literal
  return new RegExp(whole, matchCase ? 'gu' : 'giu')
}

/**
 * The element with every text it holds put through `change`: of a text, the words; of a dimension, the text written over
 * its measure; a leader's note; a table's cells; an insert's attribute values. Text inside block definitions is not
 * reached. `change` says what a text becomes and how many places that changed.
 */
function throughTexts(element: EditorElement, change: (text: string) => { text: string; places: number }): { element: EditorElement; places: number; refused: number } {
  let places = 0
  let refused = 0
  const changed = (text: string) => {
    const made = change(text)
    places += made.places
    return made
  }
  let next: EditorElement = element
  if (element.type === 'text') {
    const made = changed(element.text)
    if (made.places > 0) {
      if (made.text.trim() === '') [refused, places] = [made.places, 0]
      else next = fitTextBox({ ...element, text: made.text })
    }
  } else if ((element.type === 'dimension' || element.type === 'leader') && element.text !== undefined) {
    const made = changed(element.text)
    // Left with nothing but spaces or breaks, a dimension shows its measure again and a leader is a line without a note.
    if (made.places > 0) {
      const { text: _, ...rest } = element
      next = (made.text.trim() === '' ? rest : { ...element, text: made.text }) as EditorElement
    }
  } else if (element.type === 'table') {
    let table = element
    for (const cell of element.cells) {
      const made = change(cell.text)
      if (made.places === 0) continue
      const set = setCellText(table, cell, made.text)
      if (!set) {
        refused += made.places
        continue
      }
      table = set
      places += made.places
    }
    next = table
  } else if (element.type === 'insert' && element.attributes) {
    let any = false
    const attributes = Object.fromEntries(
      Object.entries(element.attributes).map(([tag, value]) => {
        const made = changed(value)
        any ||= made.places > 0
        return [tag, made.places > 0 ? made.text : value]
      }),
    )
    if (any) next = { ...element, attributes }
  }
  return { element: next, places, refused }
}

/** Which elements may be changed and which are locked; hidden ones are neither. */
function reach(document: EditorDocument) {
  const shown = applyLayers(document.elements, document.layers)
  return new Map(shown.map((element) => [element.id, element.hidden ? 'hidden' : element.locked ? 'locked' : 'open']))
}

/** FIND: where the words stand, in texts, dimension texts, leader notes, table cells and attribute values. */
export function findText(document: EditorDocument, query: string, options: FindOptions = {}): FindResult {
  const result: FindResult = { count: 0, ids: [], locked: 0 }
  const search = pattern(query, options)
  if (!search) return result
  const state = reach(document)
  for (const element of document.elements) {
    if (state.get(element.id) === 'hidden') continue
    const { places } = throughTexts(element, (text) => ({ text, places: text.match(search)?.length ?? 0 }))
    if (places === 0) continue
    if (state.get(element.id) === 'locked') result.locked += places
    else {
      result.count += places
      result.ids.push(element.id)
    }
  }
  return result
}

/** The document with the words changed everywhere `findText` counts them, as one change. Locked ones are left. */
export function replaceText(document: EditorDocument, query: string, replacement: string, options: FindOptions = {}): ReplaceResult {
  const result: ReplaceResult = { document, replaced: 0, locked: findText(document, query, options).locked, refused: 0 }
  const search = pattern(query, options)
  if (!search) return result
  const state = reach(document)
  const elements = document.elements.map((element) => {
    if (state.get(element.id) !== 'open') return element
    const made = throughTexts(element, (text) => {
      let places = 0
      const next = text.replace(search, () => {
        places += 1
        return replacement
      })
      return { text: next, places: next === text ? 0 : places }
    })
    result.replaced += made.places
    result.refused += made.refused
    return made.element
  })
  if (elements.some((element, index) => element !== document.elements[index])) result.document = { ...document, elements }
  return result
}
