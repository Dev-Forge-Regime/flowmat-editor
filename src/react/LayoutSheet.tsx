import type { ImageUrls } from '../renderer/svg/ImageUrls'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { EditorDocument } from '../model/EditorDocument'
import { LAYOUT_LIMITS, paperSizeOf, type Layout, type Viewport } from '../model/Layout'
import { toSvgLayout } from '../renderer/svg/SvgLayout'
import { clientToViewBox } from './SvgEditorSurface'
import { millimetresOf, newViewport, showingAll } from './layoutWindows'

export type ViewportLabel =
  | 'layout-preview' | 'layout-viewport' | 'layout-add-viewport' | 'layout-remove-viewport' | 'layout-x' | 'layout-y' | 'layout-width'
  | 'layout-height' | 'layout-scale' | 'layout-pan' | 'layout-lock' | 'layout-hidden' | 'layout-show-all' | 'layout-no-units'

/** The smallest a window is made by dragging or typing, in millimetres. */
const LEAST = 10
type Box = Pick<Viewport, 'x' | 'y' | 'width' | 'height'>

/** A window moved or sized, kept on the paper where it can be. */
function kept(box: Box, paper: { width: number; height: number }): Box {
  const width = Math.max(LEAST, box.width)
  const height = Math.max(LEAST, box.height)
  const within = (value: number, room: number) => Math.min(Math.max(value, Math.min(0, room)), Math.max(0, room))
  const round = (value: number) => Math.round(value * 100) / 100
  return { x: round(within(box.x, paper.width - width)), y: round(within(box.y, paper.height - height)), width: round(width), height: round(height) }
}

/**
 * What a window would show with its view moved, three windows wide and high so that there is something to draw in from
 * each side. Made once, as a drag of the view starts.
 */
