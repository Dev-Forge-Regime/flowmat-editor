import { createTableElement } from '../elements/TableElement'
import { placeByPoint } from '../elements/TextLayout'
import { createEmptyEditorDocument } from '../model/EditorDocument'
import { deserializeEditorDocument, serializeEditorDocument } from '../model/EditorDocumentSerializer'
import type { ByLayer, TableElement } from '../model/EditorElement'
import type { EditorLayer } from '../model/EditorLayer'
import type { ElementId } from '../model/ElementId'
import { writeModernDxf } from './DxfModernExport'

/** An entity as the file has it: its type and group codes. */
export interface RawEntity {
  type: string
  groups: readonly { code: number; value: string }[]
}

/**
 * The table an INSERT carries as extended data of this editor, or null: none there, or not a table. Its place is that of
 * the insert, which the caller gives: the canvas point of the insertion and the turn.
 */
export function tableFromXdata(
  insert: RawEntity,
  given: { id: ElementId; order: number; layerId?: string; at: { x: number; y: number }; rotation: number },
  appId: string,
): TableElement | null {
  const start = insert.groups.findIndex((group) => group.code === 1001 && group.value.trim() === appId)
  if (start < 0 || insert.groups[start + 1]?.code !== 1000 || insert.groups[start + 1].value.trim() !== 'TABLE') return null
  let json = ''
  for (let index = start + 2; insert.groups[index]?.code === 1000; index += 1) json += insert.groups[index].value
  try {
    const { columns, rows, cells, style, byLayer } = JSON.parse(json) as Partial<TableElement>
    if (!columns || !rows || !style || typeof style.fontSize !== 'number') return null
    const { at, rotation, ...rest } = given
    // Only the names a table has, so that nothing else a file says goes into the drawing.
    const made = createTableElement({
      ...rest, at, rotation, columns, rows,
      cells: cells?.map((cell) => only(cell, ['row', 'col', 'text', 'rowSpan', 'colSpan', 'align'])),
      style: only(style, ['stroke', 'strokeWidth', 'lineWeight', 'strokeStyle', 'color', 'fontFamily', 'fontSize', 'opacity', 'fill']),
      ...(byLayer === undefined ? null : { byLayer: readByLayer(byLayer) }),
    })
    // The insertion point is the top left corner, which the table turns about its middle.
    const corner = placeByPoint({ width: made.width, height: made.height, rotation }, { x: 0, y: 0 }, at)
    const table = { ...made, ...corner }
    // It has to be a table the editor can save and read again, or one broken file would lock up the whole drawing.
    const [read] = deserializeEditorDocument(serializeEditorDocument({ ...createEmptyEditorDocument(), elements: [table] })).elements
    return read.type === 'table' ? table : null
  } catch {
    return null
  }
}

/** The object with only these of its names. */
function only<T extends object>(source: T, names: readonly (keyof T & string)[]): T {
  return Object.fromEntries(names.filter((name) => source[name] !== undefined).map((name) => [name, source[name]])) as T
}

/** `byLayer` as the file says it; throws where it is not one. */
function readByLayer(value: unknown): ByLayer {
  const looks = ['color', 'lineType', 'lineWeight'] as const
  if (typeof value !== 'object' || value === null || looks.some((name) => !['boolean', 'undefined'].includes(typeof (value as ByLayer)[name]))) {
    throw new Error('byLayer must say yes or no.')
  }
  return only(value as ByLayer, looks)
}

/** Colour by index and by value, and the line's width, with what each means when it is left out. */
function LOOKS(): [number, number][] {
  return [[62, 256], [420, -1], [370, -1]]
}

/** The codes that say where an entity is, how it looks and what it says, with what each means when it is left out. */
const SAID: Record<string, readonly [number, number][]> = {
  LINE: [[10, 0], [20, 0], [11, 0], [21, 0], ...LOOKS()],
  TEXT: [[10, 0], [20, 0], [40, 0], [50, 0], [72, 0], ...LOOKS()],
  MTEXT: [[10, 0], [20, 0], [40, 0], [41, 0], [50, 0], [71, 1], ...LOOKS()],
}

interface Said {
  type: string
  numbers: number[]
  words: string
}

