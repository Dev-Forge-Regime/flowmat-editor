/** What a typed command does: the name of a tool of the editor, or of one of its other actions. */
export type CommandName =
  | 'line' | 'polyline' | 'circle' | 'ellipse' | 'arc' | 'polygon' | 'rectangle' | 'text' | 'mtext' | 'insert' | 'leader' | 'xline' | 'ray' | 'point' | 'spline' | 'wipeout' | 'underlay' | 'table' | 'divide' | 'measure-place' | 'lengthen' | 'array-path'
  | 'move' | 'copy' | 'rotate' | 'scale' | 'mirror' | 'offset' | 'trim' | 'extend' | 'fillet' | 'chamfer' | 'stretch'
  | 'break' | 'array' | 'erase' | 'join' | 'hatch'
  | 'dimension-linear' | 'dimension-aligned' | 'dimension-radius' | 'dimension-diameter' | 'dimension-ordinate' | 'dimension-angle'
  | 'dimension-continue' | 'dimension-baseline'
  | 'matchprop' | 'align'
  | 'copyclip' | 'cutclip' | 'pasteclip' | 'copybase'
  | 'selectsimilar' | 'gridsnap'
  | 'select' | 'measure' | 'undo' | 'redo' | 'zoom-extents' | 'layers' | 'print' | 'find' | 'qselect' | 'overkill' | 'purge' | 'osnap' | 'dimstyle' | 'properties' | 'bedit'

/** Full names and the short ones AutoCAD users know, for the commands there are. */
const COMMANDS: Record<CommandName, readonly string[]> = {
  line: ['line', 'l'],
  polyline: ['pline', 'pl', 'polyline'],
  circle: ['circle', 'c'],
  ellipse: ['ellipse', 'el'],
  arc: ['arc', 'a'],
  polygon: ['polygon', 'pol'],
  rectangle: ['rectang', 'rec', 'rectangle'],
  text: ['text', 'dtext', 'dt'],
  mtext: ['mtext', 'mt', 't'],
  insert: ['insert', 'i'],
  leader: ['leader', 'le'],
  xline: ['xline', 'xl'],
  ray: ['ray'],
  point: ['point', 'po'],
  spline: ['spline', 'spl'],
  wipeout: ['wipeout'],
  underlay: ['imageattach', 'iat', 'attach', 'image', 'im'],
  table: ['table', 'tb'],
  move: ['move', 'm'],
  copy: ['copy', 'co', 'cp'],
  rotate: ['rotate', 'ro'],
  scale: ['scale', 'sc'],
  mirror: ['mirror', 'mi'],
  offset: ['offset', 'o'],
  trim: ['trim', 'tr'],
  extend: ['extend', 'ex'],
  fillet: ['fillet', 'f'],
  chamfer: ['chamfer', 'cha'],
  stretch: ['stretch', 's'],
  break: ['break', 'br'],
  array: ['array', 'ar'],
  erase: ['erase', 'e'],
  join: ['join', 'j'],
  hatch: ['hatch', 'h', 'bh'],
  'dimension-linear': ['dimlinear', 'dli'],
  'dimension-aligned': ['dimaligned', 'dal'],
  'dimension-radius': ['dimradius', 'dra'],
  'dimension-diameter': ['dimdiameter', 'ddi'],
  'dimension-ordinate': ['dimordinate', 'dor'],
  'dimension-angle': ['dimangular', 'dan'],
  'dimension-continue': ['dimcontinue', 'dco'],
  'dimension-baseline': ['dimbaseline', 'dba'],
  matchprop: ['matchprop', 'ma', 'painter'],
  align: ['align', 'al'],
  copyclip: ['copyclip'],
  cutclip: ['cutclip'],
  pasteclip: ['pasteclip'],
  copybase: ['copybase'],
  selectsimilar: ['selectsimilar'],
  gridsnap: ['snap', 'sn'],
  select: ['select'],
  measure: ['dist', 'di'],
  divide: ['divide', 'div'],
  'measure-place': ['measure', 'me'],
  lengthen: ['lengthen', 'len'],
  'array-path': ['arraypath', 'arp'],
  undo: ['undo', 'u'],
  redo: ['redo'],
  'zoom-extents': ['zoom', 'z', 'ze'],
  layers: ['layer', 'la', 'layers'],
  find: ['find'],
  qselect: ['qselect', 'qse'],
  overkill: ['overkill'],
  purge: ['purge', 'pu'],
  osnap: ['osnap', 'os'],
  dimstyle: ['dimstyle', 'd', 'ddim'],
  properties: ['properties', 'pr', 'ch', 'mo', 'props'],
  bedit: ['bedit', 'be'],
  print: ['plot', 'print'],
}

const BY_WORD = new Map(Object.entries(COMMANDS).flatMap(([name, words]) => words.map((word) => [word, name as CommandName])))

// The keys of the two-set Korean keyboard, by where Hangul puts each letter in a syllable.
const LEADING = ['r', 'R', 's', 'e', 'E', 'f', 'a', 'q', 'Q', 't', 'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g']
const VOWELS = ['k', 'o', 'i', 'O', 'j', 'p', 'u', 'P', 'h', 'hk', 'ho', 'hl', 'y', 'n', 'nj', 'np', 'nl', 'b', 'm', 'ml', 'l']
const TRAILING = ['', 'r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'qt', 't', 'T', 'd', 'w', 'c', 'z', 'x', 'v', 'g']
/** A letter on its own, from ㄱ (U+3131) on. */
const ALONE = [
  'r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'E', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'Q', 'qt', 't', 'T', 'd',
  'w', 'W', 'c', 'z', 'x', 'v', 'g', ...VOWELS,
]

/** What the same keys would have typed with the keyboard in English: `ㅣ` is `l`, and `채` is `co`. */
export function toEnglishKeys(text: string): string {
  return Array.from(text, (char) => {
    const code = char.codePointAt(0)!
    if (code >= 0x3131 && code <= 0x3163) return ALONE[code - 0x3131]
    if (code < 0xac00 || code > 0xd7a3) return char
    const at = code - 0xac00
    return LEADING[Math.floor(at / 588)] + VOWELS[Math.floor((at % 588) / 28)] + TRAILING[at % 28]
  }).join('')
}

/** The command a typed word names, in either keyboard language; null for no command. */
export function findCommand(word: string): CommandName | null {
  return BY_WORD.get(toEnglishKeys(word.trim()).toLowerCase()) ?? null
}
