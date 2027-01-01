import { ImageUrlsContext } from './underlayImages'
import { getElementSvgTransform } from '../renderer/svg/SvgRenderer'
import { isConstructionLine } from '../geometry/Construction'
import { createElement, memo, useEffect, useLayoutEffect, useMemo, useState, type PointerEvent, type ReactElement, type ReactNode, useContext } from 'react'
import { boxCenter } from '../geometry/Box2'
import { boxesMeet, getPaintExtent } from '../geometry/Extent'
import { getElementBounds } from '../geometry/Bounds'
import { getAnchorPoints } from '../geometry/AnchorPoints'
import { screenToCanvasPoint, type Camera } from '../model/Camera'
import { applyLayers } from '../model/EditorLayer'
import type { EditorDocument } from '../model/EditorDocument'
import type { AnchorSide, EditorElement } from '../model/EditorElement'
import type { ElementId } from '../model/ElementId'
import type { Vec2 } from '../geometry/Vec2'
import type { Box2 } from '../geometry/Box2'
import { getSelectedElementBounds } from '../selection/SelectionManager'
import { CONNECTOR_ARROW_MARKER_ID, toSvgRenderNodes, type SvgElementRenderNode } from '../renderer/svg/SvgRenderer'
import { screenColors } from '../renderer/svg/ScreenColors'
import { ARROW_MARKER, getSvgElementShape, type SvgShape } from '../renderer/svg/SvgShapes'

export interface SvgEditorPointerEvent {
  point: Vec2
  originalEvent: PointerEvent<SVGSVGElement>
}

interface Props {
  document: EditorDocument
  previewElement?: EditorElement | null
  marquee?: Box2 | null
  /** Drawn as a crossing selection, dashed. */
  crossing?: boolean
  width?: number
  height?: number
  /** Resize, rotate and line end handles on the selection. On unless turned off. */
  handles?: boolean
  /** Leaves out of the page what is well outside the view, for large drawings. */
  cull?: boolean
  /** How far apart the background grid's lines are, in canvas units. */
  gridSpacing?: number
  /** Elements not drawn, such as one shown as `previewElement` while it is being changed. */
  omit?: ReadonlySet<ElementId>
  /** Drawn over the elements, in canvas coordinates. */
  children?: ReactNode
  /** Drawn under the elements, in canvas units: a sheet of paper, or a picture to draw over. */
  underlay?: ReactNode
  onPointerDown?: (event: SvgEditorPointerEvent) => void
  onPointerMove?: (event: SvgEditorPointerEvent) => void
  onPointerUp?: (event: SvgEditorPointerEvent) => void
}

/** A pointer position in the surface's viewBox units. The viewBox is fitted into the element and centred. */
export function clientToViewBox(
  rect: { left: number; top: number; width: number; height: number },
  width: number,
  height: number,
  client: Vec2,
): Vec2 {
  const fit = Math.min(rect.width / width, rect.height / height) || 1
  return {
    x: (client.x - rect.left - (rect.width - width * fit) / 2) / fit,
    y: (client.y - rect.top - (rect.height - height * fit) / 2) / fit,
  }
}

/**
 * What of the viewBox units the element shows. The viewBox is fitted and centred, so a box of another shape shows more
 * than `width` × `height`. Before the element is measured it is the viewBox itself.
 */
export function shownArea(width: number, height: number, element: { width: number; height: number } | null): Box2 {
  const fit = element ? Math.min(element.width / width, element.height / height) : 0
  if (!(fit > 0)) return { x: 0, y: 0, width, height }
  const shown = { width: element!.width / fit, height: element!.height / fit }
  return { x: (width - shown.width) / 2, y: (height - shown.height) / 2, ...shown }
}

/** An area of the viewBox with `margin` times its size added on each side, in canvas units. */
function around(area: Box2, camera: Camera, margin: number): Box2 {
  return {
    x: (area.x - area.width * margin - camera.x) / camera.zoom,
    y: (area.y - area.height * margin - camera.y) / camera.zoom,
    width: (area.width * (1 + 2 * margin)) / camera.zoom,
    height: (area.height * (1 + 2 * margin)) / camera.zoom,
  }
}