function said({ type, groups }: RawEntity): Said {
  const value = (code: number) => groups.find((group) => group.code === code)?.value
  return {
    type,
    numbers: (SAID[type] ?? []).map(([code, usual]) => Number(value(code) ?? usual)),
    // The layer goes with the words: both have to be the same letter for letter.
    words: `${(value(8) ?? '0').trim().toUpperCase()}\n${
      type === 'LINE' ? '' : groups.filter((group) => group.code === 3 || group.code === 1).map((group) => group.value.trimEnd()).join('')
    }`,
  }
}

/**
 * Whether the block still holds exactly what the table draws. Another program may have changed a line or a word in it,
 * and then the definition that came along is out of date. The table is written again by the same writer and the two are
 * compared, whatever their order; `read` takes the entities of the table's block out of the written file.
 */
export function blockShows(
  block: readonly RawEntity[],
  table: TableElement,
  layers: readonly EditorLayer[],
  read: (dxf: string) => readonly RawEntity[],
): boolean {
  const { dxf } = writeModernDxf({ ...createEmptyEditorDocument(), layers: [...layers], elements: [{ ...table, rotation: 0 }] })
  const left = block.map(said)
  const expected = read(dxf).map(said)
  if (left.length !== expected.length) return false
  return expected.every((wanted) => {
    const found = left.findIndex(
      (entry) =>
        entry.type === wanted.type &&
        entry.words === wanted.words &&
        entry.numbers.every((number, index) => Math.abs(number - wanted.numbers[index]) <= 1e-3),
    )
    if (found >= 0) left.splice(found, 1)
    return found >= 0
  })
}

export interface ReadAcadTable {
  columns: number[]
  rows: number[]
  cells: TableElement['cells']
  /** Cells that hold a block, not words. */
  left: boolean
}

/**
 * What an ACAD_TABLE says of its rows, columns, words and merged cells; null where the numbers do not agree. Only the
 * group codes of the DXF reference are read, and not its styles. `words` turns a cell's formatted text into lines.
 */
export function readAcadTable({ groups }: RawEntity, words: (text: string) => string): ReadAcadTable | null {
  const start = groups.findIndex((group) => group.code === 100 && group.value.trim() === 'AcDbTable')
  if (start < 0) return null
  const body = groups.slice(start)
  const first = body.findIndex((group) => group.code === 171)
  const head = first < 0 ? body : body.slice(0, first)
  const count = (code: number) => Number(head.find((group) => group.code === code)?.value)
  const sizes = (code: number) => head.filter((group) => group.code === code).map((group) => Number(group.value))
  const rows = sizes(141)
  const columns = sizes(142)
  if (first < 0 || rows.length !== count(91) || columns.length !== count(92)) return null

  const chunks: { code: number; value: string }[][] = []
  for (const group of body.slice(first)) {
    if (group.code === 171) chunks.push([])
    chunks[chunks.length - 1].push(group)
  }
  if (chunks.length !== rows.length * columns.length) return null

  let left = false
  const cells: TableElement['cells'][number][] = []
  for (const [index, chunk] of chunks.entries()) {
    const value = (code: number) => chunk.find((group) => group.code === code)?.value
    // 173: covered by a merged cell; 175 and 176: how many columns and rows the first one takes.
    if (Number(value(173) ?? 0) === 1) continue
    const colSpan = Math.max(1, Number(value(175) ?? 1))
    const rowSpan = Math.max(1, Number(value(176) ?? 1))
    if (Number(value(171)) !== 1) left = true
    // Newer files give the text under 302, older ones under 1 with what is over 250 characters in 2 before it.
    const newer = chunk.filter((group) => group.code === 302).map((group) => group.value)
    const older = chunk.filter((group) => group.code === 2 || group.code === 1).map((group) => group.value)
    const text = words((newer.length ? newer : older).join(''))
    if (text === '' && rowSpan === 1 && colSpan === 1) continue
    cells.push({
      row: Math.floor(index / columns.length),
      col: index % columns.length,
      text,
      ...(rowSpan > 1 ? { rowSpan } : null),
      ...(colSpan > 1 ? { colSpan } : null),
    })
  }
  return { columns, rows, cells, left }
}
