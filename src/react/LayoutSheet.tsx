import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { EditorDocument } from '../model/EditorDocument'
import { LAYOUT_LIMITS, paperSizeOf, type Layout, type Viewport } from '../model/Layout'
import { toSvgLayout } from '../renderer/svg/SvgLayout'
import { clientToViewBox } from './SvgEditorSurface'
import { newViewport, showingAll } from './layoutWindows'

export type ViewportLabel =
  | 'layout-preview' | 'layout-viewport' | 'layout-add-viewport' | 'layout-remove-viewport' | 'layout-x' | 'layout-y' | 'layout-width'
  | 'layout-height' | 'layout-scale' | 'layout-lock' | 'layout-hidden' | 'layout-show-all'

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

/** A number to be typed; taken on Enter or on leaving the field, and only if it can be read and is allowed. */
function NumberField({ label, value, disabled, read, onValue }: {
  label: string
  value: number
  disabled?: boolean
  read?: (typed: string) => number
  onValue: (value: number) => void
}) {
  const [typed, setTyped] = useState(String(Number(value.toFixed(4))))
  const submit = () => {
    const next = (read ?? Number)(typed.trim())
    if (typed.trim() !== '' && Number.isFinite(next) && next !== value) onValue(next)
    else setTyped(String(Number(value.toFixed(4))))
  }
  return (
    <label>
      {label}{' '}
      <input
        size={6}
        inputMode="decimal"
        value={typed}
        disabled={disabled}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => event.key === 'Enter' && submit()}
      />
    </label>
  )
}

/** A sheet with its windows, which can be added, moved, sized, scaled, locked and told which layers not to show. */
export function LayoutSheet({ document, layout, labels, readOnly, onChange }: {
  document: EditorDocument
  layout: Layout
  labels: Record<ViewportLabel, string>
  readOnly?: boolean
  onChange: (layout: Layout) => void
}) {
  const size = paperSizeOf(layout)
  // An image: it scales to the space there is, and nothing in the drawing's words can run.
  const source = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toSvgLayout(document, layout.id)!.svg)}`, [document, layout.id])
  const [chosenId, setChosen] = useState<string | null>(null)
  const chosen = layout.viewports.find((viewport) => viewport.id === chosenId)
  // Decided as a window is chosen, so that its fields do not jump while it is moved: away from it, above or below.
  const [placed, setPlaced] = useState<{ id: string | null; below: boolean }>({ id: null, below: true })
  if (chosen && placed.id !== chosen.id) setPlaced({ id: chosen.id, below: chosen.y + chosen.height / 2 < size.height / 2 })
  /** A window while it is dragged: put in the drawing when let go. */
  const [drag, setDrag] = useState<{ id: string; from: { x: number; y: number }; box: Box; size: boolean; now: Box } | null>(null)

  const change = (id: string, changes: Partial<Viewport>) =>
    onChange({ ...layout, viewports: layout.viewports.map((viewport) => (viewport.id === id ? { ...viewport, ...changes } : viewport)) })
  const remove = (id: string) => onChange({ ...layout, viewports: layout.viewports.filter((viewport) => viewport.id !== id) })

  const onPaper = (event: PointerEvent<SVGElement>) => {
    const sheet = event.currentTarget.ownerSVGElement ?? (event.currentTarget as SVGSVGElement)
    return clientToViewBox(sheet.getBoundingClientRect(), size.width, size.height, { x: event.clientX, y: event.clientY })
  }

  function press(event: PointerEvent<SVGElement>, viewport: Viewport, resizing: boolean) {
    if (event.button !== 0) return
    event.stopPropagation()
    setChosen(viewport.id)
    if (readOnly) return
    const { x, y, width, height } = viewport
    const box = { x, y, width, height }
    event.currentTarget.ownerSVGElement?.setPointerCapture?.(event.pointerId)
    setDrag({ id: viewport.id, from: onPaper(event), box, size: resizing, now: box })
  }

  function move(event: PointerEvent<SVGElement>) {
    if (!drag) return
    const at = onPaper(event)
    const [dx, dy] = [at.x - drag.from.x, at.y - drag.from.y]
    const { box } = drag
    setDrag({ ...drag, now: kept(drag.size ? { ...box, width: box.width + dx, height: box.height + dy } : { ...box, x: box.x + dx, y: box.y + dy }, size) })
  }

  function release() {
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
    change(viewport.id, kept({ ...viewport, x: viewport.x + by[0], y: viewport.y + by[1] }, size))
  }

  return (
    <>
      {!readOnly && (
        <div className="flowmat-drafting-paper-fields">
          <button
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
      <div className="flowmat-drafting-paper-view">
        {/* Over the sheet: what appears on choosing a window must not move or resize what is being pointed at. */}
        {!readOnly && chosen && (
          // Made anew when the window changes, so that the fields say what it is now.
          <div key={JSON.stringify(chosen)} className={`flowmat-drafting-viewport-fields${placed.below ? ' flowmat-drafting-viewport-fields--below' : ''}`}>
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
            onPointerCancel={() => setDrag(null)}
          >
            {layout.viewports.map((viewport, index) => {
              const box = drag?.id === viewport.id ? drag.now : viewport
              const active = viewport.id === chosenId
              return (
                <g key={viewport.id}>
                  <rect
                    className="flowmat-drafting-window"
                    role="button"
                    tabIndex={0}
                    aria-label={`${labels['layout-viewport']} ${index + 1}`}
                    aria-pressed={active}
                    x={box.x}
                    y={box.y}
                    width={box.width}
                    height={box.height}
                    vectorEffect="non-scaling-stroke"
                    onPointerDown={(event) => press(event, viewport, false)}
                    onKeyDown={(event) => keyDown(event, viewport)}
                    onFocus={() => setChosen(viewport.id)}
                  />
                  {active && !readOnly && (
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
    </>
  )
}