/** The element's size and the colour it paints behind the drawing, both of which the page decides. */
function useShownAs() {
  const [element, setElement] = useState<SVGSVGElement | null>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [background, setBackground] = useState<string | undefined>(undefined)
  const read = () => {
    const behind = element?.querySelector(':scope > rect')
    if (behind) setBackground(window.getComputedStyle(behind).fill)
  }
  // A theme set by the editor or the page changes with a render.
  useLayoutEffect(read)
  useEffect(() => {
    if (!element) return
    const measure = () => {
      const { width, height } = element.getBoundingClientRect()
      setSize((was) => (was?.width === width && was.height === height ? was : { width, height }))
    }
    measure()
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    resized?.observe(element)
    // One set on the page without a render of this component, or by the system.
    const themed = typeof MutationObserver === 'undefined' ? null : new MutationObserver(read)
    for (const node of [window.document.documentElement, window.document.body]) themed?.observe(node, { attributes: true })
    const system = window.matchMedia?.('(prefers-color-scheme: dark)')
    system?.addEventListener('change', read)
    return () => {
      resized?.disconnect()
      themed?.disconnect()
      system?.removeEventListener('change', read)
    }
  }, [element])
  return { ref: setElement, size, background }
}

export function SvgEditorSurface({
  document,
  previewElement,
  marquee,
  crossing,
  width = 1400,
  height = 900,
  children,
  underlay,
  handles = true,
  cull = false,
  omit,
  gridSpacing = 32,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: Props) {
  const selectedIds = new Set(document.selectedIds)
  // Named by its spacing, so that two surfaces on a page do not take each other's grid.
  const gridId = gridSpacing === 32 ? 'flowmat-editor-grid' : `flowmat-editor-grid-${String(gridSpacing).replace('.', '_')}`
  const shownAs = useShownAs()
  const area = shownArea(width, height, shownAs.size)
  // Worked out when the drawing changes, not when only the view does.
  const nodes = useMemo(
    () => toSvgRenderNodes(document.elements, document.layers, document.blocks),
    [document.elements, document.layers, document.blocks],
  )
  const previewNodes = previewElement ? toSvgRenderNodes([previewElement], document.layers, document.blocks) : []
  const reached = cull ? culled(nodes, around(area, document.camera, 0.5)) : nodes
  const inView = omit?.size ? reached.filter((node) => !omit.has(node.element.id)) : reached
  const grid = around(area, document.camera, 1)
  // Elements of hidden layers get no outline or handles.
  const layered = useMemo(() => applyLayers(document.elements, document.layers), [document.elements, document.layers])
  const shown = selectedIds.size > 0 ? layered.filter((element) => selectedIds.has(element.id)) : []
  const selectedElements = document.layers ? shown.filter((element) => !element.hidden) : shown
  const selectionBounds = getSelectedElementBounds({ ...document, elements: selectedElements })
  const selectionRotation = selectedElements.length === 1 ? selectedElements[0].rotation : 0

  function toEditorPointerEvent(event: PointerEvent<SVGSVGElement>): SvgEditorPointerEvent {
    const rect = event.currentTarget.getBoundingClientRect()
    const screenPoint = clientToViewBox(rect, width, height, { x: event.clientX, y: event.clientY })
    return {
      point: screenToCanvasPoint(screenPoint, document.camera),
      originalEvent: event,
    }
  }

  return (
    <svg
      ref={shownAs.ref}
      className="flowmat-editor-surface"
      role="application"
      width="100%"
      height="100%"
      viewBox={`0 0 ${width} ${height}`}
      onPointerDown={(event) => onPointerDown?.(toEditorPointerEvent(event))}
      onPointerMove={(event) => onPointerMove?.(toEditorPointerEvent(event))}
      onPointerUp={(event) => onPointerUp?.(toEditorPointerEvent(event))}
      onPointerCancel={(event) => onPointerUp?.(toEditorPointerEvent(event))}
    >
      <defs>
        <pattern id={gridId} width={gridSpacing} height={gridSpacing} patternUnits="userSpaceOnUse">
          <path d={`M ${gridSpacing} 0 L 0 0 0 ${gridSpacing}`} fill="none" stroke="var(--flowmat-grid, rgba(17,24,39,0.08))" strokeWidth="1" />
        </pattern>
        <ArrowMarkerDefs />
      </defs>
      <rect {...area} fill="var(--flowmat-background, var(--surface, #ffffff))" />
      <g transform={`translate(${document.camera.x} ${document.camera.y}) scale(${document.camera.zoom})`}>
        {/* The shown area and its size around it, for panning. Left out when the lines would crowd. */}
        {gridSpacing * document.camera.zoom >= 4 && <rect {...grid} fill={`url(#${gridId})`} />}
        {underlay}
        {inView.map((node) => (
          <DrawnElement
            key={node.id}
            element={node.element}
            transform={node.transform}
            selected={selectedIds.has(node.element.id)}
            preview={false}
            background={shownAs.background}
            view={isConstructionLine(node.element) ? grid : undefined}
          />
        ))}
        {previewNodes.map((node) => (
          <SvgElementView key={`preview-${node.id}`} element={node.element} transform={node.transform} selected={false} preview background={shownAs.background} view={grid} />
        ))}
        {selectedElements.filter((element) => !omit?.has(element.id)).map((element) => (
          <SelectionOutline key={`${element.id}-selection`} element={element} view={grid} />
        ))}
        {handles && selectionBounds && <SelectionHandles bounds={selectionBounds} rotation={selectionRotation} />}
        {selectedElements.map((element) => (
          handles && element.type === 'line' && element.rotation === 0
            ? <LineEndpointHandles key={`${element.id}-line-endpoints`} element={element} />
            : null
        ))}
        {marquee && <Marquee box={marquee} crossing={crossing} />}
        {children}
      </g>
    </svg>
  )
}

/** An element is drawn again only when it or how it shows changes, so that zoom and pan move what is there. */
const DrawnElement = memo(SvgElementView)

/** The nodes that reach into the shown area or near it; the margin saves mounting at every step of a pan. */
function culled(nodes: SvgElementRenderNode[], view: Box2): SvgElementRenderNode[] {
  return nodes.filter((node) => boxesMeet(getPaintExtent(node.element), view))
}

export function SelectionHandles({ bounds, rotation = 0 }: { bounds: Box2; rotation?: number }) {
  const handles = [
    ['nw', bounds.x, bounds.y],
    ['n', bounds.x + bounds.width / 2, bounds.y],
    ['ne', bounds.x + bounds.width, bounds.y],
    ['e', bounds.x + bounds.width, bounds.y + bounds.height / 2],
    ['se', bounds.x + bounds.width, bounds.y + bounds.height],
    ['s', bounds.x + bounds.width / 2, bounds.y + bounds.height],
    ['sw', bounds.x, bounds.y + bounds.height],
    ['w', bounds.x, bounds.y + bounds.height / 2],
  ] as const
  const rotateX = bounds.x + bounds.width / 2
  const rotateY = bounds.y - 34
  const center = boxCenter(bounds)

  return (
    <g
      className="flowmat-editor-selection-handles"
      transform={rotation === 0 ? undefined : `rotate(${rotation} ${center.x} ${center.y})`}
    >
      <line
        x1={bounds.x + bounds.width / 2}
        y1={bounds.y}
        x2={rotateX}
        y2={rotateY}
        className="flowmat-editor-rotate-stem"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={rotateX}
        cy={rotateY}
        r={7}
        className="flowmat-editor-rotate-handle"
        data-editor-action="rotate"
        vectorEffect="non-scaling-stroke"
      />
      {handles.map(([handle, x, y]) => (
        <rect
          key={handle}
          x={x - 5}
          y={y - 5}
          width={10}
          height={10}
          rx={2}
          className="flowmat-editor-resize-handle"
          data-editor-action="resize"
          data-editor-handle={handle}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  )
}

export interface AnchorPointOverlayDraft {
  from: Vec2
  to: Vec2
}

export function AnchorPointOverlay({
  elements,
  activeElementId,
  activeAnchor,
  draft,
}: {
  elements: readonly EditorElement[]
  activeElementId?: ElementId | null
  activeAnchor?: AnchorSide | null
  draft?: AnchorPointOverlayDraft | null
}) {
  return (
    <g className="flowmat-editor-anchor-overlay">
      {elements
        .filter((element) => !element.hidden)
        .flatMap((element) =>
          getAnchorPoints(element).map(({ side, point }) => {
            const active = element.id === activeElementId && side === activeAnchor
            return (
              <circle
                key={`${element.id}-${side}`}
                cx={point.x}
                cy={point.y}
                r={active ? 6 : 3.5}
                className={`flowmat-editor-anchor-point${active ? ' flowmat-editor-anchor-point--active' : ''}`}
                vectorEffect="non-scaling-stroke"
              />
            )
          }),
        )}
      {draft && (
        <line
          x1={draft.from.x}
          y1={draft.from.y}
          x2={draft.to.x}
          y2={draft.to.y}
          className="flowmat-editor-connector-draft"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </g>
  )
}

function Marquee({ box, crossing }: { box: Box2; crossing?: boolean }) {
  return (
    <rect
      className={`flowmat-editor-marquee${crossing ? ' flowmat-editor-marquee--crossing' : ''}`}
      x={box.x}
      y={box.y}
      width={box.width}
      height={box.height}
      vectorEffect="non-scaling-stroke"
    />
  )
}

export function SvgElementView({
  element,
  transform,
  selected,
  preview,
  interactive,
  background,
  view,
}: {
  element: EditorElement
  transform: string
  selected: boolean
  preview: boolean
  interactive?: boolean
  /** The colour behind the drawing, to keep lines from being lost in it. */
  background?: string
  /** What of the canvas a construction line is drawn across. */
  view?: Box2
}) {
  const className = `flowmat-editor-element${selected ? ' flowmat-editor-element--selected' : ''}${
    preview ? ' flowmat-editor-element--preview' : ''
  }${interactive ? ' flowmat-editor-element--interactive' : ''}`

  const images = useContext(ImageUrlsContext)
  const shape = getSvgElementShape(element, view, images)
  if (!shape) return null

  return (
    <g transform={transform} opacity={element.opacity} className={className} data-element-id={element.id}>
      {renderShape(shape, background)}
    </g>
  )
}

function renderShape(shape: SvgShape, background?: string, key?: number): ReactElement {
  const children = shape.children ? shape.children.map((child, index) => renderShape(child, background, index)) : shape.text
  return createElement(shape.tag, { ...screenColors(shape.attrs, shape.tag, background), key }, children)
}

export function SelectionOutline({ element, view }: { element: EditorElement; view?: Box2 }) {
  if (isConstructionLine(element) || element.type === 'point') {
    // A construction line is marked along itself; a point by a square of its own size on screen.
    const shape = getSvgElementShape(element, view)
    if (!shape) return null
    const { attrs, tag } = shape
    return (
      <g transform={getElementSvgTransform(element)}>
        {createElement(tag, {
          ...attrs,
          className: 'flowmat-editor-selection',
          stroke: undefined,
          strokeDasharray: undefined,
          // Over the dashes of the outline: a square behind the dot.
          ...(element.type === 'point' ? { strokeLinecap: 'square', style: { strokeWidth: 10, strokeDasharray: 'none', opacity: 0.4 } } : null),
        })}
      </g>
    )
  }
  const bounds = getElementBounds(element)
  const center = boxCenter(bounds)
  return (
    <rect
      className="flowmat-editor-selection"
      x={bounds.x}
      y={bounds.y}
      width={bounds.width}
      height={bounds.height}
      transform={element.rotation === 0 ? undefined : `rotate(${element.rotation} ${center.x} ${center.y})`}
      vectorEffect="non-scaling-stroke"
    />
  )
}

export function LineEndpointHandles({ element }: { element: Extract<EditorElement, { type: 'line' }> }) {
  return (
    <g transform={`translate(${element.x} ${element.y})`} className="flowmat-editor-line-endpoint-handles">
      <circle
        cx={element.start.x}
        cy={element.start.y}
        r={6}
        className="flowmat-editor-line-endpoint-handle"
        data-element-id={element.id}
        data-editor-action="line-endpoint"
        data-editor-endpoint="start"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={element.end.x}
        cy={element.end.y}
        r={6}
        className="flowmat-editor-line-endpoint-handle"
        data-element-id={element.id}
        data-editor-action="line-endpoint"
        data-editor-endpoint="end"
        vectorEffect="non-scaling-stroke"
      />
    </g>
  )
}

/** Shared arrowhead marker definition — render once per <svg> root, reference via CONNECTOR_ARROW_MARKER_ID. */
export function ArrowMarkerDefs() {
  return (
    <marker
      id={CONNECTOR_ARROW_MARKER_ID}
      viewBox={ARROW_MARKER.viewBox}
      refX={ARROW_MARKER.refX}
      refY={ARROW_MARKER.refY}
      markerWidth={ARROW_MARKER.markerWidth}
      markerHeight={ARROW_MARKER.markerHeight}
      orient={ARROW_MARKER.orient}
    >
      <path d={ARROW_MARKER.path} fill="context-stroke" />
    </marker>
  )
}