function around(document: EditorDocument, layout: Layout, viewport: Viewport, images?: ImageUrls): string {
  const paper = { width: viewport.width * 3, height: viewport.height * 3 }
  const view = { ...viewport, x: 0, y: 0, ...paper }
  const sheet: Layout = { ...layout, paper, viewports: [view], elements: [] }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toSvgLayout({ ...document, layouts: [sheet] }, sheet.id, { images })!.svg)}`
}

/** A number to be typed; taken on Enter or on leaving the field, and only if it can be read and is allowed. */
function NumberField({ label, value, disabled, read, onValue }: {
  label: string
  value: number
  disabled?: boolean
  read?: (typed: string) => number
  onValue: (value: number) => void
}) {
  const said = String(Number(value.toFixed(4)))
  const [typed, setTyped] = useState(said)
  // Changed from elsewhere, the field says the new value; it stays the same field, so the focus stays on it.
  const [seen, setSeen] = useState(said)
  if (seen !== said) {
    setSeen(said)
    setTyped(said)
  }
  const submit = () => {
    const next = (read ?? Number)(typed.trim())
    // What is kept may not be what was typed: the field says the drawing's value, the new one when it comes.
    setTyped(said)
    if (typed.trim() !== '' && Number.isFinite(next) && next !== value) onValue(next)
  }
  return (
    <label>
      {label}{' '}
      <input
        size={6}
        inputMode="decimal"
        value={typed}
        disabled={disabled}
        data-settled={typed === said || undefined}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => event.key === 'Enter' && submit()}
      />
    </label>
  )
}

/** A sheet with its windows, which can be added, moved, sized, scaled, locked and told which layers not to show. */
export function LayoutSheet({ document, layout, labels, readOnly, onChange, tools, images }: {
  images?: ImageUrls
  document: EditorDocument
  layout: Layout
  labels: Record<ViewportLabel, string>
  readOnly?: boolean
  onChange: (layout: Layout) => void
  /** The sheet's other controls, which stand in one row with those of its windows where there is room. */
  tools?: ReactNode
}) {
  const size = paperSizeOf(layout)
  // An image: it scales to the space there is, and nothing in the drawing's words can run.
  const source = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toSvgLayout(document, layout.id, { images })!.svg)}`, [document, layout.id, images])
  const [chosenId, setChosen] = useState<string | null>(null)
  const chosen = layout.viewports.find((viewport) => viewport.id === chosenId)
  // Decided as a window is chosen, so that its fields do not jump while it is moved: away from it, above or below.
  const [placed, setPlaced] = useState<{ id: string | null; below: boolean }>({ id: null, below: true })
  if (chosen && placed.id !== chosen.id) setPlaced({ id: chosen.id, below: chosen.y + chosen.height / 2 < size.height / 2 })
  /** The window whose view is moved, not itself, by dragging it and by the arrows. A locked view stays. */
  const [panningId, setPanning] = useState<string | null>(null)
  // It ends with the choice: another window, or none, is moved as usual.
  if (panningId !== null && chosen?.id !== panningId) setPanning(null)
  const panning = !readOnly && chosen && chosen.id === panningId && !chosen.locked ? chosen.id : null
  /** A view while it is dragged, in millimetres of paper from where it was. */
  const [shift, setShift] = useState<{ id: string; from: { x: number; y: number }; by: { x: number; y: number }; picture: string } | null>(null)
  /** A window while it is dragged: put in the drawing when let go. */
  const [drag, setDrag] = useState<{ id: string; from: { x: number; y: number }; box: Box; size: boolean; now: Box } | null>(null)

  const addButton = useRef<HTMLButtonElement>(null)
  const windows = useRef(new Map<string, SVGRectElement>())
  const change = (id: string, changes: Partial<Viewport>) => {
    const was = layout.viewports.find((viewport) => viewport.id === id)!
    // Nothing new, such as a value the paper's edge sends back, is not a step to undo.
    if ((Object.keys(changes) as (keyof Viewport)[]).every((key) => JSON.stringify(changes[key]) === JSON.stringify(was[key]))) return
    onChange({ ...layout, viewports: layout.viewports.map((viewport) => (viewport.id === id ? { ...viewport, ...changes } : viewport)) })
  }
  /** Takes a window out; the focus goes to the one after it, or to the button that adds one. */
  const remove = (id: string) => {
    const at = layout.viewports.findIndex((viewport) => viewport.id === id)
    const next = layout.viewports[at + 1] ?? layout.viewports[at - 1]
    setPanning(null)
    if (next) windows.current.get(next.id)?.focus()
    else addButton.current?.focus()
    setChosen(next?.id ?? null)
    onChange({ ...layout, viewports: layout.viewports.filter((viewport) => viewport.id !== id) })
  }

  /** The view moved by so much on the paper: what is shown goes along, the window stays. */
  const pan = (viewport: Viewport, dx: number, dy: number) => {
    const units = viewport.scale / millimetresOf(document)
    change(viewport.id, { center: { x: viewport.center.x - dx * units, y: viewport.center.y - dy * units } })
  }

  /** Escape lets a drag go, or else the moving of a view, or else the window chosen. */
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || (!drag && !shift && !chosen)) return
    event.preventDefault()
    if (drag || shift) {
      setDrag(null)
      setShift(null)
    } else if (panning) setPanning(null)
    else {
      windows.current.get(chosen!.id)?.blur()
      setChosen(null)
    }
  }

  const onPaper = (event: PointerEvent<SVGElement>) => {
    const sheet = event.currentTarget.ownerSVGElement ?? (event.currentTarget as SVGSVGElement)
    return clientToViewBox(sheet.getBoundingClientRect(), size.width, size.height, { x: event.clientX, y: event.clientY })
  }

  function press(event: PointerEvent<SVGElement>, viewport: Viewport, resizing: boolean) {
    if (event.button !== 0) return
    event.stopPropagation()
    setChosen(viewport.id)
    if (readOnly) return
    if (viewport.id === panning && !resizing) {
      event.currentTarget.ownerSVGElement?.setPointerCapture?.(event.pointerId)
      setShift({ id: viewport.id, from: onPaper(event), by: { x: 0, y: 0 }, picture: around(document, layout, viewport, images) })
      return
    }
    const { x, y, width, height } = viewport
    const box = { x, y, width, height }
    event.currentTarget.ownerSVGElement?.setPointerCapture?.(event.pointerId)
    setDrag({ id: viewport.id, from: onPaper(event), box, size: resizing, now: box })
  }

  function move(event: PointerEvent<SVGElement>) {
    if (shift) {
      const at = onPaper(event)
      setShift({ ...shift, by: { x: at.x - shift.from.x, y: at.y - shift.from.y } })
    }
    if (!drag) return
    const at = onPaper(event)
    const [dx, dy] = [at.x - drag.from.x, at.y - drag.from.y]
    const { box } = drag
    // By its corner the window's left and top stay where they are, and it stops at the paper's edge.
    const now = drag.size
      ? kept({ ...box, width: Math.min(box.width + dx, size.width - box.x), height: Math.min(box.height + dy, size.height - box.y) }, size)
      : kept({ ...box, x: box.x + dx, y: box.y + dy }, size)
    setDrag({ ...drag, now: drag.size ? { ...now, x: box.x, y: box.y } : now })
  }

  function release() {
    if (shift) {
      const viewport = layout.viewports.find((entry) => entry.id === shift.id)
      setShift(null)
      if (viewport && !viewport.locked && (shift.by.x !== 0 || shift.by.y !== 0)) pan(viewport, shift.by.x, shift.by.y)
    }
    if (!drag) return
    const { id, box, now } = drag
    setDrag(null)
    if ((['x', 'y', 'width', 'height'] as const).some((key) => now[key] !== box[key])) change(id, now)
  }

  function keyDown(event: KeyboardEvent, viewport: Viewport) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      setChosen(viewport.id)
      return
    }
    if (readOnly) return
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      remove(viewport.id)
      return
    }
    const step = event.shiftKey ? 10 : 1
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
    if (!by) return
    event.preventDefault()
    setChosen(viewport.id)
    if (viewport.id === panning) pan(viewport, by[0], by[1])
    else change(viewport.id, kept({ ...viewport, x: viewport.x + by[0], y: viewport.y + by[1] }, size))
  }

  return (
    <div className="flowmat-drafting-sheet-editor" onKeyDown={escape}>
      <div className="flowmat-drafting-paper-bar">
        {tools}
        {!readOnly && (
          <div className="flowmat-drafting-paper-fields">
            <button
              ref={addButton}
              type="button"
              disabled={layout.viewports.length >= LAYOUT_LIMITS.viewports}
              onClick={() => {
                const made = newViewport(document, layout)
                onChange({ ...layout, viewports: [...layout.viewports, made] })
                setChosen(made.id)
              }}
            >
              {labels['layout-add-viewport']}
            </button>
          </div>
        )}
      </div>
      <div className="flowmat-drafting-paper-view">
        {/* Over the sheet: what appears on choosing a window must not move or resize what is being pointed at. */}
        {!readOnly && chosen && (
          <div key={chosen.id} className={`flowmat-drafting-viewport-fields${placed.below ? ' flowmat-drafting-viewport-fields--below' : ''}`}>
            <NumberField label={labels['layout-x']} value={chosen.x} onValue={(x) => change(chosen.id, kept({ ...chosen, x }, size))} />
            <NumberField label={labels['layout-y']} value={chosen.y} onValue={(y) => change(chosen.id, kept({ ...chosen, y }, size))} />
            <NumberField label={labels['layout-width']} value={chosen.width} onValue={(width) => change(chosen.id, kept({ ...chosen, width }, size))} />
            <NumberField label={labels['layout-height']} value={chosen.height} onValue={(height) => change(chosen.id, kept({ ...chosen, height }, size))} />
            <NumberField
              label={labels['layout-scale']}
              value={chosen.scale}
              disabled={chosen.locked}
              // Typed as 50 or 1:50.
              read={(typed) => {
                const value = Number(typed.replace(/^1\s*:\s*/, ''))
                return value > 0 ? value : Number.NaN
              }}
              onValue={(scale) => change(chosen.id, { scale })}
            />
            {!document.units && <span role="note">{labels['layout-no-units']}</span>}
            <button type="button" aria-pressed={panning !== null} disabled={chosen.locked} onClick={() => setPanning(panning ? null : chosen.id)}>
              {labels['layout-pan']}
            </button>
            <button type="button" disabled={chosen.locked} onClick={() => change(chosen.id, showingAll(document, chosen))}>
              {labels['layout-show-all']}
            </button>
            <label>
              <input type="checkbox" checked={chosen.locked ?? false} onChange={(event) => change(chosen.id, { locked: event.target.checked })} />{' '}
              {labels['layout-lock']}
            </label>
            {(document.layers?.length ?? 0) > 0 && (
              <span role="group" aria-label={labels['layout-hidden']} className="flowmat-drafting-viewport-layers">
                {labels['layout-hidden']}{' '}
                {document.layers!.map((layer) => (
                  <label key={layer.id}>
                    <input
                      type="checkbox"
                      checked={chosen.hiddenLayerIds?.includes(layer.id) ?? false}
                      onChange={(event) => {
                        const others = (chosen.hiddenLayerIds ?? []).filter((id) => id !== layer.id)
                        change(chosen.id, { hiddenLayerIds: event.target.checked ? [...others, layer.id] : others })
                      }}
                    />{' '}
                    {layer.name}
                  </label>
                ))}
              </span>
            )}
            <button type="button" onClick={() => remove(chosen.id)}>{labels['layout-remove-viewport']}</button>
          </div>
        )}
        <div className="flowmat-drafting-paper-stack">
          <svg aria-hidden="true" viewBox={`0 0 ${size.width} ${size.height}`}>
            <rect className="flowmat-drafting-sheet-paper" width={size.width} height={size.height} />
          </svg>
          <img alt={`${labels['layout-preview']}: ${layout.name}`} src={source} />
          <svg
            className="flowmat-drafting-windows"
            viewBox={`0 0 ${size.width} ${size.height}`}
            onPointerDown={() => setChosen(null)}
            onPointerMove={move}
            onPointerUp={release}
            onPointerCancel={() => {
              setDrag(null)
              setShift(null)
            }}
          >
            {layout.viewports.map((viewport, index) => {
              const box = drag?.id === viewport.id ? drag.now : viewport
              const active = viewport.id === chosenId
              return (
                <g key={viewport.id}>
                  {shift?.id === viewport.id && (
                    <svg x={viewport.x} y={viewport.y} width={viewport.width} height={viewport.height} pointerEvents="none">
                      <rect className="flowmat-drafting-sheet-paper" width={viewport.width} height={viewport.height} />
                      <image
                        href={shift.picture}
                        x={shift.by.x - viewport.width}
                        y={shift.by.y - viewport.height}
                        width={viewport.width * 3}
                        height={viewport.height * 3}
                      />
                    </svg>
                  )}
                  <rect
                    className={`flowmat-drafting-window${panning === viewport.id ? ' flowmat-drafting-window--view' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${labels['layout-viewport']} ${index + 1}`}
                    aria-pressed={active}
                    x={box.x}
                    y={box.y}
                    width={box.width}
                    height={box.height}
                    vectorEffect="non-scaling-stroke"
                    ref={(element) => {
                      if (element) windows.current.set(viewport.id, element)
                      else windows.current.delete(viewport.id)
                    }}
                    onPointerDown={(event) => press(event, viewport, false)}
                    onKeyDown={(event) => keyDown(event, viewport)}
                    onFocus={() => setChosen(viewport.id)}
                  />
                  {active && !readOnly && panning !== viewport.id && (
                    <circle
                      className="flowmat-drafting-window-grip"
                      cx={box.x + box.width}
                      cy={box.y + box.height}
                      r={Math.max(size.width, size.height) / 90}
                      onPointerDown={(event) => press(event, viewport, true)}
                    />
                  )}
                </g>
              )
            })}
          </svg>
        </div>
      </div>
    </div>
  )
}
