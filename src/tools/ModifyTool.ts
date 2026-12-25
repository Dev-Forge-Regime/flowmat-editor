import { inWording } from '../model/DimensionStyles'
import { dividePlaces, lengthenElement, lengthenProblem, measuredPath, measurePlaces, shareAlong, type Lengthening, type PlacingProblem } from '../edit/Divide'
import { placeAlong, type PlacingOptions } from '../model/PathPlacing'
import { chamferLines, filletCorners, filletLines } from '../edit/Fillet'
import { offsetElement } from '../edit/Offset'
import { arrayPath, type PathArray, arrayPolar, mirrorElements, rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { breakElement, extendElement, trimElement } from '../edit/Trim'
import { stretchElements } from '../edit/Stretch'
import { matchProperties } from '../edit/Match'
import { normalizeBox } from '../geometry/Box2'
import { translateElement } from '../geometry/Transform'
import type { Vec2 } from '../geometry/Vec2'
import { parseLength, parsePointInput } from '../input/PointInput'
import { recomputeBoundLines } from '../model/ConnectorSync'
import { updateAnchoredDimensions } from '../model/DimensionAnchors'
import { relinkAnchors } from '../model/ElementRefs'
import type { EditorDocument } from '../model/EditorDocument'
import type { EditorElement, ElementBinding } from '../model/EditorElement'
import { cloneEditorElement } from '../model/EditorElementClone'
import { getDrawnElements, pickElement } from '../model/Block'
import { applyLayers } from '../model/EditorLayer'
import { createElementId, type ElementId } from '../model/ElementId'

export type ModifyCommand =
  | { type: 'move' | 'copy' | 'rotate' | 'scale' }
  /** MATCHPROP: a source, the one selected or the first clicked, then what gets its looks. */
  | { type: 'matchprop' }
  /** ALIGN: moves and turns the selection by where one or two of its points should go. */
  | { type: 'align' }
  /** The originals stay unless `eraseSource` is set. */
  | { type: 'mirror'; eraseSource?: boolean }
  | { type: 'offset'; distance: number }
  | { type: 'trim' | 'extend' | 'break' }
  /** Moves the points in a box given by two corners. */
  | { type: 'stretch' }
  /** Copies of the selection round a point. */
  | { type: 'array-polar'; count: number; angle?: number }
  | { type: 'fillet'; radius: number }
  /** DIVIDE and MEASURE: points, or a block, along the object clicked. */
  | ({ type: 'divide'; count: number } & PlacingOptions)
  | ({ type: 'measure-place'; length: number } & PlacingOptions)
  | { type: 'lengthen'; change: Lengthening }
  /** ARRAYPATH: copies of the selection along the object clicked. */
  | ({ type: 'array-path' } & Omit<PathArray, 'fromEnd'>)
  | { type: 'chamfer'; firstDistance: number; secondDistance: number }

export interface ModifyState {
  command: ModifyCommand
  /** What move, copy, rotate, scale and mirror act on. */
  selection: readonly ElementId[]
  /** Points given so far. */
  points: readonly Vec2[]
  /** The object picked first, for offset, fillet and chamfer. */
  picked: { id: ElementId; point: Vec2 } | null
}

/** What the tool waits for, for a prompt in the app's own words. */
export type ModifyStep =
  | 'select'
  | 'base-point'
  | 'destination'
  | 'angle'
  | 'reference-point'
  | 'factor'
  | 'mirror-first'
  | 'mirror-second'
  | 'object'
  | 'side'
  | 'second-object'
  | 'window-first'
  | 'window-opposite'
  | 'break-second'
  | 'array-center'
  | 'source-object'
  | 'match-object'
  | 'source-point'
  | 'target-point'
  | 'second-source'
  | 'second-target'
  | 'align-scale'

export interface ModifyResult {
  state: ModifyState
  /** The same object as was given when nothing changed. */
  document: EditorDocument
  /** Why DIVIDE, MEASURE or LENGTHEN did nothing with the object clicked. */
  refused?: PlacingProblem
}

export interface ModifyPick {
  /** How near an object a click has to be, in canvas units. */
  tolerance?: number
}

export function startModify(command: ModifyCommand, selection: readonly ElementId[] = []): ModifyState {
  // With one object selected, MATCHPROP takes its looks from it.
  const picked = command.type === 'matchprop' && selection.length === 1 ? { id: selection[0], point: { x: 0, y: 0 } } : null
  return { command, selection: [...selection], points: [], picked }
}

export function getModifyStep(state: ModifyState): ModifyStep {
  const { command, points, picked, selection } = state
  switch (command.type) {
    case 'trim':
    case 'extend':
    case 'divide':
    case 'measure-place':
    case 'lengthen':
      return 'object'
    case 'break':
      return picked ? 'break-second' : 'object'
    case 'stretch':
      return points.length === 0 ? 'window-first' : points.length === 1 ? 'window-opposite' : points.length === 2 ? 'base-point' : 'destination'
    case 'offset':
      return picked ? 'side' : 'object'
    case 'fillet':
    case 'chamfer':
      return picked ? 'second-object' : 'object'
    case 'matchprop':
      return picked ? 'match-object' : 'source-object'
  }
  if (selection.length === 0) return 'select'
  switch (command.type) {
    case 'move':
    case 'copy':
      return points.length === 0 ? 'base-point' : 'destination'
    case 'rotate':
      return points.length === 0 ? 'base-point' : 'angle'
    case 'scale':
      return points.length === 0 ? 'base-point' : points.length === 1 ? 'reference-point' : 'factor'
    case 'array-polar':
      return 'array-center'
    case 'array-path':
      return 'object'
    case 'mirror':
      return points.length === 0 ? 'mirror-first' : 'mirror-second'
    case 'align':
      return (['source-point', 'target-point', 'second-source', 'second-target'] as const)[points.length] ?? 'align-scale'
  }
}

/** A click or other given point. Locked elements and those on hidden layers are left alone. */
export function modifyAt(
  state: ModifyState,
  document: EditorDocument,
  point: Vec2,
  options: ModifyPick = {},
): ModifyResult {
  return following(document, editAt(state, document, point, options))
}

/** Dimensions that hang on what a command changed are measured again, as part of the same change. */
function following(before: EditorDocument, result: ModifyResult): ModifyResult {
  return result.document === before ? result : { ...result, document: updateAnchoredDimensions(before, result.document) }
}

function editAt(state: ModifyState, document: EditorDocument, point: Vec2, options: ModifyPick): ModifyResult {
  const unchanged = { state, document }
  const step = getModifyStep(state)
  const { command, points } = state

  switch (step) {
    case 'select':
    case 'align-scale':
      return unchanged
    case 'source-point':
    case 'target-point':
    case 'second-source':
    case 'second-target':
      return { state: { ...state, points: [...points, point] }, document }
    case 'base-point':
    case 'reference-point':
    case 'mirror-first':
    case 'window-first':
    case 'window-opposite':
      return { state: { ...state, points: [...points, point] }, document }
    case 'array-center': {
      if (command.type !== 'array-polar') return unchanged
      const elements = chosen(state, document)
      if (elements.length === 0) return unchanged
      return {
        state: finished(state),
        document: add(document, (nextId) => arrayPolar(elements, { center: point, count: command.count, angle: command.angle }, nextId)),
      }
    }
    case 'break-second': {
      const target = document.elements.find((element) => element.id === state.picked!.id)
      if (!target) return { state: finished(state), document }
      let next = document
      const withSecond = add(document, (nextId) => {
        const pieces = breakElement(target, state.picked!.point, point, nextId)
        if (!pieces) return []
        next = {
          ...document,
          elements: document.elements.flatMap((element) =>
            element.id === target.id ? pieces.map((piece) => ({ ...piece, order: target.order })) : [element],
          ),
        }
        return pieces.slice(1)
      })
      return {
        state: finished(state),
        document: next === document ? document : { ...next, nextElementSeq: withSecond.nextElementSeq },
      }
    }
    case 'destination': {
      if (command.type === 'stretch') {
        const [a, b, base] = points
        const box = normalizeBox({ x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y })
        const by = { x: point.x - base.x, y: point.y - base.y }
        const allowed = new Set(editable(document).map((element) => element.id))
        const moved = new Map(
          stretchElements(document.elements.filter((element) => allowed.has(element.id)), box, by)
            .map((element) => [element.id, element]),
        )
        const changed = document.elements.filter((element) => moved.has(element.id) && moved.get(element.id) !== element)
        const next = { ...document, elements: document.elements.map((element) => moved.get(element.id) ?? element) }
        return {
          state: finished(state),
          document: changed.length === 0 ? document : recomputeBoundLines(next, changed.map((element) => element.id)),
        }
      }
      const by = { x: point.x - points[0].x, y: point.y - points[0].y }
      // Copy goes on from the same base point; move is done.
      return command.type === 'copy'
        ? { state, document: copyBy(state, document, by) }
        : { state: finished(state), document: change(state, document, (elements) => moveBy(elements, by)) }
    }
    case 'angle': {
      const base = points[0]
      if (point.x === base.x && point.y === base.y) return unchanged
      return turn(state, document, (Math.atan2(point.y - base.y, point.x - base.x) * 180) / Math.PI)
    }
    case 'factor': {
      const [base, reference] = points
      const was = Math.hypot(reference.x - base.x, reference.y - base.y)
      return grow(state, document, Math.hypot(point.x - base.x, point.y - base.y) / was)
    }
    case 'mirror-second':
      return mirror(state, document, point)
    default:
      return pick(state, document, point, options.tolerance ?? 6)
  }
}

/**
 * Typed input: a point wherever one is awaited, degrees (counterclockwise) for an angle, a number for a factor.
 * Null when the text is not understood here.
 */
export function modifyTyped(
  state: ModifyState,
  document: EditorDocument,
  text: string,
  cursor?: Vec2,
): ModifyResult | null {
  const result = editTyped(state, document, text, cursor)
  return result && following(document, result)
}

function editTyped(state: ModifyState, document: EditorDocument, text: string, cursor?: Vec2): ModifyResult | null {
  const step = getModifyStep(state)
  if (step === 'select' || step === 'object' || step === 'second-object' || step === 'source-object' || step === 'match-object') {
    return null
  }
  const word = text.trim().toLowerCase()
  if (step === 'align-scale') {
    // Enter alone says no.
    return word === '' || word === 'n' || word === 'no' ? align(state, document, false)
      : word === 'y' || word === 'yes' ? align(state, document, true)
      : null
  }
  if (step === 'second-source' && word === '') return align(state, document, false)
  if (step === 'break-second' && text.trim() === '@') return modifyAt(state, document, state.picked!.point)
  if (step === 'angle' || step === 'factor') {
    const value = parseLength(text)
    if (value !== null) {
      if (step === 'angle') return turn(state, document, -value)
      return value > 0 ? grow(state, document, value) : null
    }
  }
  const from =
    state.command.type === 'stretch' ? state.points[2]
      : state.command.type === 'align' ? state.points[state.points.length - 1]
        : state.points[0]
  const point = parsePointInput(text, { from, cursor, units: document.units })
  return point ? modifyAt(state, document, point) : null
}

function finished(state: ModifyState): ModifyState {
  return { ...state, points: [], picked: null }
}

function editable(document: EditorDocument): EditorElement[] {
  return applyLayers(document.elements, document.layers).filter((element) => !element.hidden && !element.locked)
}

/** The selected elements that may be changed, as the document holds them. */
function chosen(state: ModifyState, document: EditorDocument): EditorElement[] {
  const allowed = new Set(editable(document).map((element) => element.id))
  const selected = new Set(state.selection)
  return document.elements.filter((element) => selected.has(element.id) && allowed.has(element.id))
}

/** Replaces the chosen elements with what `edit` makes of them, and lets bound lines follow. */
function change(
  state: ModifyState,
  document: EditorDocument,
  edit: (elements: EditorElement[]) => EditorElement[],
): EditorDocument {
  const elements = chosen(state, document)
  if (elements.length === 0) return document
  const edited = new Map(edit(elements).map((element) => [element.id, element]))
  const next = { ...document, elements: document.elements.map((element) => edited.get(element.id) ?? element) }
  return recomputeBoundLines(next, [...edited.keys()])
}

function moveBy(elements: readonly EditorElement[], by: Vec2): EditorElement[] {
  const moving = new Set(elements.map((element) => element.id))
  const keep = (binding: ElementBinding | null | undefined) => (binding && !moving.has(binding.elementId) ? null : binding)
  return elements.map((element) => {
    const moved = translateElement(element, by)
    if (moved.type !== 'line') return moved
    return {
      ...moved,
      ...(moved.startBinding === undefined ? null : { startBinding: keep(moved.startBinding) }),
      ...(moved.endBinding === undefined ? null : { endBinding: keep(moved.endBinding) }),
    }
  })
}

/** Adds elements under new ids, on top. */
function add(document: EditorDocument, made: (nextId: () => ElementId) => EditorElement[]): EditorDocument {
  const taken = new Set(document.elements.map((element) => element.id))
  let sequence = Math.max(1, document.nextElementSeq)
  const nextId = () => {
    while (taken.has(createElementId(sequence, 'shape'))) sequence += 1
    const id = createElementId(sequence, 'shape')
    taken.add(id)
    return id
  }
  const added = made(nextId)
  if (added.length === 0) return document
  let order = Math.max(0, ...document.elements.map((element) => element.order))
  return {
    ...document,
    elements: [...document.elements, ...added.map((element) => ({ ...element, order: (order += 1) }))],
    nextElementSeq: sequence + 1,
  }
}

function unbound(element: EditorElement): EditorElement {
  return element.type === 'line' ? { ...element, startBinding: null, endBinding: null } : element
}

function copyBy(state: ModifyState, document: EditorDocument, by: Vec2): EditorDocument {
  return add(document, (nextId) => {
    const originals = chosen(state, document)
    return relinkAnchors(originals.map((element) => unbound(cloneEditorElement(element, nextId(), 0, by))), originals)
  })
}

function turn(state: ModifyState, document: EditorDocument, degrees: number): ModifyResult {
  return {
    state: finished(state),
    document: change(state, document, (elements) => rotateElementsAbout(elements, state.points[0], degrees)),
  }
}

function grow(state: ModifyState, document: EditorDocument, factor: number): ModifyResult {
  if (!(factor > 0) || !Number.isFinite(factor)) return { state, document }
  return {
    state: finished(state),
    document: change(state, document, (elements) => scaleElementsAbout(elements, state.points[0], factor)),
  }
}

function mirror(state: ModifyState, document: EditorDocument, second: Vec2): ModifyResult {
  const [first] = state.points
  if (first.x === second.x && first.y === second.y) return { state, document }
  const erase = state.command.type === 'mirror' && state.command.eraseSource
  return {
    state: finished(state),
    document: erase
      ? change(state, document, (elements) => mirrorElements(elements, first, second))
      : add(document, (nextId) =>
          mirrorElements(chosen(state, document), first, second).map((element) => unbound({ ...element, id: nextId(), parentId: null })),
        ),
  }
}

/** Moves the selection so that the first point lands on its target, and turns it so that the second lines up. */
function align(state: ModifyState, document: EditorDocument, scale: boolean): ModifyResult {
  const [source, target, second, toward] = state.points
  if (!source || !target) return { state, document }
  const next = change(state, document, (elements) => {
    const moved = moveBy(elements, { x: target.x - source.x, y: target.y - source.y })
    if (!second || !toward) return moved
    const was = { x: second.x - source.x, y: second.y - source.y }
    const will = { x: toward.x - target.x, y: toward.y - target.y }
    const [short, long] = [Math.hypot(was.x, was.y), Math.hypot(will.x, will.y)]
    if (!(short > 0 && long > 0)) return moved
    const degrees = ((Math.atan2(will.y, will.x) - Math.atan2(was.y, was.x)) * 180) / Math.PI
    const turned = degrees === 0 ? moved : rotateElementsAbout(moved, target, degrees)
    return scale ? scaleElementsAbout(turned, target, long / short) : turned
  })
  return { state: finished(state), document: next }
}

/** A click that picks an object, or the side for an offset. */
function pick(state: ModifyState, document: EditorDocument, point: Vec2, tolerance: number): ModifyResult {
  const unchanged = { state, document }
  const { command, picked } = state
  const byId = (id: ElementId) => document.elements.find((element) => element.id === id)

  if (command.type === 'offset' && picked) {
    const source = byId(picked.id)
    const next = source
      ? add(document, (nextId) => {
          const copy = offsetElement(source, command.distance, point, nextId())
          return copy ? [copy] : []
        })
      : document
    return { state: finished(state), document: next }
  }

  const target = pickElement(document, point, tolerance)
  if (command.type === 'divide' || command.type === 'measure-place') {
    if (!target) return { state, document }
    const refuse = (refused: PlacingProblem) => ({ state, document, refused })
    const path = measuredPath(target)
    if (!path) return refuse('object')
    if (command.type === 'divide' && !(Number.isInteger(command.count) && command.count >= 2)) return refuse('count')
    if (command.type === 'measure-place' && !(command.length > 0)) return refuse('value')
    // MEASURE goes from the end nearer the click, as AutoCAD does; DIVIDE has no end to go from.
    const places =
      command.type === 'divide' ? dividePlaces(path, command.count) : measurePlaces(path, command.length, !path.closed && shareAlong(target, point) > 0.5)
    if (!places) return refuse('count')
    if (places.length === 0) return refuse('length')
    const { type: _, ...options } = command
    return { state, document: placeAlong(document, places, options) }
  }
  if (command.type === 'array-path') {
    if (!target) return { state, document }
    const refuse = (refused: PlacingProblem) => ({ state, document, refused })
    const elements = chosen(state, document)
    // What is being arrayed cannot also be what it runs along.
    const path = state.selection.includes(target.id) ? null : measuredPath(target)
    if (!path || elements.length === 0) return refuse('object')
    // From the end nearer the click.
    const fromEnd = !path.closed && shareAlong(target, point) > 0.5
    let fits = true
    const next = add(document, (nextId) => {
      const made = arrayPath(elements, path, { ...command, fromEnd }, nextId)
      fits = made !== null
      return made ?? []
    })
    return fits ? { state: finished(state), document: next } : refuse(command.count !== undefined ? 'count' : 'length')
  }
  if (command.type === 'lengthen') {
    if (!target) return { state, document }
    const made = lengthenElement(target, point, command.change)
    return made
      ? { state, document: { ...document, elements: document.elements.map((element) => (element.id === made.id ? made : element)) } }
      : { state, document, refused: lengthenProblem(target, point, command.change)! }
  }
  if (!target) return unchanged
  if (command.type === 'matchprop') {
    if (!picked) return { state: { ...state, picked: { id: target.id, point } }, document }
    const source = byId(picked.id)
    if (!source) return { state: finished(state), document }
    let made = matchProperties(source, target)
    // A leader has no wording of its own to hand on: the style it brings says it.
    const brought = source.type === 'leader' ? document.dimensionStyles?.find((style) => style.id === source.styleId) : undefined
    if (brought && made.type === 'dimension') made = inWording(made, brought)
    return made === target
      ? unchanged
      : { state, document: { ...document, elements: document.elements.map((element) => (element === target ? made : element)) } }
  }
  const replace = (made: readonly EditorElement[]): EditorDocument => ({
    ...document,
    elements: document.elements.flatMap((element) => (element.id === target.id ? made : [element])),
  })

  switch (command.type) {
    case 'offset':
    case 'break':
      return { state: { ...state, picked: { id: target.id, point } }, document }
    case 'trim': {
      // The pieces of a symbol carry its id, so a symbol clicked itself is not taken as a cutter of itself.
      const cutters = getDrawnElements(document)
      // The first piece keeps the target's place and id; a second one gets a new id.
      let next = document
      const withSecond = add(document, (nextId) => {
        const pieces = trimElement(target, cutters, point, nextId)
        if (!pieces) return []
        next = replace(pieces.map((piece) => ({ ...piece, order: target.order })))
        return pieces.slice(1)
      })
      return { state, document: next === document ? document : { ...next, nextElementSeq: withSecond.nextElementSeq } }
    }
    case 'extend': {
      const longer = extendElement(target, getDrawnElements(document), point)
      return longer ? { state, document: replace([longer]) } : unchanged
    }
    case 'fillet':
    case 'chamfer': {
      if (command.type === 'fillet' && !picked && target.type !== 'line') {
        const rounded = filletCorners(target, command.radius)
        return rounded ? { state, document: replace([rounded]) } : unchanged
      }
      if (target.type !== 'line') return unchanged
      if (!picked) return { state: { ...state, picked: { id: target.id, point } }, document }
      const other = byId(picked.id)
      if (!other || other.type !== 'line') return { state: finished(state), document }
      let joined = null as ReturnType<typeof filletLines>
      const withCorner = add(document, (nextId) => {
        const a = { line: other, pick: picked.point }
        const b = { line: target, pick: point }
        joined =
          command.type === 'fillet'
            ? filletLines(a, b, command.radius, nextId())
            : chamferLines(a, b, command.firstDistance, command.secondDistance, nextId())
        return joined?.corner ? [joined.corner] : []
      })
      if (!joined) return { state: finished(state), document }
      const { first, second } = joined
      return {
        state: finished(state),
        document: {
          ...withCorner,
          elements: withCorner.elements.map((element) =>
            element.id === first.id ? first : element.id === second.id ? second : element,
          ),
        },
      }
    }
    default:
      return unchanged
  }
}
