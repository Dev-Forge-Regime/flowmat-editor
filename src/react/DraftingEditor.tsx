import { createImageElement } from '../elements/ImageElement'
import { UnderlayPanel } from './UnderlayPanel'
import { ImageUrlsContext, useUnderlayImages, type UnderlayImages } from './underlayImages'
import { allElements, allWipeouts, withWipeoutFrames } from '../model/Layout'
import { addLeaderLine, removeLeaderLine } from '../edit/Grips'
import { hitTestPolyline, toLocalPoint } from '../geometry/HitTest'
import { getLeaderGeometry } from '../geometry/Leader'
import { OverkillPanel, PurgePanel } from './CleanupPanel'
import { quickSelect } from '../selection/QuickSelect'
import { FindPanel, QuickSelectPanel } from './FindPanel'
import { useToolbarKeys } from './useToolbarKeys'
import { LayoutPaper, LayoutTabs } from './LayoutView'
import { paperSizeOf } from '../model/Layout'
import { openBlock, saveBlock } from '../model/BlockEdit'
import { paperDocument, paperHistory, paperView, type PaperSpace } from './paperSpace'
import { toSvgLayout } from '../renderer/svg/SvgLayout'
import { DimensionStylePanel } from './DimensionStylePanel'
import { PropertiesPanel } from './PropertiesPanel'
import { optionsPlace } from './optionsPlace'
import { findSnapOverride, SnapPanel, TrackingGuides, useSnapping } from './useSnapping'
import type { Lengthening } from '../edit/Divide'
import { createTableElement, TABLE_LIMITS } from '../elements/TableElement'
import type { DimensionElement, ImageElement, TableElement } from '../model/EditorElement'
import { insertInTable, mergeCells, parseCellText, pasteCells, removeFromTable, setCellText, splitCell, tableCellAt, tablePlaceAt, tableRange, tableText, type CellPlace } from '../model/Table'
import { tableCellBox } from '../geometry/Table'
import { getElementSvgTransform } from '../renderer/svg/SvgRenderer'
import { isCells, TableFields, type TableAction } from './TableFields'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref, useId, useLayoutEffect } from 'react'
import { createLineElement } from '../elements/LineElement'
import { normalizeBox, type Box2 } from '../geometry/Box2'
import type { Vec2 } from '../geometry/Vec2'
import { parseLength, parsePointInput } from '../input/PointInput'
import { deleteElements, insertElement, type EditorDocument } from '../model/EditorDocument'
import { cleanupEmptyEditorGroups, expandGroupSelection } from '../model/EditorGroupOperations'
import { applyLayers, setLineStyle } from '../model/EditorLayer'
import { fitCamera } from '../model/Camera'
import { unionBoxes } from '../geometry/Box2'
import type { LeaderElement, StrokeStyle } from '../model/EditorElement'
import { createInsertElement, explodeInsert, getBlockById, setAttributeDefinitions, toBlockPoint, type AttributeDefinition, getDrawnElements, makeBlock, pickElement, setAttributes, type BlockDefinition } from '../model/Block'
import { BUILT_IN_SYMBOLS, createSymbolBlock, symbolBlockId, type SymbolName } from '../model/Symbols'
import { createElementId, toElementId, type ElementId } from '../model/ElementId'
import { toSvgFragment } from '../renderer/svg/SvgExport'
import { findElementsInBox, findElementsWithin } from '../selection/SelectionManager'
import type { ModifyCommand, ModifyStep } from '../tools/ModifyTool'
import { measureDistance, measureElement } from '../edit/Measure'
import { joinElements } from '../edit/Join'
import { arrayRectangular } from '../edit/Transforms'
import { bringToFront, sendToBack } from '../edit/Order'
import { formatDimensionValue } from '../geometry/Dimension'
import { inDimensionStyle } from '../model/DimensionStyles'
import { resolveDrawingPoint, type DrawingPoint } from '../tools/DrawingPoint'
import { toReferenceElements, type ReferenceBox } from '../tools/ReferenceBox'
import type { DimensionStep } from '../tools/DimensionTool'
import type { DrawShape, DrawStep } from '../tools/DrawTool'
import { BlockPanel, type BlockLabels } from './BlockPanel'
import { LayerPanel, LINE_WEIGHTS, type LayerLabels } from './LayerPanel'
import { decodeDxf, DxfError, DXF_ERRORS, formatDxfError, fromDxf, type DxfErrorCode, type DxfImportResult } from '../dxf/DxfImport'
import { PAPER_SIZES, toPrintHtml, toSvgSheet, type PaperSize, type SheetOptions } from '../renderer/svg/SvgSheet'
import { PointInputField } from './PointInputField'
import { SvgEditorSurface, type SvgEditorPointerEvent } from './SvgEditorSurface'
import { useDimensionTool } from './useDimensionTool'
import { useDimensionChain } from './useDimensionChain'
import { findChainBase, type ChainMode } from '../tools/DimensionChain'
import { useDrawTool } from './useDrawTool'
import { useDocumentHistory } from './useDocumentHistory'
import { useLineTool } from './useLineTool'
import { useGripEdit } from './useGripEdit'
import { HatchFields } from './HatchFields'
import { updateAnchoredDimensions } from '../model/DimensionAnchors'
import { assignHostIds, type IdKind } from '../model/HostIds'
import { findSimilar } from '../selection/SelectSimilar'
import { copyElements, pasteClipboard, readClipboard, writeClipboard, type ClipboardContent } from '../model/Clipboard'
import { LeaderFields, TextFields, type LeaderValues, type TextValues } from './TextFields'
import { fitTextBox } from '../elements/TextLayout'
import { createTextElement } from '../elements/TextElement'
import { findBoundary } from '../edit/Boundary'
import { createPolylineElement } from '../elements/PolylineElement'
import type { Hatch } from '../model/EditorElement'
import { findCommand, toEnglishKeys, type CommandName } from '../tools/Commands'
import { canHatch, fromPaper, paperFontSize, paperTextHeight, setDimensionTextSize, setHatch } from '../model/PaperSize'
import type { Grip } from '../edit/Grips'
import { getSelectedElementBounds } from '../selection/SelectionManager'
import { useViewport } from './useViewport'
import { useModifyTool } from './useModifyTool'

const DIMENSION_TOOLS = {
  'dimension-linear': 'linear',
  'dimension-aligned': 'aligned',
  'dimension-radius': 'radius',
  'dimension-diameter': 'diameter',
  'dimension-ordinate': 'ordinate',
  'dimension-angle': 'angular',
} as const

const DEFAULT_LABELS = {
  select: 'Select',
  measure: 'Measure',
  line: 'Line',
  polyline: 'Polyline',
  arc: 'Arc',
  properties: 'Properties',
  'prop-none': 'Nothing is chosen.',
  'prop-count': '{count} chosen',
  'prop-several': 'Several values',
  'prop-locked': 'On a locked layer: to be read only.',
  'prop-layer': 'Layer',
  'prop-no-layer': 'None',
  'prop-color': 'Colour',
  'prop-bylayer': 'By layer',
  'prop-not-number': 'Not a number.',
  'prop-not-positive': 'Must be above 0.',
  'prop-not-colour': 'Not a colour.',
  'prop-x': 'X',
  'prop-y': 'Y',
  'prop-x2': 'End X',
  'prop-y2': 'End Y',
  'prop-length': 'Length',
  'prop-angle': 'Angle',
  'prop-radius': 'Radius',
  'prop-radius-x': 'Half width',
  'prop-radius-y': 'Half height',
  'prop-width': 'Width',
  'prop-height': 'Height',
  'prop-rotation': 'Rotation',
  'prop-scale': 'Scale',
  'prop-text-height': 'Text height',
  'prop-area': 'Area',
  'block-edit-title': 'Editing block: {name}',
  'block-edit-save': 'Save and close',
  'block-edit-cancel': 'Cancel',
  'block-edit-changed': 'This block was changed by another in the meantime: saving puts yours in its place.',
  'block-edit-empty': 'Not saved: a block needs something in it.',
  'block-edit-choose': 'Choose one block first.',
  'block-edit-cycle': 'Not saved: the block would hold itself.',
  'block-edit-removed': 'Another removed the block being edited.',
  'block-edit-removed-open': 'Another removed this block: saving makes it again.',
  'block-edit-unsaved': 'There is work that is not saved.',
  'block-edit-discard': 'Discard',
  'block-edit-keep': 'Keep editing',
  circle: 'Circle',
  ellipse: 'Ellipse',
  'ellipse-by-center': 'By centre (c)',
  'ellipse-arc': 'Arc (a)',
  polygon: 'Polygon',
  rectangle: 'Rectangle',
  text: 'Text',
  mtext: 'Multiline text',
  'text-lines': 'Words',
  'text-width': 'Width',
  'line-spacing': 'Line spacing',
  'align-text': 'Alignment',
  'align-left': 'Left',
  'align-center': 'Centre',
  'align-right': 'Right',
  'apply-text': 'Apply',
  move: 'Move',
  copy: 'Copy',
  rotate: 'Rotate',
  scale: 'Scale',
  mirror: 'Mirror',
  matchprop: 'Match properties',
  'select-similar': 'Select similar',
  'grid-snap': 'Grid snap',
  'grid-spacing': 'Grid spacing',
  'clip-cut': 'Cut',
  'clip-copy': 'Copy to clipboard',
  'clip-base': 'Copy with base point',
  'clip-paste': 'Paste',
  'clipboard-empty': 'Nothing to paste',
  'clipboard-refused': 'The clipboard holds no drawing that can be pasted',
  align: 'Align',
  'align-scale-yes': 'Scale to fit',
  'align-scale-no': 'Do not scale',
  offset: 'Offset',
  trim: 'Trim',
  extend: 'Extend',
  fillet: 'Fillet',
  chamfer: 'Chamfer',
  stretch: 'Stretch',
  insert: 'Insert block',
  break: 'Break',
  'array-polar': 'Polar array',
  'array-path': 'Path array',
  'path-method': 'Spaced by',
  'path-count': 'Count',
  'path-distance': 'Distance',
  leader: 'Leader',
  xline: 'Construction line',
  ray: 'Ray',
  point: 'Point',
  spline: 'Spline',
  wipeout: 'Wipeout',
  'wipeout-frames': 'Outlines of all wipeouts',
  table: 'Table',
  'table-rows': 'Rows',
  'table-columns': 'Columns',
  'table-row': 'Row',
  'table-column': 'Column',
  'table-cell': 'Cell text',
  divide: 'Divide',
  'measure-place': 'Measure along',
  lengthen: 'Lengthen',
  'place-count': 'Parts',
  'place-length': 'Distance apart',
  'place-block': 'Put',
  'place-points': 'Points',
  'place-align': 'Turn with the path',
  'lengthen-by': 'By',
  'lengthen-delta': 'Added length',
  'lengthen-percent': 'Percent',
  'lengthen-total': 'Total length',
  'lengthen-value': 'Value',
  'refused-value': 'Type a number that changes the length or gives a distance',
  'refused-count': 'Parts are 2 or more, and at most 5,000 places are made at once',
  'refused-length': 'That length leaves nothing, goes past a full turn or is longer than the object',
  'refused-spline': 'A spline cannot be made longer',
  'refused-object': 'This object cannot be measured or lengthened',
  find: 'Find and replace',
  'find-words': 'Find',
  'find-replace-with': 'Replace with',
  'find-case': 'Match case',
  'find-whole': 'Whole words',
  'find-select': 'Select found',
  'find-replace-all': 'Replace all',
  'find-count': '{count} in {objects} objects',
  'find-locked': '({count} more on locked ones are left)',
  'find-done': '{count} replaced',
  'find-refused': '{count} left: a text cannot be emptied, nor a cell overfilled',
  quick: 'Quick select',
  'quick-type': 'Type',
  'quick-layer': 'On layer',
  'quick-property': 'Property',
  'quick-operator': 'Is',
  'quick-value': 'Value',
  'quick-any': 'Any',
  'quick-add': 'Add to the selection',
  'quick-select': 'Select',
  'quick-done': '{count} selected',
  'property-color': 'Colour',
  'property-text': 'Text',
  'property-block': 'Block name',
  'property-length': 'Length',
  'property-area': 'Area',
  'operator-equals': 'equal to',
  'operator-differs': 'not',
  'operator-contains': 'containing',
  'operator-greater': 'greater than',
  'operator-less': 'less than',
  'kind-line': 'Line',
  'kind-polyline': 'Polyline',
  'kind-polygon': 'Polygon',
  'kind-rectangle': 'Rectangle',
  'kind-ellipse': 'Circle or ellipse',
  'kind-freehand': 'Freehand',
  'kind-text': 'Text',
  'kind-group': 'Group',
  'kind-dimension': 'Dimension',
  'kind-leader': 'Leader',
  'kind-table': 'Table',
  'kind-wipeout': 'Wipeout',
  'kind-image': 'Underlay',
  'kind-insert': 'Block',
  'kind-point': 'Point',
  'kind-xline': 'Construction line',
  'kind-ray': 'Ray',
  overkill: 'Remove overlaps',
  'overkill-tolerance': 'Tolerance',
  'overkill-touching': 'Join lines that touch',
  'overkill-selected': 'Only the {count} selected',
  'overkill-found': '{duplicates} copies, {empty} of no length, {merged} lines to join',
  'overkill-show': 'Show them',
  'overkill-apply': 'Remove',
  purge: 'Purge',
  'purge-layers': 'Layers',
  'purge-blocks': 'Blocks',
  'purge-none': 'Nothing unused',
  'purge-apply': 'Purge all',
  'row-above': 'Row above',
  'row-below': 'Row below',
  'column-left': 'Column left',
  'column-right': 'Column right',
  'delete-row': 'Delete row',
  'delete-column': 'Delete column',
  'merge-cells': 'Merge cells',
  'split-cell': 'Split cell',
  'merge-erased': 'Only the top left cell’s words were kept; undo brings the others back',
  'table-text-too-long': 'A cell holds at most 2,000 characters; shorten the words to go on',
  'table-too-large': 'Too much for a table, or words would fall under a merged cell; nothing was changed',
  'leader-note': 'Note',
  'leader-arrow': 'Arrow',
  'leader-balloon': 'Balloon',
  'leader-add-line': 'Add line',
  'leader-remove-line': 'Remove line',
  underlay: 'Underlays',
  'underlay-add': 'Put in a picture (PNG, JPEG)',
  'underlay-replace': 'Choose the file again',
  'underlay-dim': 'Strength',
  'underlay-lock': 'Locked',
  'underlay-scale': 'Fit the scale',
  'underlay-remove': 'Remove',
  'underlay-none': 'No underlay in this drawing.',
  'underlay-unseen': 'The file is not shown.',
  'underlay-layer-locked': 'On a locked layer.',
  'underlay-refused': 'Only PNG and JPEG pictures are taken.',
  'underlay-failed': 'The file could not be put in: {reason}',
  'leader-text-size': 'Leader text size',
  'leader-paper-text': 'Leader text on paper (mm)',
  'dimension-linear': 'Linear dimension',
  'dimension-aligned': 'Aligned dimension',
  'dimension-radius': 'Radius',
  'dimension-diameter': 'Diameter',
  'dimension-ordinate': 'Ordinate',
  'ordinate-datum': 'Datum (d)',
  'ordinate-x': 'X (x)',
  'ordinate-y': 'Y (y)',
  'dimension-angle': 'Angle',
  'dimension-continue': 'Continue dimension',
  'dimension-baseline': 'Baseline dimension',
  'no-base-dimension': 'Make or select a linear, aligned or angular dimension first',
  erase: 'Erase',
  undo: 'Undo',
  redo: 'Redo',
  ortho: 'Ortho',
  osnap: 'Object snap',
  'osnap-on': 'Object snap (F3)',
  'osnap-track': 'Tracking from snap points (F11)',
  'osnap-angle': 'Tracking angle',
  'osnap-next': 'Next point only: {kind}',
  'osnap-none': 'No {kind} there',
  'snap-endpoint': 'Endpoint',
  'snap-intersection': 'Intersection',
  'snap-midpoint': 'Midpoint',
  'snap-center': 'Center',
  'snap-quadrant': 'Quadrant',
  'snap-perpendicular': 'Perpendicular',
  'snap-none': 'No snap',
  'purge-styles': 'Dimension styles',
  dimstyle: 'Dimension styles',
  'dimstyle-style': 'Style',
  'dimstyle-new': '(new)',
  'dimstyle-name': 'Name',
  'dimstyle-textHeight': 'Text height on paper (mm)',
  'dimstyle-arrowSize': 'Arrow size (mm)',
  'dimstyle-extensionOffset': 'Extension line gap (mm)',
  'dimstyle-extensionBeyond': 'Extension past the line (mm)',
  'dimstyle-textGap': 'Text gap (mm)',
  'dimstyle-baselineSpacing': 'Baseline spacing (mm)',
  'dimstyle-precision': 'Decimals',
  'dimstyle-factor': 'Measured value times',
  'dimstyle-prefix': 'Prefix',
  'dimstyle-suffix': 'Suffix',
  'dimstyle-upper': 'Tolerance +',
  'dimstyle-lower': 'Tolerance −',
  'dimstyle-tolerance-precision': 'Tolerance decimals',
  'dimstyle-limits': 'As limits',
  'dimstyle-arrow': 'Arrowhead',
  'dimstyle-color': 'Line color',
  'dimstyle-text-color': 'Text color',
  'dimstyle-save': 'Save style',
  'dimstyle-apply': 'Apply to selection',
  'dimstyle-delete': 'Delete style',
  'dimstyle-changes': 'Saving changes {count} objects',
  'dimstyle-refused': 'Give a name no other style has and a text height above 0',
  'head-arrow': 'Arrow',
  'head-tick': 'Tick',
  'head-dot': 'Dot',
  'head-none': 'None',
  distance: 'Distance',
  radius: 'Radius value',
  input: 'Point or distance',
  sides: 'Sides',
  'text-size': 'Text size',
  'arc-segment': 'Arc segment',
  close: 'Close',
  finish: 'Finish',
  'zoom-in': 'Zoom in',
  'zoom-out': 'Zoom out',
  'zoom-extents': 'Zoom extents',
  layers: 'Layers',
  'to-front': 'To front',
  'to-back': 'To back',
  length: 'Length',
  area: 'Area',
  join: 'Join',
  array: 'Array',
  rows: 'Rows',
  columns: 'Columns',
  'row-spacing': 'Row spacing',
  'column-spacing': 'Column spacing',
  count: 'Count',
  'make-array': 'Make array',
  'group-select': 'Select',
  'group-draw': 'Draw',
  'group-modify': 'Edit',
  'group-dimension': 'Annotate',
  'group-blocks': 'Blocks and tables',
  'layout-model': 'Model',
  'layout-tabs': 'Model and layouts',
  'layout-new': 'New layout',
  'layout-default': 'Layout',
  'layout-name': 'Layout name',
  'layout-delete': 'Delete layout',
  'layout-preview': 'Sheet',
  'layout-custom': 'Custom',
  'layout-taken': 'There is a layout of this name already',
  'layout-viewport': 'Viewport',
  'layout-add-viewport': 'Add viewport',
  'layout-remove-viewport': 'Delete viewport',
  'layout-x': 'Left (mm)',
  'layout-y': 'Top (mm)',
  'layout-width': 'Width (mm)',
  'layout-height': 'Height (mm)',
  'layout-scale': 'Scale 1:',
  'layout-pan': 'Move the view',
  'layout-lock': 'Lock the view',
  'layout-hidden': 'Hidden in this viewport:',
  'layout-show-all': 'Show all',
  'layout-print': 'Print or save as PDF',
  'layout-save-svg': 'Save SVG',
  'layout-title-block': 'Add title block',
  'layout-clear-paper': 'Clear the paper',
  'layout-tb-title': 'Title',
  'layout-tb-number': 'Drawing no.',
  'layout-tb-drawn': 'Drawn by',
  'layout-tb-date': 'Date',
  'layout-tb-scale': 'Scale',
  'layout-tb-as-noted': 'As noted',
  'layout-draw': 'Draw on the paper',
  'layout-draw-done': 'Back to the sheet',
  'layout-no-units': 'The drawing has no unit, so this is not a true scale. Set the unit first.',
  'group-clipboard': 'Clipboard',
  'group-inspect': 'Check and clean',
  toolbar: 'Commands',
  tabs: 'Command groups',
  'group-view': 'View',
  'group-file': 'File',
  'open-dxf': 'Open DXF',
  'grip-vertex': 'Point',
  'grip-edge': 'Middle of side',
  'grip-corner': 'Corner',
  'grip-side': 'Side',
  'grip-quadrant': 'Quadrant',
  'grip-offset': 'Dimension line',
  'grip-move': 'Move',
  'remove-vertex': 'Remove point',
  'add-vertex': 'Add point',
  'to-arc': 'Make arc',
  'to-straight': 'Make straight',
  'too-many-grips': 'Too many grips in view: zoom in or select less',
  'input-placeholder': 'x,y  @dx,dy  @length<angle',
  'unknown-command': 'Unknown command: {command}',
  'select-first': 'Select objects, then press Enter',
  'dimension-text': 'Dimension text size',
  'dimension-paper-text': 'Dimension text on paper (mm)',
  hatch: 'Hatch',
  'hatch-pattern': 'Pattern',
  'hatch-lines': 'Lines',
  'hatch-cross': 'Crossed lines',
  'hatch-angle': 'Angle',
  'hatch-spacing': 'Spacing',
  'hatch-color': 'Hatch colour',
  'hatch-own-color': 'Line colour',
  'apply-hatch': 'Apply hatch',
  'remove-hatch': 'Remove hatch',
  'hatch-area': 'Hatch area',
  'boundary-open': 'Nothing closes round that point; the loose ends nearby are marked',
  'boundary-none': 'Nothing closes round that point',
  'boundary-islands': 'Hatched over what stands inside the outline',
  print: 'Print',
  paper: 'Paper',
  landscape: 'Landscape',
  'paper-scale': 'Scale 1:',
  'sheet-title': 'Title',
  'print-now': 'Print or save as PDF',
  'save-svg': 'Save SVG',
  'scale-field': 'Scale',
  'units-field': 'Units',
  'date-field': 'Date',
  'cut-off': 'The drawing does not fit the sheet at this scale.',
  'not-read': 'Not read',
  approximated: 'Approximated',
  'open-changed': 'The drawing changed while the question was open; the file was not opened',
  // Why something in a DXF file was left out or only approximated, said after its type.
  'dxf-note-broken': 'broken',
  'dxf-note-empty': 'empty',
  'dxf-note-partial': 'partial',
  'dxf-note-mesh': '3D or mesh',
  'dxf-note-uneven-scale': 'uneven scale',
  'dxf-note-no-block': 'no readable block',
  'dxf-note-boundaries': 'boundaries left out',
  'dxf-note-curves': 'curves as straight pieces',
  'dxf-note-holes': 'holes filled',
  'dxf-note-text': 'text differs from the file',
  'dxf-note-arrowhead': 'arrowhead shown as a usual arrow',
  'dxf-note-paper': 'paper space',
  'dxf-note-rotated': 'rotated',
  'dxf-note-clipped': 'clipped',
  'dxf-note-3d': '3D view',
  'dxf-note-off': 'off',
  'dxf-note-too-many': 'too many',
  'dxf-note-inch': 'inch paper',
  'dxf-note-plot-scale': 'plot scale',
  'dxf-note-plot-origin': 'plot origin',
  'dxf-note-skewed': 'skewed',
  'dxf-note-mirrored': 'mirrored',
  'dxf-note-file-separate': 'file not included',
  'open-failed': 'Could not open the file',
  ...(Object.fromEntries(Object.entries(DXF_ERRORS).map(([code, message]) => [`dxf-${code}`, message])) as Record<
    `dxf-${DxfErrorCode}`,
    string
  >),
  'line-type': 'Line type',
  'line-width': 'Line width (mm)',
  solid: 'Solid',
  dashed: 'Dashed',
  dotted: 'Dotted',
  dashdot: 'Dash-dot',
  'default-width': 'Default',
}

export type DraftingTool = Exclude<
  keyof typeof DEFAULT_LABELS,
  'toolbar' | 'tabs' | 'properties' | 'bedit' | `block-edit-${string}` | `prop-${string}` | `layout-${string}` | 'osnap' | `osnap-${string}` | `snap-${string}` | 'dimstyle' | `dimstyle-${string}` | `head-${string}` | 'erase' | 'undo' | 'redo' | 'ortho' | 'distance' | 'radius' | 'input' | 'sides' | 'ellipse-by-center' | 'ellipse-arc' | `ordinate-${'datum' | 'x' | 'y'}` | 'text-size' | 'arc-segment' | 'wipeout-frames' | 'underlay' | `underlay-${string}` | 'close' | 'finish' | 'zoom-in' | 'zoom-out' | 'zoom-extents' | 'layers' | 'to-front' | 'to-back' | 'length' | 'area' | 'join' | 'array' | 'rows' | 'columns' | 'row-spacing' | 'column-spacing' | 'count' | 'make-array' | `group-${string}` | 'open-dxf' | 'print' | 'paper' | 'landscape' | 'paper-scale' | 'sheet-title' | 'print-now' | 'save-svg' | 'scale-field' | 'units-field' | 'date-field' | 'cut-off' | 'not-read' | 'approximated' | 'open-failed' | 'open-changed' | `dxf-${string}` | `grip-${string}` | 'remove-vertex' | 'add-vertex' | 'to-arc' | 'to-straight' | 'too-many-grips' | 'input-placeholder' | 'unknown-command' | 'select-similar' | `grid-${'snap' | 'spacing'}` | `clip-${'cut' | 'copy' | 'base' | 'paste'}` | `clipboard-${'empty' | 'refused'}` | `text-${'lines' | 'width'}` | 'line-spacing' | `align-${'text' | 'left' | 'center' | 'right'}` | 'apply-text' | `align-scale-${'yes' | 'no'}` | 'no-base-dimension' | 'select-first' | `dimension-${'text' | 'paper-text'}` | `leader-${'note' | 'arrow' | 'balloon' | 'add-line' | 'remove-line' | 'text-size' | 'paper-text'}` | `table-${'rows' | 'columns' | 'row' | 'column' | 'cell' | 'too-large' | 'text-too-long'}` | `row-${'above' | 'below'}` | `column-${'left' | 'right'}` | `delete-${'row' | 'column'}` | 'merge-cells' | 'split-cell' | 'merge-erased' | `place-${'count' | 'length' | 'block' | 'points' | 'align'}` | `lengthen-${'by' | 'delta' | 'percent' | 'total' | 'value'}` | `refused-${'value' | 'count' | 'length' | 'spline' | 'object'}` | `path-${'method' | 'count' | 'distance'}` | 'find' | `find-${string}` | 'quick' | `quick-${string}` | `kind-${string}` | `property-${string}` | `operator-${string}` | 'overkill' | `overkill-${string}` | 'purge' | `purge-${string}` | 'hatch' | `hatch-${'pattern' | 'lines' | 'cross' | 'angle' | 'spacing' | 'color' | 'own-color'}` | 'apply-hatch' | 'remove-hatch' | `boundary-${'open' | 'none' | 'islands'}` | 'line-type' | 'line-width' | 'solid' | 'dashed' | 'dotted' | 'dashdot' | 'default-width'
>

export type DraftingLabels = typeof DEFAULT_LABELS

const SELECT_TOOLS: readonly DraftingTool[] = ['select', 'measure']
const DRAWING_TOOLS: readonly DraftingTool[] = ['line', 'polyline', 'spline', 'arc', 'circle', 'ellipse', 'polygon', 'rectangle', 'text', 'mtext', 'leader', 'table', 'xline', 'ray', 'point', 'wipeout', 'insert', 'hatch-area']
const MODIFY_TOOLS: readonly DraftingTool[] = [
  'move', 'copy', 'rotate', 'scale', 'mirror', 'offset', 'trim', 'extend', 'fillet', 'chamfer', 'stretch', 'break', 'array-polar', 'array-path', 'matchprop', 'align', 'divide', 'measure-place', 'lengthen',
]
const CHAIN_TOOLS: Partial<Record<DraftingTool, ChainMode>> = { 'dimension-continue': 'continue', 'dimension-baseline': 'baseline' }
const DIMENSIONING_TOOLS: readonly DraftingTool[] = [
  'dimension-linear', 'dimension-aligned', 'dimension-radius', 'dimension-diameter', 'dimension-ordinate', 'dimension-angle', 'dimension-continue', 'dimension-baseline',
]

/** The toolbar's tabs, in the order they stand. What is always shown is not on one. */
const TABS = ['draw', 'dimension', 'modify', 'blocks', 'clipboard', 'view', 'inspect', 'file'] as const
type Tab = (typeof TABS)[number]

const ANNOTATION_TOOLS: readonly DraftingTool[] = ['text', 'mtext', 'leader']
const BLOCK_TOOLS: readonly DraftingTool[] = ['insert', 'table']

/** The tab a tool or command is on, so that typing it shows where it is. */
const TAB_OF: Partial<Record<CommandName | DraftingTool, Tab>> = {
  ...Object.fromEntries(DRAWING_TOOLS.map((name) => [name, 'draw'])),
  ...Object.fromEntries(MODIFY_TOOLS.map((name) => [name, 'modify'])),
  ...Object.fromEntries(DIMENSIONING_TOOLS.map((name) => [name, 'dimension'])),
  ...Object.fromEntries(ANNOTATION_TOOLS.map((name) => [name, 'dimension'])),
  ...Object.fromEntries(BLOCK_TOOLS.map((name) => [name, 'blocks'])),
  hatch: 'draw',
  underlay: 'view',
  join: 'modify',
  array: 'modify',
  copyclip: 'clipboard',
  cutclip: 'clipboard',
  copybase: 'clipboard',
  pasteclip: 'clipboard',
  'zoom-extents': 'view',
  layers: 'view',
  gridsnap: 'view',
  osnap: 'view',
  dimstyle: 'dimension',
  properties: 'inspect',
  measure: 'inspect',
  selectsimilar: 'inspect',
  find: 'inspect',
  qselect: 'inspect',
  overkill: 'inspect',
  purge: 'inspect',
  print: 'file',
}

const DRAW_TOOLS: ReadonlySet<DraftingTool> = new Set(['polyline', 'arc', 'circle', 'ellipse', 'polygon', 'rectangle', 'text', 'leader', 'xline', 'ray', 'point', 'spline', 'wipeout'])

/** What the tool waits for, in English. */
const PROMPTS: Record<ModifyStep | DimensionStep | DrawStep | 'start' | 'next' | 'insert-at' | 'grip' | 'next-measure' | 'select-dimension' | 'pick-inside' | `text-${'corner' | 'across' | 'words'}` | 'leader-words' | 'table-place' | 'attribute-point' | 'underlay-corner' | 'underlay-width' | 'underlay-first' | 'underlay-second' | 'underlay-distance' | 'leader-add' | 'leader-remove' | 'copy-base' | 'paste-point', string> = {
  datum: 'The point that counts as 0',
  'leader-end': 'End of the line, where the number is written (d: datum, x, y)',
  'next-point': 'Next point (a: arc, c: close, Enter: finish)',
  'arc-end': 'End of the arc (l: line, c: close, Enter: finish)',
  through: 'A point on the arc',
  end: 'End point',
  center: 'Centre',
  radius: 'Radius: click or type',
  'ellipse-first': 'End of an axis (c: by centre, a: arc)',
  'ellipse-center': 'Centre of the ellipse (c: by axis ends, a: arc)',
  'ellipse-other-end': 'Other end of the axis',
  'ellipse-axis-end': 'End of an axis',
  'ellipse-distance': 'Other half-axis: click or type its length',
  'ellipse-start-angle': 'Start of the arc: click or type degrees',
  'ellipse-end-angle': 'End of the arc, counterclockwise: click or type degrees',
  'opposite-corner': 'Opposite corner',
  'text-position': 'Where the text starts',
  'arrow-tip': 'Where the arrow points',
  'leader-next': 'Next point (Enter: write the note)',
  'xline-base': 'A point of the construction line',
  'ray-start': 'Where the ray starts',
  'through-point': 'A point it goes through (Enter to finish)',
  'point-position': 'Where the point goes (Escape to finish)',
  'fit-first': 'First point of the spline',
  'wipeout-first': 'First corner of what to hide (f: outlines on or off)',
  'wipeout-next': 'Next corner (c or Enter: finish)',
  'fit-next': 'Next point (c: close, Enter: finish)',
  'table-place': 'Where the table’s top left corner goes (Escape drops it)',
  'leader-words': 'Type the note; Ctrl+Enter takes it (empty: none), Escape drops the leader',
  text: 'Type the text and press Enter',
  select: 'Click an object to act on',
  'window-first': 'First corner of the box round the points to move',
  'window-opposite': 'Opposite corner',
  'break-second': 'Second break point (@: at the first)',
  'array-center': 'Centre of the array',
  'source-object': 'Click the object to copy looks from',
  'match-object': 'Click what gets them (Enter to finish)',
  'source-point': 'First point on the selection',
  'target-point': 'Where it goes',
  'second-source': 'Second point on the selection (Enter: move only)',
  'second-target': 'Where the second point goes',
  'align-scale': 'Scale to fit? [y/N]',
  'insert-at': 'Where to place the block',
  'base-point': 'Base point',
  destination: 'Destination',
  angle: 'Angle: click or type degrees',
  'reference-point': 'Reference point',
  factor: 'New length: click, or type a factor',
  'mirror-first': 'First point of the mirror line',
  'mirror-second': 'Second point of the mirror line',
  object: 'Click an object',
  side: 'Click the side',
  'second-object': 'Click the second line',
  'first-point': 'First point',
  'second-point': 'Second point',
  position: 'Place the dimension',
  circle: 'Click a circle or arc',
  'first-line': 'First line',
  'second-line': 'Second line',
  start: 'Start point',
  next: 'Next point (Escape to finish)',
  'text-corner': 'First corner of the text',
  'copy-base': 'Base point of the copy (Escape drops it)',
  'paste-point': 'Where to place it (Escape drops it)',
  'leader-add': 'Where the new line’s arrow points (Enter or Escape: done)',
  'leader-remove': 'Click the line to take away (Enter or Escape: done)',
  'underlay-corner': 'Where the picture’s lower left corner goes (Escape drops it)',
  'underlay-width': 'How wide: type it, or click the opposite corner',
  'underlay-first': 'First point of a length you know',
  'underlay-second': 'Its other end',
  'underlay-distance': 'Type how long it really is',
  'attribute-point': 'Where the attribute text starts (Escape drops it)',
  'text-across': 'Opposite corner: how wide the lines may be',
  'text-words': 'Type the words; Ctrl+Enter takes them, Escape drops them',
  'pick-inside': 'Click inside the area to hatch (Enter to finish)',
  'next-measure': 'Next point to measure to (Enter: choose another base)',
  'select-dimension': 'Click a dimension to go on from (Enter to finish)',
  grip: 'Drag or click to place it, or type a point (Escape leaves it)',
}

/** `:where` weighs nothing, so a host's own values for these variables win. */
const DARK_RULE = (selector: string) => `:where(${selector}) {
  --flowmat-background: #0b1120; --flowmat-paper: #0b1120; --flowmat-ink: #e5e7eb; --flowmat-grid: rgba(229, 231, 235, 0.1);
  --flowmat-selection: #5eead4; --flowmat-window: #93c5fd;
  color-scheme: dark; color: #e5e7eb; background: #0b1120;
}`

const STYLE = `
.flowmat-drafting-canvas { touch-action: none; overflow: hidden; }
.flowmat-drafting { display: flex; flex-direction: column; gap: 4px; width: 100%; height: 100%; }
.flowmat-drafting [role="toolbar"], .flowmat-drafting-options { display: flex; flex-wrap: wrap; gap: 2px 12px; align-items: center; }
.flowmat-drafting-group { display: flex; flex-wrap: wrap; gap: 2px; align-items: center; }
/* Heavier without being wider: a row that wrapped anew would move the drawing. */
.flowmat-drafting button[aria-pressed="true"] { text-shadow: 0 0 0.5px currentColor; text-decoration: underline; }
.flowmat-drafting [hidden] { display: none; }
.flowmat-drafting-group--select { padding-inline-end: 8px; }
.flowmat-drafting-tabs { display: flex; flex-wrap: wrap; gap: 2px; }
.flowmat-drafting-tabs [aria-selected="true"] { text-shadow: 0 0 0.5px currentColor; border-bottom: 2px solid var(--flowmat-selection, #0f766e); }
/* The tabs' panels lie on one another, so that the toolbar is as tall as the tallest whichever is shown. */
.flowmat-drafting-sheets { display: flex; flex-wrap: wrap; gap: 2px 12px; align-items: center; }
.flowmat-drafting-sheets [role="tablist"] { display: flex; flex-wrap: wrap; gap: 2px; }
.flowmat-drafting-sheets [aria-selected="true"] { text-shadow: 0 0 0.5px currentColor; border-top: 2px solid var(--flowmat-selection, #0f766e); }
/* On a layout everything of the model is out of sight. */
.flowmat-drafting.flowmat-drafting--paper > :not(style, .flowmat-drafting-paper, .flowmat-drafting-sheets) { display: none; }
.flowmat-drafting.flowmat-drafting--block > :not(style, .flowmat-drafting-block-editor) { display: none; }
.flowmat-drafting-block-editor { display: flex; flex-direction: column; flex: 1; min-height: 0; gap: 4px; }
.flowmat-drafting-block-editor > .flowmat-drafting { flex: 1; min-height: 0; }
.flowmat-drafting-paper, .flowmat-drafting-sheet-editor { display: flex; flex-direction: column; flex: 1; min-height: 0; gap: 4px; }
.flowmat-drafting-paper > .flowmat-drafting { flex: 1; min-height: 0; height: auto; }
.flowmat-drafting-paper-fields { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; }
/* Everything flows along the rows there is room for, one group set a little apart from the one before it. */
.flowmat-drafting-paper-bar { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; }
.flowmat-drafting-paper-bar > .flowmat-drafting-paper-fields { display: contents; }
.flowmat-drafting-paper-bar > .flowmat-drafting-paper-fields:not(:first-child) > :first-child { margin-inline-start: 20px; }
.flowmat-drafting-paper-view { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background: rgba(127, 127, 127, 0.15); padding: 8px; position: relative; }
.flowmat-drafting-paper-stack { position: relative; width: 100%; height: 100%; }
.flowmat-drafting-paper-stack > * { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.flowmat-drafting-sheet-paper { fill: #ffffff; filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.4)); }
.flowmat-drafting-windows { touch-action: none; }
.flowmat-drafting-window { fill: transparent; stroke: #64748b; stroke-dasharray: 4 3; cursor: move; }
.flowmat-drafting-window[aria-pressed="true"], .flowmat-drafting-window:focus-visible { stroke: var(--flowmat-selection, #0f766e); stroke-dasharray: none; stroke-width: 2; }
/* The line round the chosen or focused window says so; the browser's own ring would double it. */
.flowmat-drafting-window:focus { outline: none; }
.flowmat-drafting-window--view { cursor: grab; }
.flowmat-drafting-window-grip { fill: var(--flowmat-window, #2563eb); cursor: nwse-resize; }
.flowmat-drafting-viewport-fields { position: absolute; inset-inline: 0; inset-block-start: 0; z-index: 1; max-height: 50%; overflow: auto; padding: 4px; background: var(--flowmat-background, #ffffff); }
.flowmat-drafting-viewport-fields--below { inset-block: auto 0; }
.flowmat-drafting-viewport-fields, .flowmat-drafting-viewport-layers { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; }
.flowmat-drafting-tabpanels { display: grid; flex-basis: 100%; min-width: 0; }
.flowmat-drafting-tabpanels > * { grid-area: 1 / 1; align-content: start; }
.flowmat-drafting-tabpanels > [hidden] { display: flex; visibility: hidden; }
/* Over the top of the drawing: what appears for a selection or a command does not move it. */
.flowmat-drafting-options { position: absolute; inset-block-start: 0; inset-inline-start: 0; z-index: 1; box-sizing: border-box; max-width: 100%; max-height: 60%; overflow: auto; padding: 2px 4px; background: var(--flowmat-background, #ffffff); }
.flowmat-drafting-options:empty { display: none; }
.flowmat-drafting-options--below { inset-block: auto 0; }
.flowmat-drafting-stage:has(.flowmat-drafting-panels:not(:empty)) .flowmat-drafting-options { max-width: calc(100% - min(20rem, 60%)); }
/* One line, there whether or not it says anything. */
.flowmat-drafting output { display: block; block-size: 1.5em; line-height: 1.5; white-space: nowrap; overflow: auto hidden; }
.flowmat-drafting-stage { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; }
.flowmat-drafting-canvas { flex: 1; min-height: 0; }
/* Over the side of the drawing, which therefore neither moves nor changes size when one opens. As tall as what it holds,
   so the drawing under the rest can still be clicked. */
.flowmat-drafting-panels { position: absolute; inset-block-start: 0; inset-inline-end: 0; max-height: 100%; box-sizing: border-box; width: min(20rem, 60%); overflow: auto; display: flex; flex-direction: column; gap: 4px; padding: 4px; background: var(--flowmat-background, #ffffff); border-inline-start: 1px solid currentColor; border-block-end: 1px solid currentColor; }
/* As wide as the layer table, so that every column of it shows. */
.flowmat-drafting-panels .flowmat-drafting-layers, .flowmat-drafting-panels .flowmat-drafting-blocks { display: block; }
.flowmat-drafting-panels:has(.flowmat-drafting-layers) { width: max-content; max-width: min(44rem, 100%); }
.flowmat-drafting-panels:empty { display: none; }
.flowmat-drafting-underlays ul { list-style: none; margin: 0; padding: 0; width: 100%; }
.flowmat-drafting-underlays li { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin-block-start: 8px; }
.flowmat-drafting-underlays strong { flex-basis: 100%; overflow-wrap: anywhere; }
.flowmat-drafting-underlays label { max-width: 100%; }
.flowmat-drafting-underlays input[type="file"] { max-width: 100%; }
.flowmat-drafting-properties { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; min-width: 0; }
.flowmat-drafting-properties input, .flowmat-drafting-properties select { max-width: 100%; }
.flowmat-drafting-panels fieldset { flex-shrink: 0; display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: 0; min-width: 0; }
.flowmat-drafting svg { touch-action: none; user-select: none; }
.flowmat-drafting .flowmat-editor-selection { fill: none; stroke: var(--flowmat-selection, #0f766e); stroke-width: 1.5; stroke-dasharray: 5 4; pointer-events: none; }
.flowmat-drafting .flowmat-drafting-reference { fill: none; stroke: currentColor; stroke-opacity: 0.45; stroke-dasharray: 6 4; vector-effect: non-scaling-stroke; pointer-events: none; }
.flowmat-drafting .flowmat-drafting-grip { fill: var(--flowmat-window, #2563eb); stroke: var(--flowmat-background, #ffffff); stroke-width: 1; cursor: move; }
.flowmat-drafting .flowmat-drafting-grip:focus-visible { stroke: currentColor; stroke-width: 3; }
.flowmat-drafting .flowmat-drafting-grip--held { fill: #dc2626; }
.flowmat-drafting .flowmat-editor-marquee { fill: rgba(37, 99, 235, 0.08); stroke: var(--flowmat-window, #2563eb); }
.flowmat-drafting .flowmat-editor-marquee--crossing { fill: rgba(15, 118, 110, 0.08); stroke: var(--flowmat-selection, #0f766e); stroke-dasharray: 5 4; }
${DARK_RULE('.flowmat-drafting--dark')}
@media (prefers-color-scheme: dark) { ${DARK_RULE('.flowmat-drafting--auto')} }
`

/** What `prompt` is asked for. */
export type DraftingPromptStep = keyof typeof PROMPTS

/** The label for each of the reasons `fromDxf` gives in brackets after a type. */
const DXF_NOTES = [
  'broken', 'empty', 'partial', 'mesh', 'uneven-scale', 'no-block', 'boundaries', 'curves', 'holes', 'text', 'arrowhead', 'paper', 'rotated', 'clipped', '3d', 'off', 'too-many', 'inch', 'plot-scale', 'plot-origin', 'skewed', 'mirrored', 'file-separate',
] as const

/** The editor's undo history, for the host. */
export type DraftingHistory = Pick<ReturnType<typeof useDocumentHistory>, 'commit' | 'merge' | 'undo' | 'redo'>

export interface DraftingEditorProps {
  document: EditorDocument
  onChange: (document: EditorDocument) => void
  /** The size of the drawing area's coordinate system; the surface is fitted into the space it has. */
  width?: number
  height?: number
  /** Button and field texts, for another language. */
  labels?: Partial<DraftingLabels>
  /** The prompt for a step, for another language. */
  prompt?: (step: keyof typeof PROMPTS) => string
  layerLabels?: Partial<LayerLabels>
  blockLabels?: Partial<BlockLabels>
  /** Names for the built-in symbols, for another language. */
  symbolNames?: Partial<Record<SymbolName, string>>
  /**
   * `dark`, or `auto` to follow the system. Left out, the editor follows the page's `--flowmat-*` variables, and is light
   * without them. Exports and prints are always light.
   */
  theme?: 'light' | 'dark' | 'auto'
  /**
   * The host's boxes, such as processes, in canvas units: outlined, and snapped and dimensioned to. They are not part of
   * the document. A dimension keeps the points it was given; it does not follow a box that moves later.
   */
  references?: readonly ReferenceBox[]
  /**
   * Looking only: pan, zoom, select, measure, show and hide layers, save and print. Nothing changes the document, so
   * `onChange` is never called.
   */
  readOnly?: boolean
  /**
   * Asked before an opened DXF file replaces the drawing; false (or a promise of it) keeps the drawing. Left out, the
   * file replaces it at once.
   */
  onImport?: (result: DxfImportResult) => boolean | Promise<boolean>
  /**
   * For what the host does to the drawing itself. `commit` makes a change of this person's, such as new units or scale,
   * one step of undo and calls `onChange` with it. `merge` takes in someone else's change and keeps the steps: call it,
   * then pass the same object as `document`.
   */
  historyRef?: Ref<DraftingHistory>
  /**
   * Command names typed as in AutoCAD: typing with the drawing in focus goes to the input line, Enter or Space ends what
   * is running or repeats the last command. On unless set to false, when the line takes points only.
   */
  commandLine?: boolean
  /**
   * Grid snap, off and 10 apart unless said otherwise: a view setting, not part of the document. Give `onGridChange` to
   * keep it; with `grid` given, the editor shows what it says.
   */
  grid?: { snap: boolean; spacing: number }
  onGridChange?: (grid: { snap: boolean; spacing: number }) => void
  /**
   * Ids for what the editor adds: elements, layers and blocks, a whole opened DXF file included. For drawings that
   * several people add to at once. Asked again if the id is taken; after 100 tries a number is added to the last answer.
   * With it, `nextElementSeq` is left alone. Built-in symbols' blocks keep their own ids (`symbol-…`).
   */
  nextId?: (kind: IdKind) => string
  /**
   * Show tabs for the model and the drawing's layouts, and let layouts be made. Off unless asked for: a drawing with a
   * layout is schemaVersion 6, so ask only where that can be kept.
   */
  layouts?: boolean
  /**
   * For underlays (pictures placed in the drawing): the host keeps the files. Without it, or where it gives no address,
   * an underlay is its frame and file name.
   */
  images?: UnderlayImages | null
  /** Put at the end of the toolbar. */
  children?: ReactNode
}

/**
 * A drawing editor in one component: tool buttons, selection, previews, typed input, dimensions and undo. The document is
 * the host's; every change comes back through `onChange`.
 */
export function DraftingEditor({ paperSpace, document: given, onChange, width = 1200, height = 800, labels, prompt, layerLabels, blockLabels, symbolNames, theme, references = [], readOnly = false, onImport, historyRef, commandLine = true, grid: givenGrid, onGridChange, nextId: hostId, layouts: withLayouts = false, images, children }: DraftingEditorProps & { /** @internal Set where the editor draws on a layout's paper. */ paperSpace?: PaperSpace }) {
  const text = { ...DEFAULT_LABELS, ...labels }
  const own = useDocumentHistory(given, onChange, readOnly)
  const history = paperSpace?.history ?? own
  if (paperSpace) ({ width, height } = paperSpace)
  useImperativeHandle(historyRef, () => ({ commit: history.commit, merge: history.merge, undo: history.undo, redo: history.redo }))
  // A large drawing takes longer to draw than a frame lasts.
  const view = useViewport(given.camera, width, height, { defer: given.elements.length > 1000 })
  /** Layers shown or hidden while looking only, which the document is not told of. */
  const [seenLayers, setSeenLayers] = useState<Readonly<Record<string, boolean>>>({})
  const layersShown =
    readOnly && given.layers
      ? { layers: given.layers.map((entry) => ({ ...entry, visible: seenLayers[entry.id] ?? entry.visible })) }
      : null
  // The view is the editor's own: zooming is neither an edit nor something to undo.
  const document = { ...given, ...layersShown, camera: view.camera }
  /**
   * Records a change, with the camera the document came with. What is new in it gets its id from the host, if it gives
   * ids; the answer tells what an id became. With `replaced` the whole drawing is new.
   */
  const commit = (next: EditorDocument, replaced = false) => {
    const was = history.current.current
    // What hangs on the changed elements is measured again, in the same step. A new drawing is taken as it is.
    if (!replaced) next = updateAnchoredDimensions(was, next)
    if (!hostId) {
      history.commit({ ...next, camera: was.camera })
      return <T extends string>(id: T) => id
    }
    const before = replaced ? { ...was, elements: [], layers: [], blocks: [] } : was
    const { document, renamed } = assignHostIds(before, next, hostId)
    history.commit({ ...document, camera: was.camera })
    return renamed
  }
  const [chosenTool, setTool] = useState<DraftingTool>('select')
  // Looking only, a tool that was on gives way to selecting.
  const tool = readOnly && !SELECT_TOOLS.includes(chosenTool) ? 'select' : chosenTool
  const [selection, setSelection] = useState<readonly ElementId[]>([])
  const [marquee, setMarquee] = useState<{ from: Vec2; to: Vec2 } | null>(null)
  const [ortho, setOrtho] = useState(false)
  const snapping = useSnapping()
  const [showSnap, setShowSnap] = useState(false)
  const [showStyles, setShowStyles] = useState(false)
  const [showProperties, setShowProperties] = useState(false)
  /** The layout being looked at; null for the model. A setting of the view. */
  const [sheetId, setSheetId] = useState<string | null>(null)
  /** The dimension style new dimensions and leaders are drawn in; a setting of the view, like the current layer. */
  const [dimensionStyle, setDimensionStyle] = useState<string | null>(null)
  const lastMove = useRef<SvgEditorPointerEvent | null>(null)
  const [distance, setDistance] = useState('10')
  const [radius, setRadius] = useState('10')
  const [sides, setSides] = useState('6')
  const [array, setArray] = useState({ rows: '2', columns: '3', 'row-spacing': '50', 'column-spacing': '50', count: '6' })
  // Millimetres on paper.
  const [textSize, setTextSize] = useState(paperSpace?.textSize ?? '14')
  const [showLayers, setShowLayers] = useState(false)
  const [showFind, setShowFind] = useState(false)
  const [tab, setTab] = useState<Tab>(readOnly ? 'view' : 'draw')
  const toolbar = useToolbarKeys()
  const tabsId = useId()
  const [showQuick, setShowQuick] = useState(false)
  const [showOverkill, setShowOverkill] = useState(false)
  const [showPurge, setShowPurge] = useState(false)
  const [showArray, setShowArray] = useState(false)
  /** DIST: the first point, and the second or where the pointer is. */
  const [measure, setMeasure] = useState<{ from: Vec2; to: Vec2; done: boolean } | null>(null)
  const [chosenLayer, setLayer] = useState<string | null>(null)
  const [blockChoice, setBlockChoice] = useState<string>(symbolBlockId(BUILT_IN_SYMBOLS[0]))
  const [placing, setPlacing] = useState({ scale: '1', rotation: '0' })
  const [insertAt, setInsertAt] = useState<Vec2 | null>(null)
  const [sheet, setSheet] = useState<{ paper: PaperSize; landscape: boolean; scale: string; title: string } | null>(null)
  /** The command Enter repeats, and one that waits for its objects. */
  /** What `hatch-area` hatches with, and where the last pick found its outline open. */
  const areaHatch = useRef<Hatch | null>(null)
  const [openEnds, setOpenEnds] = useState<readonly Vec2[]>([])
  /** MTEXT: the corners of the box as they are given. */
  const [textBox, setTextBox] = useState<{ from: Vec2; to: Vec2; done: boolean } | null>(null)
  /** ATTDEF: a definition waiting for the place of its text. */
  const [defining, setDefining] = useState<{
    insertId: ElementId
    definition: Pick<AttributeDefinition, 'tag' | 'prompt' | 'default' | 'visible'>
  } | null>(null)
  const underlaySources = useMemo(
    () =>
      [...allElements(given), ...(given.blocks ?? []).flatMap((block) => block.elements)].flatMap((element) => (element.type === 'image' ? [element.source] : [])),
    [given.elements, given.layouts, given.blocks],
  )
  const [showUnderlays, setShowUnderlays] = useState(false)
  /** An underlay that is being put in: its file is kept, its place and width are asked for. */
  const [underlayPlacing, setUnderlayPlacing] = useState<{ source: ImageElement['source']; pixels: ImageElement['pixels']; at?: Vec2 } | null>(null)
  /** An underlay whose scale is being fitted to a length that is known: two points on it, then the length. */
  const [scaling, setScaling] = useState<{ id: ElementId; from?: Vec2; to?: Vec2 } | null>(null)
  /** Where the pointer is while a width or a second point is asked for. */
  const [pointing, setPointing] = useState<Vec2 | null>(null)
  /** MLEADEREDIT: lines being added to a leader, or taken from it, by clicks. */
  const [branching, setBranching] = useState<{ id: ElementId; way: 'add' | 'remove' } | null>(null)
  /** What was copied here, for where the system's clipboard cannot be used; and whether it could be. */
  const clipboard = useRef<{ text: string; shared: boolean; cells?: string }>({ text: '', shared: false })
  /** A copy being placed, following the pointer. */
  const [pasting, setPasting] = useState<{ content: ClipboardContent; cursor: Vec2 | null } | null>(null)
  /** COPYBASE: waiting for the point the copy is to be placed by. */
  const [basePick, setBasePick] = useState(false)
  const [ownGrid, setOwnGrid] = useState(givenGrid ?? { snap: false, spacing: 10 })
  const grid = givenGrid ?? ownGrid
  const gridSize = grid.snap && grid.spacing > 0 ? grid.spacing : 0
  function changeGrid(next: { snap: boolean; spacing: number }) {
    setOwnGrid(next)
    onGridChange?.(next)
  }
  const layerRenamed = useRef(<T extends string>(id: T) => id)
  const typedSinceEnter = useRef(false)
  const [chainBase, setChainBase] = useState<ElementId | null>(null)
  const [lastCommand, setLastCommand] = useState<CommandName | null>(null)
  const [pending, setPending] = useState<'erase' | 'join' | 'array' | 'copyclip' | 'cutclip' | 'copybase' | null>(null)
  /** What the last opened file left to say. */
  const [notice, setNotice] = useState<string | null>(null)
  // A layer that is gone (removed, undone, another document) is no longer current.
  const layer = given.layers?.some((entry) => entry.id === chosenLayer) ? chosenLayer : null

  // The document's blocks, and the built-in symbols it does not hold yet.
  const choices = [
    ...(given.blocks ?? []).map(({ id, name }) => ({ id, name })),
    ...BUILT_IN_SYMBOLS.filter((name) => !getBlockById(given.blocks, symbolBlockId(name))).map((name) => ({
      id: symbolBlockId(name),
      name: symbolNames?.[name] ?? name,
    })),
  ]
  const chosenBlock = choices.some((choice) => choice.id === blockChoice) ? blockChoice : choices[0]?.id

  /** The chosen block: the document's, or the built-in symbol made for its units. */
  function blockToPlace(): BlockDefinition | undefined {
    const own = getBlockById(document.blocks, chosenBlock ?? '')
    if (own) return own
    const symbol = BUILT_IN_SYMBOLS.find((name) => symbolBlockId(name) === chosenBlock)
    if (!symbol) return undefined
    return { ...createSymbolBlock(symbol, document.units), name: symbolNames?.[symbol] ?? symbol }
  }

  function insertOf(block: BlockDefinition, at: Vec2, id: ElementId) {
    const rotation = parseLength(placing.rotation) ?? 0
    return createInsertElement(
      block,
      {
        id,
        at,
        scale: parseLength(placing.scale) ?? 1,
        // Typed angles turn counterclockwise.
        rotation: rotation === 0 ? 0 : -rotation,
        order: Math.max(0, ...history.current.current.elements.map((element) => element.order)) + 1,
        ...(layer === null ? null : { layerId: layer }),
      },
      [...(document.blocks ?? []), block],
    )
  }

  function place(at: Vec2) {
    const block = blockToPlace()
    if (!block) return
    const { id, sequence } = newId('insert')
    const doc = history.current.current
    // A symbol becomes part of the document the first time it is placed.
    const blocks = getBlockById(doc.blocks, block.id) ? doc.blocks : [...(doc.blocks ?? []), block]
    commit({ ...insertElement({ ...doc, blocks }, insertOf(block, at, id)), nextElementSeq: sequence + 1 })
  }

  const boxes = toReferenceElements(references)
  const snapped = (point: Vec2) =>
    resolveDrawingPoint([...getDrawnElements(document), ...boxes], point, { snapRadius: 10 / document.camera.zoom, ortho, gridSize, ...snapping.settings }).point

  function makeSelectionBlock(name: string) {
    const doc = history.current.current
    const elements = doc.elements.filter((element) => selected.includes(element.id))
    // The base is the lower left corner of what was chosen.
    const { bounds } = toSvgFragment(elements, { blocks: doc.blocks })
    if (!bounds) return
    const made = makeBlock(doc, selected, name, { x: bounds.x, y: bounds.y + bounds.height })
    if (!made) return
    const renamed = commit(made.document)
    setSelection([renamed(made.insertId)])
    setTool('select')
  }

  const opening = useRef(0)
  const latest = useRef({ replace: (_: EditorDocument) => {}, paste: (_: string) => {}, document: () => given })
  latest.current.paste = (found) => startPaste(found)
  latest.current.document = () => history.current.current
  latest.current.replace = (next) => {
    finish()
    setSelection([])
    commit(next, true)
  }

  /** Replaces the drawing with a DXF file's, as one step that can be undone. */
  async function openDxf(file: File) {
    const asked = (opening.current += 1)
    const was = history.current.current
    try {
      // Before reading it all into memory: a byte is at least a third of a character.
      if (file.size > 90_000_000) throw new DxfError('file-too-large')
      // A file's layouts come in only where layouts are on: with them the drawing is schemaVersion 6.
      const result = fromDxf(decodeDxf(new Uint8Array(await file.arrayBuffer())), withLayouts ? { layouts: true } : undefined)
      if (onImport) {
        const yes = await onImport(result)
        // A file opened since takes this one's place.
        if (!yes || asked !== opening.current) return
        const now = latest.current.document()
        if ((['elements', 'layers', 'blocks', 'units', 'drawingScale', 'dimensionStyles', 'layouts'] as const).some((key) => now[key] !== was[key])) {
          setNotice(text['open-changed'])
          return
        }
      } else if (asked !== opening.current) return
      const { document: read, skipped, approximated } = result
      // The host may have taken its time: the drawing is replaced as the editor is now.
      latest.current.replace(read)
      const { bounds } = toSvgFragment(read.elements, { layers: read.layers, blocks: read.blocks })
      if (bounds) view.setCamera(fitCamera(bounds, width, height))
      const counted = (label: string, counts: Record<string, number>) => {
        // `TYPE (reason)`: the type is DXF's own name, the reason is put in the host's words.
        const said = (name: string) =>
          name.replace(/\((.+)\)$/, (whole, reason: string) => {
            const note = DXF_NOTES.find((key) => DEFAULT_LABELS[`dxf-note-${key}`] === reason)
            return note ? `(${text[`dxf-note-${note}`]})` : whole
          })
        const list = Object.entries(counts).map(([type, count]) => `${said(type)} × ${count}`)
        return list.length > 0 ? `${label}: ${list.join(', ')}` : ''
      }
      setNotice([counted(text['not-read'], skipped), counted(text.approximated, approximated)].filter(Boolean).join('  ·  ') || null)
    } catch (error) {
      if (asked !== opening.current) return
      const why =
        error instanceof DxfError
          ? formatDxfError(text[`dxf-${error.code}`], error.params)
          : error instanceof Error
            ? error.message
            : String(error)
      setNotice(`${text['open-failed']}: ${why}`)
    }
  }

  /** The sheet as chosen; an empty scale fills the paper. */
  function layOut(chosen: NonNullable<typeof sheet>) {
    const scale = Number(chosen.scale) > 0 ? Number(chosen.scale) : undefined
    const layout: SheetOptions = { paper: chosen.paper, orientation: chosen.landscape ? 'landscape' : 'portrait', scale }
    const base = toSvgSheet(document, { ...layout, images: underlay.whole })
    const fields: [string, string][] = [
      [text['scale-field'], `1:${formatDimensionValue(base.scale)}`],
      [text['units-field'], document.units ?? '—'],
      [text['date-field'], new Date().toLocaleDateString('sv-SE')],
    ]
    return toSvgSheet(document, { ...layout, images: underlay.whole, titleBlock: { title: chosen.title, fields } })
  }

  function printSheet(chosen: NonNullable<typeof sheet>) {
    printPage(layOut(chosen), chosen.title)
  }

  function printPage(page: Parameters<typeof toPrintHtml>[0], title: string) {
    // A frame of its own, so that only the sheet prints.
    const frame = window.document.createElement('iframe')
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0'
    frame.srcdoc = toPrintHtml(page, title)
    frame.onload = () => {
      frame.contentWindow!.onafterprint = () => frame.remove()
      frame.contentWindow!.print()
    }
    window.document.body.appendChild(frame)
  }

  function saveSheet(chosen: NonNullable<typeof sheet>) {
    saveSvg(layOut(chosen).svg, chosen.title)
  }

  function saveSvg(svg: string, title: string) {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    const link = window.document.createElement('a')
    link.href = url
    link.download = `${title.trim().replace(/[\\/:*?"<>|]+/g, '_') || 'drawing'}.svg`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const existing = useMemo(() => new Set(given.elements.map((element) => element.id)), [given.elements])
  const selected = selection.filter((id) => existing.has(id))

  const newId = (prefix: string) => {
    const doc = history.current.current
    const taken = new Set(doc.elements.map((element) => element.id))
    let sequence = Math.max(1, doc.nextElementSeq)
    while (taken.has(createElementId(sequence, prefix))) sequence += 1
    return { id: createElementId(sequence, prefix), sequence }
  }
  const addElement = (element: Parameters<typeof insertElement>[1], sequence: number) => {
    const doc = history.current.current
    // New elements go on the current layer and take their look from it.
    const placed =
      layer === null
        ? element
        : { ...element, layerId: layer, byLayer: { color: true, lineType: true, lineWeight: true } }
    const renamed = commit({ ...insertElement(doc, placed), nextElementSeq: sequence + 1 })
    return renamed(placed.id)
  }

  const [along, setAlong] = useState({ count: '5', length: '', block: '', align: true, by: 'delta' as Lengthening['type'], value: '' })
  const alongOptions = {
    ...(along.block && getBlockById(document.blocks, along.block) ? { blockId: along.block, align: along.align } : null),
    ...(layer === null ? null : { layerId: layer, byLayer: { color: true, lineType: true, lineWeight: true } }),
  }
  const [pathArray, setPathArray] = useState({ by: 'count' as 'count' | 'distance', count: '5', distance: '', align: true })
  const command: ModifyCommand | null =
    tool === 'array-path'
      ? {
          type: 'array-path',
          align: pathArray.align,
          ...(pathArray.by === 'count'
            ? { count: Number(pathArray.count) }
            : { spacing: parseLength(pathArray.distance, document.units) ?? 0 }),
        }
      : tool === 'divide'
      ? { type: 'divide', count: Number(along.count), ...alongOptions }
      : tool === 'measure-place'
        ? { type: 'measure-place', length: parseLength(along.length, document.units) ?? 0, ...alongOptions }
        : tool === 'lengthen'
          ? // A percentage is a number of its own; lengths are read in the drawing's units.
            { type: 'lengthen', change: { type: along.by, value: parseLength(along.value, along.by === 'percent' ? undefined : document.units) ?? Number.NaN } }
          : modifyCommand(tool, parseLength(distance, document.units), parseLength(radius, document.units), Number(array.count))
  const needsSelection = tool === 'array-polar' || tool === 'array-path' || tool === 'move' || tool === 'copy' || tool === 'rotate' || tool === 'scale' || tool === 'mirror' || tool === 'align'
  /** Clicks choose objects: the select tool, and a command that still has nothing to act on. */
  const selecting = tool === 'select' || (needsSelection && selected.length === 0)

  const line = useLineTool({
    snapping: snapping.settings,
    document,
    gridSize,
    references,
    ortho,
    onSegment: ({ start, end }) => {
      const { id, sequence } = newId('shape')
      const order = Math.max(0, ...history.current.current.elements.map((element) => element.order)) + 1
      addElement(createLineElement({ id, start, end, order }), sequence)
    },
  })
  const modify = useModifyTool({
    snapping: snapping.settings,
    document,
    gridSize,
    references,
    command: selecting ? null : command,
    selection: needsSelection || tool === 'matchprop' ? selected : [],
    ortho,
    onChange: commit,
    onRefused: (reason) => setNotice(text[`refused-${reason}`]),
  })
  /** A leader whose line is drawn and whose note is being written; not in the document yet. */
  const [leader, setLeaderState] = useState<LeaderElement | null>(null)
  const pendingLeader = useRef<LeaderElement | null>(null)
  function setLeader(next: LeaderElement | null) {
    pendingLeader.current = next
    setLeaderState(next)
  }

  /** A new dimension or leader in the current style, when there is one. */
  function styled<T extends DimensionElement | LeaderElement>(made: T): T {
    const style = history.current.current.dimensionStyles?.find((entry) => entry.id === dimensionStyle)
    return style ? (inDimensionStyle(history.current.current, made, style) as T) : made
  }

  /** Puts the waiting leader in the drawing, with a note if one is given. */
  function endLeader(values?: LeaderValues) {
    const waiting = pendingLeader.current
    if (!waiting) return
    setLeader(null)
    const { id, sequence } = newId('shape')
    const order = Math.max(0, ...history.current.current.elements.map((element) => element.order)) + 1
    addElement(styled(withNote({ ...waiting, id, order }, values ?? { text: '', arrow: true, balloon: false })), sequence)
  }

  /** New words or a new arrowhead for a leader that is there. */
  function changeLeader(id: ElementId, values: LeaderValues) {
    const doc = history.current.current
    const elements = doc.elements.map((element) => {
      if (element.id !== id || element.type !== 'leader') return element
      const next = withNote(element, values)
      return next.text === element.text && next.arrow === element.arrow && next.frame === element.frame ? element : next
    })
    if (elements.some((element, index) => element !== doc.elements[index])) commit({ ...doc, elements })
  }

  const [tableSize, setTableSize] = useState({ rows: '3', columns: '3' })
  /** Cells pasted with no table to take them, waiting for the place of a new one. */
  const [pastedCells, setPastedCells] = useState<string[][] | null>(null)
  /** The cell of the chosen table that is being written in. */
  const [cell, setCell] = useState<{ id: ElementId; row: number; col: number; focus: number } | null>(null)
  // A new number each time, so that going to the same cell again takes the focus again.
  const focusCount = useRef(0)
  /** The other corner of a range of cells, from the cell being written in. */
  const [reach, setReach] = useState<{ id: ElementId; from: string; row: number; col: number } | null>(null)

  /** A table of so many rows and columns with its top left corner at a point, lettered as dimensions are. */
  function newTable(at: Vec2, rows: number, columns: number, id: ElementId) {
    const typed = parseLength(textSize, history.current.current.units)
    const fontSize = paperFontSize(history.current.current) ?? (typed !== null && typed > 0 ? typed : 14)
    const order = Math.max(0, ...history.current.current.elements.map((element) => element.order)) + 1
    return createTableElement({
      id, at, order,
      columns: Array<number>(columns).fill(fontSize * 8),
      rows: Array<number>(rows).fill(fontSize * 1.6),
      style: { fontSize },
    })
  }

  function placeTable(at: Vec2) {
    const rows = pastedCells?.length ?? Math.round(Number(tableSize.rows))
    const columns = pastedCells ? Math.max(1, ...pastedCells.map((row) => row.length)) : Math.round(Number(tableSize.columns))
    const fits = rows >= 1 && columns >= 1 && rows <= TABLE_LIMITS.rows && columns <= TABLE_LIMITS.columns && rows * columns <= TABLE_LIMITS.cells
    const { id, sequence } = newId('shape')
    const empty = fits ? newTable(at, rows, columns, id) : null
    const made = empty && pastedCells ? pasteCells(empty, { row: 0, col: 0 }, pastedCells) : empty
    if (!made) {
      setNotice(text['table-too-large'])
      return
    }
    const added = addElement(made, sequence)
    choose('select')
    setSelection([added])
    if (!pastedCells) setCell({ id: added, row: 0, col: 0, focus: (focusCount.current += 1) })
  }

  /** Changes a table that is there; false, with a word why, when the change cannot be made. */
  function changeTable(
    id: ElementId,
    change: (table: TableElement) => TableElement | null,
    refused: 'table-too-large' | 'table-text-too-long' = 'table-too-large',
  ): boolean {
    const doc = history.current.current
    const table = pickable().find((element) => element.id === id)
    const own = doc.elements.find((element) => element.id === id)
    // A locked table, or one on a locked layer, is left alone.
    if (readOnly || !table || own?.type !== 'table') return false
    const next = change(own)
    if (!next) {
      setNotice(text[refused])
      return false
    }
    if (next !== own) commit({ ...doc, elements: doc.elements.map((element) => (element.id === id ? next : element)) })
    return true
  }

  /** Rows and columns in and out, and cells merged and taken apart, round the cell being written in. */
  function tableAction(id: ElementId, action: TableAction, at: CellPlace, end: CellPlace | undefined) {
    let next = at
    let erased = false
    const done = changeTable(id, (table) => {
      const here = tableCellAt(table, at)
      const below = at.row + (here?.rowSpan ?? 1)
      const right = at.col + (here?.colSpan ?? 1)
      switch (action) {
        case 'row-above':
          next = { row: at.row + 1, col: at.col }
          return insertInTable(table, 'row', at.row)
        case 'row-below':
          return insertInTable(table, 'row', below)
        case 'column-left':
          next = { row: at.row, col: at.col + 1 }
          return insertInTable(table, 'column', at.col)
        case 'column-right':
          return insertInTable(table, 'column', right)
        case 'delete-row':
          next = { row: Math.max(0, Math.min(at.row, table.rows.length - 2)), col: at.col }
          return removeFromTable(table, 'row', at.row) ?? table
        case 'delete-column':
          next = { row: at.row, col: Math.max(0, Math.min(at.col, table.columns.length - 2)) }
          return removeFromTable(table, 'column', at.col) ?? table
        case 'merge-cells': {
          if (!end) return table
          const range = tableRange(table, at, end)
          next = range
          // Only the top left words stay; say so when others go.
          erased = table.cells.some(
            (cell) =>
              cell.text !== '' && (cell.row !== range.row || cell.col !== range.col) &&
              cell.row >= range.row && cell.row < range.row + range.rowSpan && cell.col >= range.col && cell.col < range.col + range.colSpan,
          )
          return mergeCells(table, at, end)
        }
        case 'split-cell':
          return splitCell(table, at)
      }
    })
    setReach(null)
    if (done && erased) setNotice(text['merge-erased'])
    // Refused, the cell stays where it was.
    if (!done) next = at
    setCell({ id, row: next.row, col: next.col, focus: (focusCount.current += 1) })
  }

  const drawShape = DRAW_TOOLS.has(tool) ? (tool as DrawShape) : null
  // As AutoCAD's frames setting, one for the whole drawing: a new wipeout has an outline unless the others have none.
  const wipeouts = allWipeouts(document)
  const frames = paperSpace?.frames ?? {
    any: wipeouts.length > 0,
    framed: wipeouts.length === 0 || wipeouts.some((element) => element.frame),
    toggle: () => {
      const doc = history.current.current
      const now = allWipeouts(doc)
      commit(withWipeoutFrames(doc, !now.some((element) => element.frame)))
    },
  }
  const draw = useDrawTool({
    snapping: snapping.settings,
    document,
    gridSize,
    references,
    shape: drawShape,
    ortho,
    sides: parseLength(sides) ?? undefined,
    frame: frames.framed,
    // A leader is lettered as dimensions are: by the drawing's scale where it has one.
    fontSize: (tool === 'leader' ? paperFontSize(document) : null) ?? parseLength(textSize, document.units) ?? undefined,
    nextId: () => newId('shape').id,
    onElement: (made) => {
      // A leader waits for its note.
      if (made.type === 'leader') setLeader(made)
      else addElement(made, Number(made.id.slice(made.id.lastIndexOf('-') + 1)))
    },
  })
  const dimensionKind = tool in DIMENSION_TOOLS ? DIMENSION_TOOLS[tool as keyof typeof DIMENSION_TOOLS] : null
  const dimension = useDimensionTool({
    snapping: snapping.settings,
    document,
    gridSize,
    references,
    kind: dimensionKind,
    nextId: () => newId('dim').id,
    onDimension: (made) => addElement(styled(made), Number(made.id.slice(made.id.lastIndexOf('-') + 1))),
  })

  const chainMode = CHAIN_TOOLS[tool] ?? null
  const chain = useDimensionChain({
    snapping: snapping.settings,
    document,
    gridSize,
    references,
    mode: chainMode,
    base: chainBase,
    nextId: () => newId('dim').id,
    // Like its base it keeps its layer and style, whatever the current layer is.
    onDimension: (made) => {
      const doc = history.current.current
      return commit({ ...insertElement(doc, made), nextElementSeq: Number(made.id.slice(made.id.lastIndexOf('-') + 1)) + 1 })(made.id)
    },
  })

  /** HATCH by a point inside: the outline round it becomes a closed polyline with the hatching and no line of its own. */
  function hatchAt(point: Vec2) {
    // Locked elements bound an area as others do.
    const shown = applyLayers(getDrawnElements(history.current.current), history.current.current.layers)
    const found = findBoundary(shown, point)
    setOpenEnds(found.openEnds)
    const settings = areaHatch.current
    if (!found.outline || !settings) {
      setNotice(found.openEnds.length > 0 ? text['boundary-open'] : text['boundary-none'])
      return
    }
    const color = settings.color ?? given.layers?.find((entry) => entry.id === layer)?.color ?? '#111827'
    const { id, sequence } = newId('shape')
    const order = Math.max(0, ...history.current.current.elements.map((element) => element.order)) + 1
    addElement(
      createPolylineElement({ id, order, closed: true, points: found.outline, style: { stroke: 'none', hatch: { ...settings, color } } }),
      sequence,
    )
    setNotice(found.islands ? text['boundary-islands'] : null)
  }

  function placeDefinition(point: Vec2) {
    if (!defining) return
    setDefining(null)
    const doc = history.current.current
    const insert = doc.elements.find((element) => element.id === defining.insertId)
    if (insert?.type !== 'insert') return
    const block = getBlockById(doc.blocks, insert.blockId)
    if (!block) return
    // Lettered as other text here, whatever the size of this insert.
    const typed = parseLength(textSize, document.units)
    const fontSize = (paperFontSize(document) ?? (typed !== null && typed > 0 ? typed : 14)) / insert.scale
    const definition = { ...defining.definition, at: toBlockPoint(insert, point), fontSize }
    commit(setAttributeDefinitions(doc, block.id, [...(block.attributeDefinitions ?? []), definition]))
  }

  // Changing lines ends with another tool, or another choice of what to work on.
  useEffect(() => {
    if (branching && (tool !== 'select' || selection.length !== 1 || selection[0] !== branching.id)) setBranching(null)
  }, [branching, tool, selection])

  // An underlay being put in or fitted is dropped with another tool.
  useEffect(() => {
    if (tool !== 'select' || readOnly) {
      setUnderlayPlacing(null)
      setScaling(null)
    }
  }, [tool, readOnly])

  /** Has the host keep a chosen file; what it says of it, or null with the reason shown. */
  async function keepFile(file: File) {
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      setNotice(text['underlay-refused'])
      return null
    }
    try {
      const kept = await images!.add!(file)
      if (typeof kept?.id !== 'string' || !kept.id || !(kept.width > 0 && kept.height > 0)) throw new Error('no size')
      return { source: { id: kept.id, name: kept.name || file.name }, pixels: { width: kept.width, height: kept.height } }
    } catch (error) {
      setNotice(text['underlay-failed'].replace('{reason}', error instanceof Error ? error.message : String(error)))
      return null
    }
  }

  async function addUnderlay(file: File) {
    const kept = await keepFile(file)
    if (!kept) return
    choose('select')
    setSelection([])
    setScaling(null)
    setPointing(null)
    setUnderlayPlacing(kept)
    toInput()
  }

  /** Another file for an underlay that is there: the same middle and width, the new picture's shape. */
  async function replaceUnderlay(id: ElementId, file: File) {
    const kept = await keepFile(file)
    if (!kept) return
    changeUnderlay(id, (element) => {
      const height = (element.width * kept.pixels.height) / kept.pixels.width
      return { ...element, source: kept.source, pixels: kept.pixels, height, y: element.y + (element.height - height) / 2 }
    })
  }

  function changeUnderlay(id: ElementId, change: (element: ImageElement) => ImageElement) {
    const doc = history.current.current
    commit({ ...doc, elements: doc.elements.map((element) => (element.id === id && element.type === 'image' ? change(element) : element)) })
  }

  /** The box of a picture drawn from its lower left corner to the pointer, in its own shape. */
  function underlayBox(at: Vec2, to: Vec2, pixels: ImageElement['pixels']) {
    const ratio = pixels.height / pixels.width
    const width = Math.max(Math.abs(to.x - at.x), Math.abs(to.y - at.y) / ratio)
    return { x: to.x < at.x ? at.x - width : at.x, y: to.y > at.y ? at.y + width * ratio : at.y, width }
  }

  function placeUnderlay(point: Vec2) {
    if (!underlayPlacing) return
    if (!underlayPlacing.at) {
      setUnderlayPlacing({ ...underlayPlacing, at: point })
      setPointing(null)
      return
    }
    const box = underlayBox(underlayPlacing.at, point, underlayPlacing.pixels)
    if (box.width > 0) insertUnderlay(box.x, box.y, box.width)
  }

  /** Puts the waiting picture in, its lower left corner at the point, under everything else. */
  function insertUnderlay(x: number, bottom: number, width: number) {
    if (!underlayPlacing) return
    setUnderlayPlacing(null)
    const doc = history.current.current
    const { id, sequence } = newId('image')
    const order = Math.min(0, ...doc.elements.map((element) => element.order)) - 1
    const y = bottom - (width * underlayPlacing.pixels.height) / underlayPlacing.pixels.width
    const added = addElement(createImageElement({ id, source: underlayPlacing.source, pixels: underlayPlacing.pixels, x, y, width, order }), sequence)
    setSelection([added])
  }

  function scalePoint(point: Vec2) {
    if (!scaling) return
    if (!scaling.from) setScaling({ ...scaling, from: point })
    else if (point.x !== scaling.from.x || point.y !== scaling.from.y) setScaling({ ...scaling, to: point })
  }

  /** Sizes the underlay so that the two points are as far apart as typed, the first staying where it is. */
  function fitScale(typed: string): boolean {
    if (!scaling?.from || !scaling.to) return false
    const length = parseLength(typed, history.current.current.units)
    if (length === null || !(length > 0)) return false
    const { id, from, to } = scaling
    const factor = length / Math.hypot(to.x - from.x, to.y - from.y)
    setScaling(null)
    changeUnderlay(id, (element) => {
      // The box grows about the first point, its turn kept.
      const width = element.width * factor
      const height = element.height * factor
      const x = from.x + (element.x + element.width / 2 - from.x) * factor - width / 2
      const y = from.y + (element.y + element.height / 2 - from.y) * factor - height / 2
      return { ...element, x, y, width, height }
    })
    return true
  }

  /** The leader whose lines are being changed, while it is still the one chosen. */
  function branchingLeader(): LeaderElement | null {
    if (!branching || readOnly || tool !== 'select') return null
    const element = history.current.current.elements.find((entry) => entry.id === branching.id)
    return element?.type === 'leader' && selection.length === 1 && selection[0] === element.id ? element : null
  }

  /** Adds a line to the point, or takes away the line that the point is on. */
  function branchAt(point: Vec2) {
    const leader = branchingLeader()
    if (!leader || !branching) return
    let next = leader
    if (branching.way === 'add') next = addLeaderLine(leader, point)
    else {
      const local = toLocalPoint(leader, point)
      const { path, branches } = getLeaderGeometry(leader)
      const lines = [path, ...branches.map((branch) => branch.path)]
      const reach = 6 / document.camera.zoom
      const found = lines.findIndex((line) => hitTestPolyline(line, local, reach))
      if (found < 0) return
      next = removeLeaderLine(leader, found)
      // The last further line is gone: there is nothing left to take.
      if (!next.branches) setBranching(null)
    }
    const doc = history.current.current
    if (next !== leader) commit({ ...doc, elements: doc.elements.map((element) => (element.id === next.id ? next : element)) })
  }

  /**
   * Copies the selection, and with `cut` takes it out: what is locked stays. The text of the copy, or null when there was
   * nothing to take.
   */
  function copy(cut: boolean, base?: Vec2): string | null {
    const doc = history.current.current
    const allowed = new Set(pickable().map((element) => element.id))
    const ids = cut ? selected.filter((id) => allowed.has(id)) : selected
    const content = copyElements(doc, ids, base)
    if (!content) return null
    const text = writeClipboard(content)
    clipboard.current = { text, shared: false }
    if (cut) {
      commit(cleanupEmptyEditorGroups(deleteElements(doc, content.document.elements.map((element) => element.id))))
      setSelection([])
    }
    return text
  }

  /** Puts a copy on the system's clipboard too, where that is allowed. */
  function share(text: string | null) {
    if (text === null) return
    const sent = asCells() ?? text
    clipboard.current.cells = sent === text ? undefined : sent
    void window.navigator.clipboard?.writeText(sent).then(
      () => (clipboard.current.shared = clipboard.current.text === text),
      () => {},
    )
  }

  /** The one chosen table's cells as text, or null when what is chosen is something else. */
  function asCells(): string | null {
    const chosen = history.current.current.elements.filter((element) => selected.includes(element.id))
    return chosen.length === 1 && chosen[0].type === 'table' ? tableText(chosen[0]) : null
  }

  /** Starts underlayPlacing what a clipboard held: the system's, else what was copied here if that never reached the system. */
  function startPaste(found: string, cellsSaid = found.includes('\t')) {
    // What went out as a table's cells comes back as the table.
    const systemText = clipboard.current.cells !== undefined && found === clipboard.current.cells ? clipboard.current.text : found
    if (!readClipboard(systemText) && cellsSaid && !readOnly) {
      const cells = parseCellText(systemText)
      if (cellPlace && editedTable) changeTable(editedTable.id, (table) => pasteCells(table, cellPlace, cells))
      else {
        choose('table')
        setPastedCells(cells)
      }
      return
    }
    const content =
      readClipboard(systemText) ?? (clipboard.current.shared && systemText !== '' ? null : readClipboard(clipboard.current.text))
    if (!content) {
      setNotice(systemText === '' ? text['clipboard-empty'] : text['clipboard-refused'])
      return
    }
    choose('select')
    setSelection([])
    setPasting({ content, cursor: null })
  }

  async function pasteFromSystem() {
    let found = ''
    try {
      found = (await window.navigator.clipboard?.readText()) ?? ''
    } catch {
      // Not allowed to look: only what was copied here can be pasted.
    }
    latest.current.paste(found)
  }

  function paste(at: Vec2) {
    if (!pasting) return
    const made = pasteClipboard(history.current.current, pasting.content, at)
    setPasting(null)
    const renamed = commit(made.document)
    setSelection(made.ids.map(renamed))
  }

  /** The point COPYBASE waited for. */
  function copyFrom(point: Vec2) {
    setBasePick(false)
    share(copy(false, point))
  }

  /**
   * Whether a copy, cut or paste in the editor is meant for the drawing: not from a field with text in it, nor while
   * words of the page are marked. Only the empty input line passes its keys on.
   */
  function clipboardForDrawing(event: ClipboardEvent): boolean {
    const target = event.target
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return false
    if (target instanceof HTMLInputElement) {
      return target.value === '' && Boolean(target.parentElement?.classList.contains('flowmat-drafting-input'))
    }
    return (window.getSelection()?.toString() ?? '') === ''
  }

  function copied(event: ClipboardEvent, cut: boolean) {
    if (paper || blockOpen || event.defaultPrevented || !clipboardForDrawing(event) || (cut && readOnly) || selected.length === 0) return
    const made = copy(cut)
    if (made === null) return
    event.preventDefault()
    const cells = asCells()
    event.clipboardData.setData('text/plain', cells ?? made)
    clipboard.current.cells = cells ?? undefined
    clipboard.current.shared = true
  }

  function pasted(event: ClipboardEvent) {
    if (paper || blockOpen) return
    if (event.defaultPrevented || readOnly || !clipboardForDrawing(event)) return
    const found = event.clipboardData.getData('text/plain')
    // Other text pasted into the input line, such as a point, is the line's; cells of a spreadsheet are a table's.
    const cells = isCells(event.clipboardData)
    if (event.target instanceof HTMLInputElement && !readClipboard(found) && !cells && found !== clipboard.current.cells) return
    event.preventDefault()
    startPaste(found, cells)
  }

  /** MTEXT's corners: the first, then the opposite one. */
  function textCorner(point: Vec2) {
    if (!textBox || textBox.done) setTextBox({ from: point, to: point, done: false })
    else if (point.x !== textBox.from.x) setTextBox({ ...textBox, to: point, done: true })
  }

  function addTextBlock(values: TextValues) {
    if (!textBox) return
    const { id, sequence } = newId('shape')
    const order = Math.max(0, ...history.current.current.elements.map((element) => element.order)) + 1
    const x = Math.min(textBox.from.x, textBox.to.x)
    const y = Math.min(textBox.from.y, textBox.to.y)
    const fontSize = parseLength(textSize, document.units) ?? 14
    const made = createTextElement({ id, order, x, y, width: 0, height: 0, text: values.text, style: { fontSize: fontSize > 0 ? fontSize : 14 } })
    addElement(fitTextBox({ ...made, ...values }), sequence)
    setTextBox(null)
  }

  /** New words or a new setting for a text that is there. */
  function changeText(id: ElementId, values: TextValues) {
    const doc = history.current.current
    const elements = doc.elements.map((element) => {
      if (element.id !== id || element.type !== 'text') return element
      const same = (['text', 'wrapWidth', 'lineSpacing', 'align'] as const).every((key) => element[key] === values[key])
      if (same) return element
      const next = { ...element, ...values }
      for (const key of ['wrapWidth', 'lineSpacing', 'align'] as const) if (next[key] === undefined) delete next[key]
      return fitTextBox(next)
    })
    if (elements.some((element, index) => element !== doc.elements[index])) commit({ ...doc, elements })
  }

  /** The visible, unlocked elements: what can be picked. */
  const pickable = () => applyLayers(document.elements, document.layers).filter((element) => !element.hidden && !element.locked)

  const gripped = useMemo(
    () =>
      readOnly || tool !== 'select' || selection.length === 0
        ? []
        : applyLayers(given.elements, given.layers).filter(
            (element) => !element.hidden && !element.locked && selection.includes(element.id),
          ),
    [readOnly, tool, selection, given.elements, given.layers],
  )
  const root = useRef<HTMLDivElement>(null)
  const grips = useGripEdit({
    snapping: snapping.settings,
    document,
    gridSize,
    elements: gripped,
    references,
    ortho,
    // A view's width around the viewBox, for windows of another shape.
    view: {
      x: (-width - document.camera.x) / document.camera.zoom,
      y: (-height - document.camera.y) / document.camera.zoom,
      width: (width * 3) / document.camera.zoom,
      height: (height * 3) / document.camera.zoom,
    },
    gripLabel: (grip: Grip) => `${text[`grip-${grip.kind}`]} ${grip.index + 1}`,
    onPicked: () => root.current?.querySelector<HTMLInputElement>('.flowmat-drafting-input input')?.focus(),
    onElement: (element) => {
      const doc = history.current.current
      let elements = doc.elements.map((entry) => (entry.id === element.id ? element : entry))
      // A group's box holds its members.
      const group = elements.find((entry) => entry.id === element.parentId && entry.type === 'group')
      if (group?.type === 'group') {
        const bounds = getSelectedElementBounds({ ...doc, elements, selectedIds: [...group.childIds] })
        if (bounds) elements = elements.map((entry) => (entry === group ? { ...group, ...bounds } : entry))
      }
      commit({ ...doc, elements })
    },
  })

  function choose(tools: DraftingTool) {
    snapping.done()
    setTab((was) => TAB_OF[tools] ?? was)
    if (CHAIN_TOOLS[tools]) {
      const base = findChainBase(pickable(), selected)
      if (!base) {
        setNotice(text['no-base-dimension'])
        return
      }
      setChainBase(base.id)
    }
    chain.cancel()
    setOpenEnds([])
    setTextBox(null)
    setDefining(null)
    setPasting(null)
    setPastedCells(null)
    setBasePick(false)
    // A polyline being drawn is kept.
    draw.finish()
    draw.cancel()
    // Its line is drawn: it stays, without a note.
    endLeader()
    line.cancel()
    modify.cancel()
    dimension.cancel()
    grips.cancel()
    setMarquee(null)
    setMeasure(null)
    setInsertAt(null)
    setNotice(null)
    setPending(null)
    setTool(tools)
  }

  function join() {
    const doc = history.current.current
    const chosen = selected.flatMap((id) => doc.elements.filter((element) => element.id === id))
    const allowed = new Set(pickable().map((element) => element.id))
    const joined = joinElements(chosen.filter((element) => allowed.has(element.id)))
    if (!joined) return
    const gone = new Set(joined.used)
    commit({
      ...doc,
      elements: doc.elements.flatMap((element) =>
        element.id === joined.element.id ? [joined.element] : gone.has(element.id) ? [] : [element],
      ),
    })
    setSelection([joined.element.id])
  }

  /** A rectangular array of the selection, spaced in drawing units; rows go down the canvas. */
  function makeArray() {
    const doc = history.current.current
    const chosen = doc.elements.filter((element) => selected.includes(element.id))
    const rowSpacing = parseLength(array['row-spacing'], document.units)
    const columnSpacing = parseLength(array['column-spacing'], document.units)
    const rows = Number(array.rows)
    const columns = Number(array.columns)
    if (chosen.length === 0 || rowSpacing === null || columnSpacing === null) return
    if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1 || rows * columns * chosen.length > 10_000) return
    let sequence = Math.max(1, doc.nextElementSeq)
    const taken = new Set(doc.elements.map((element) => element.id))
    const nextId = () => {
      while (taken.has(createElementId(sequence, 'shape'))) sequence += 1
      const id = createElementId(sequence, 'shape')
      taken.add(id)
      return id
    }
    const copies = arrayRectangular(chosen, { rows, columns, rowSpacing, columnSpacing }, nextId)
    const top = Math.max(0, ...doc.elements.map((element) => element.order))
    commit({
      ...doc,
      elements: [...doc.elements, ...copies.map((copy, index) => ({ ...copy, order: top + index + 1 }))],
      nextElementSeq: sequence + 1,
    })
  }

  /** Whether a command has been given something and waits for more. */
  const underway = () =>
    textBox !== null || pastedCells !== null || leader !== null || defining !== null || underlayPlacing !== null || scaling !== null || branchingLeader() !== null || pasting !== null || basePick || Boolean(line.from) || draw.state.points.length > 0 || (measure !== null && !measure.done) || insertAt !== null ||
    (dimension.step !== null && !['first-point', 'circle', 'first-line'].includes(dimension.step)) ||
    (modify.step !== null && !['select', 'base-point', 'object', 'window-first', 'mirror-first', 'array-center', 'source-object', 'match-object', 'source-point'].includes(modify.step))

  /** Runs a command by name, as its button would. */
  function runCommand(name: CommandName) {
    setTab((was) => TAB_OF[name] ?? was)
    if (name !== 'undo' && name !== 'redo') setLastCommand(name)
    setNotice(null)
    if (name === 'undo') history.undo()
    else if (name === 'redo') history.redo()
    else if (name === 'zoom-extents') zoomExtents()
    else if (name === 'layers') setShowLayers(!showLayers)
    else if (name === 'underlay') setShowUnderlays(!showUnderlays)
    else if (name === 'find') setShowFind(!showFind)
    else if (name === 'qselect') setShowQuick(!showQuick)
    else if (paperSpace && (name === 'print' || name === 'purge')) return
    else if (name === 'osnap') setShowSnap(!showSnap)
    else if (name === 'dimstyle') setShowStyles(!showStyles)
    else if (name === 'properties') setShowProperties(!showProperties)
    else if (name === 'bedit') editBlock()
    else if (name === 'overkill') setShowOverkill(!showOverkill)
    else if (name === 'purge') setShowPurge(!showPurge)
    else if (name === 'print') setSheet(sheet ?? { paper: 'A4', landscape: true, scale: '', title: '' })
    else if (name === 'hatch') {
      // With closed shapes chosen their hatching is set; else an area is picked.
      const field = tool === 'select' ? root.current?.querySelector<HTMLSelectElement>('.flowmat-drafting-hatch select') : null
      if (field) field.focus()
      else choose('hatch-area')
    } else if (name === 'pasteclip') void pasteFromSystem()
    else if (name === 'gridsnap') changeGrid({ ...grid, snap: !grid.snap })
    else if (name === 'selectsimilar') {
      choose('select')
      if (selected.length > 0) selectSimilar()
      else setNotice(text['select-first'])
    }
    else if (name === 'erase' || name === 'join' || name === 'array' || name === 'copyclip' || name === 'cutclip' || name === 'copybase') {
      choose('select')
      // With objects chosen it acts at once; else it waits for them.
      if (selected.length >= (name === 'join' ? 2 : 1)) act(name)
      else {
        setPending(name)
        setNotice(text['select-first'])
      }
    } else choose(name)
  }

  function act(name: 'erase' | 'join' | 'array' | 'copyclip' | 'cutclip' | 'copybase') {
    setPending(null)
    if (name === 'erase') erase()
    else if (name === 'join') join()
    else if (name === 'array') setShowArray(true)
    else if (name === 'copybase') setBasePick(true)
    else share(copy(name === 'cutclip'))
  }

  /** In DIMCONTINUE and DIMBASELINE, Enter first asks for another base, then ends. */
  function chainEnter() {
    if (chain.picking) choose('select')
    else chain.pickBase()
  }

  /** Enter or Space with nothing typed: ends what is running, or repeats the last command. */
  function enter() {
    // ALIGN takes Enter as an answer: move only, or do not scale.
    if (modify.step === 'second-source' || modify.step === 'align-scale') {
      modify.submit('')
      return
    }
    if (chainMode) {
      chainEnter()
      return
    }
    if (pendingLeader.current) endLeader()
    else if (grips.held || draw.state.points.length > 0 || underway()) finish()
    else if (pending && selected.length > 0) act(pending)
    else if (tool !== 'select') choose('select')
    else if (lastCommand) runCommand(lastCommand)
  }

  /** What was typed in the input line; false when it is not understood. */
  function take(value: string): boolean {
    typedSinceEnter.current = false
    // Only the words of a text are text; anything else may have been typed with the keyboard left in Korean.
    const typed = draw.step === 'text' || !commandLine ? value : toEnglishKeys(value)
    const override = draw.step === 'text' || !awaitsPoint() ? null : findSnapOverride(typed)
    if (override) {
      snapping.live.current.override = override
      setNotice(text['osnap-next'].replace('{kind}', text[`snap-${override}`]))
      return true
    }
    if (grips.held) return grips.submit(typed)
    if (typed.trim() === '' && draw.step !== 'text') {
      if (branchingLeader()) {
        setBranching(null)
        return true
      }
      if (commandLine) enter()
      else if (modify.step === 'second-source' || modify.step === 'align-scale') modify.submit('')
      else if (chainMode) chainEnter()
      else finish()
      return true
    }
    if (pasting || basePick) {
      const at = parsePointInput(typed, { cursor: pasting?.cursor ?? undefined, units: document.units })
      if (at) (pasting ? paste : copyFrom)(at)
      return at !== null
    }
    if (defining) {
      const at = parsePointInput(typed, { units: document.units })
      if (at) placeDefinition(at)
      return at !== null
    }
    if (underlayPlacing) {
      const width = underlayPlacing.at ? parseLength(typed, document.units) : null
      if (width !== null && width > 0) {
        insertUnderlay(underlayPlacing.at!.x, underlayPlacing.at!.y, width)
        return true
      }
      const at = parsePointInput(typed, { from: underlayPlacing.at, units: document.units })
      if (at) placeUnderlay(at)
      return at !== null
    }
    if (scaling) {
      if (scaling.to) return fitScale(typed)
      const at = parsePointInput(typed, { from: scaling.from, units: document.units })
      if (at) scalePoint(at)
      return at !== null
    }
    if (branchingLeader()) {
      const at = parsePointInput(typed, { units: document.units })
      if (at) branchAt(at)
      return at !== null
    }
    if (tool === 'table') {
      const at = parsePointInput(typed, { units: document.units })
      if (at) {
        placeTable(at)
        return true
      }
    }
    if (tool === 'wipeout' && draw.state.points.length === 0 && frames.any && frames.toggle && typed.trim().toLowerCase() === 'f') {
      frames.toggle()
      return true
    }
    const corner = tool === 'mtext' ? parsePointInput(typed, { from: textBox?.from, units: document.units }) : null
    if (corner) textCorner(corner)
    const taken = corner !== null ? true : tool === 'line' ? line.submit(typed) : chainMode ? chain.submit(typed) : drawShape ? draw.submit(typed) : dimensionKind ? dimension.submit(typed) : modify.submit(typed)
    // A typed point is the next point too: what was set for that one alone has had its turn.
    if (taken) snapping.done()
    if (taken || !commandLine || draw.step === 'text') return taken
    const command = findCommand(typed)
    if (command) runCommand(command)
    else if (/^\s*[^\d\s@<,.+-]/.test(typed)) setNotice(text['unknown-command'].replace('{command}', value.trim()))
    return command !== null
  }

  function cancel() {
    // A held grip goes back first; the selection stays.
    if (grips.cancel()) return
    setTextBox(null)
    setLeader(null)
    setPastedCells(null)
    if (pasting || basePick) {
      setPasting(null)
      setBasePick(false)
      return
    }
    if (defining) {
      setDefining(null)
      return
    }
    if (branching) {
      setBranching(null)
      return
    }
    if (underlayPlacing || scaling) {
      setUnderlayPlacing(null)
      setScaling(null)
      return
    }
    setPending(null)
    setNotice(null)
    snapping.done()
    // With nothing under way, Escape leaves the command.
    if (commandLine && !underway() && tool !== 'select') setTool('select')
    draw.cancel()
    line.cancel()
    modify.cancel()
    dimension.cancel()
    setMarquee(null)
    setMeasure(null)
    setSelection([])
  }

  function erase() {
    if (selected.length === 0) return
    const doc = history.current.current
    const allowed = new Set(pickable().map((element) => element.id))
    commit(cleanupEmptyEditorGroups(deleteElements(doc, selected.filter((id) => allowed.has(id)))))
    setSelection([])
  }

  function zoomExtents() {
    const { bounds } = toSvgFragment([...document.elements, ...boxes], { layers: document.layers })
    if (bounds) view.setCamera(fitCamera(bounds, width, height))
  }

  function finish() {
    grips.cancel()
    draw.finish()
    line.cancel()
    modify.cancel()
    dimension.cancel()
  }

  /** Where a measuring point lands: on an object snap if one is near. */
  const measured = (point: Vec2) =>
    resolveDrawingPoint([...pickable(), ...boxes], point, {
      from: measure && !measure.done ? measure.from : undefined,
      snapRadius: 10 / document.camera.zoom,
      ortho,
      gridSize,
      ...snapping.settings,
    }).point

  /** Whether a click or typed words would give a point. */
  const awaitsPoint = () => Boolean(grips.held) || Boolean(pasting) || basePick || Boolean(defining) || Boolean(underlayPlacing) || Boolean(scaling && !scaling.to) || Boolean(branchingLeader()) || (tool !== 'select' && !selecting && draw.step !== 'text')

  function pointerDown(event: SvgEditorPointerEvent) {
    if (event.originalEvent.button !== 0) return
    setNotice(null)
    // The note of a drawn leader is waited for.
    if (pendingLeader.current) return
    const { override } = snapping.live.current
    if (override && override !== 'none' && awaitsPoint()) {
      // Asked for one kind of point, a click that has none in reach places nothing.
      snapping.live.current.found = null
      follow(event)
      const found = snapping.live.current.found as DrawingPoint | null
      if (found && !found.snap) {
        setNotice(text['osnap-none'].replace('{kind}', text[`snap-${override}`]))
        return
      }
    }
    press(event)
    if (tool !== 'select') snapping.done()
  }

  function press(event: SvgEditorPointerEvent) {
    if (pasting) {
      paste(snapped(event.point))
      return
    }
    if (basePick) {
      copyFrom(snapped(event.point))
      return
    }
    if (defining) {
      placeDefinition(snapped(event.point))
      return
    }
    if (underlayPlacing) {
      placeUnderlay(snapped(event.point))
      return
    }
    if (scaling) {
      if (!scaling.to) scalePoint(snapped(event.point))
      return
    }
    if (branchingLeader()) {
      // A line is taken where it is clicked; a new one's tip may snap.
      branchAt(branching!.way === 'add' ? snapped(event.point) : event.point)
      return
    }
    if (tool === 'table') {
      placeTable(snapped(event.point))
      return
    }
    if (tool === 'mtext') {
      textCorner(snapped(event.point))
      return
    }
    if (tool === 'hatch-area') {
      hatchAt(event.point)
      return
    }
    if (tool === 'insert') {
      place(snapped(event.point))
      return
    }
    if (tool === 'measure') {
      const point = measured(event.point)
      setMeasure(measure && !measure.done ? { ...measure, to: point, done: true } : { from: point, to: point, done: false })
      return
    }
    if (tool === 'select' && grips.onPointerDown(event)) return
    // A click on the chosen table picks the cell to write in.
    if (tool === 'select' && editedTable) {
      const place = tablePlaceAt(editedTable, toLocalPoint(editedTable, event.point))
      if (place && pickElement(document, event.point, 6 / document.camera.zoom)?.id === editedTable.id) {
        // With Shift, the range from the cell being written in reaches here.
        // The focus stays in the cell's field, where the next words go.
        if (cellPlace) event.originalEvent.preventDefault()
        if (event.originalEvent.shiftKey && cellPlace) {
          setReach({ id: editedTable.id, from: `${cellPlace.row} ${cellPlace.col}`, ...place })
          return
        }
        setCell({ id: editedTable.id, ...place, focus: (focusCount.current += 1) })
        return
      }
    }
    if (selecting) {
      const hit = pickElement(document, event.point, 6 / document.camera.zoom)
      if (!hit) {
        if (!event.originalEvent.shiftKey) setSelection([])
        setMarquee({ from: event.point, to: event.point })
        return
      }
      const group = expandGroupSelection(document, [hit.id])
      if (event.originalEvent.shiftKey) {
        setSelection(
          selected.includes(hit.id)
            ? selected.filter((id) => !group.includes(id))
            : [...selected, ...group.filter((id) => !selected.includes(id))],
        )
      } else {
        setSelection(group)
      }
      return
    }
    if (tool === 'line') line.onPointerDown(event)
    else if (chainMode) chain.onPointerDown(event)
    else if (drawShape) draw.onPointerDown(event)
    else if (dimensionKind) dimension.onPointerDown(event)
    else modify.onPointerDown(event)
  }

  function pointerMove(event: SvgEditorPointerEvent) {
    // Moved away from where Tab was stepping through the points in reach, the nearest comes first again.
    const last = lastMove.current?.point
    if (last && Math.hypot(event.point.x - last.x, event.point.y - last.y) > 3 / document.camera.zoom) snapping.live.current.skip = 0
    lastMove.current = event
    follow(event)
  }

  function follow(event: SvgEditorPointerEvent) {
    if (grips.onPointerMove(event)) return
    if (marquee) setMarquee({ from: marquee.from, to: event.point })
    else if (tool === 'insert') setInsertAt(snapped(event.point))
    else if (underlayPlacing?.at || (scaling?.from && !scaling.to)) setPointing(snapped(event.point))
    else if (tool === 'hatch-area') return
    else if (pasting) setPasting({ ...pasting, cursor: snapped(event.point) })
    else if (basePick) return
    else if (tool === 'mtext') {
      if (textBox && !textBox.done) setTextBox({ ...textBox, to: snapped(event.point) })
    }
    else if (tool === 'measure') {
      if (measure && !measure.done) setMeasure({ ...measure, to: measured(event.point) })
    } else if (selecting) return
    else if (tool === 'line') line.onPointerMove(event)
    else if (chainMode) chain.onPointerMove(event)
    else if (drawShape) draw.onPointerMove(event)
    else if (dimensionKind) dimension.onPointerMove(event)
    else modify.onPointerMove(event)
  }

  function pointerUp(event: SvgEditorPointerEvent) {
    if (grips.onPointerUp(event)) {
      snapping.done()
      return
    }
    if (!marquee) return
    const box = boxBetween(marquee.from, event.point)
    setMarquee(null)
    if (box.width === 0 && box.height === 0) return
    // Dragged to the right it takes what is wholly inside; to the left, all it crosses.
    const inBox = event.point.x < marquee.from.x ? findElementsInBox : findElementsWithin
    const found = expandGroupSelection(document, inBox(pickable(), box))
    setSelection([...selected, ...found.filter((id) => !selected.includes(id))])
  }

  /**
   * Whether a key typed in the input line is meant for the drawing: the line is empty, so there is no text for it to
   * edit. Backspace counts only if nothing has been typed there since the last Enter, so that rubbing out a word does not
   * go on to erase objects.
   */
  function forDrawing(event: KeyboardEvent): boolean {
    const field = event.target
    // A field that says what the drawing has passes undo and redo on.
    if (field instanceof HTMLInputElement && 'settled' in field.dataset) return (event.ctrlKey || event.metaKey) && !event.altKey && /^[zy]$/i.test(event.key)
    if (!(field instanceof HTMLInputElement) || !field.parentElement?.classList.contains('flowmat-drafting-input') || field.value !== '') {
      return false
    }
    if (event.ctrlKey || event.metaKey) return !event.altKey && (/^[zya]$/i.test(event.key) || (event.shiftKey && /^c$/i.test(event.key)))
    return event.key === 'Delete' || (event.key === 'Backspace' && !event.repeat && !typedSinceEnter.current)
  }

  /** Back to the input line, as after a single line of text: the field focus was in is going. */
  const toInput = () => (root.current?.querySelector<HTMLInputElement>('.flowmat-drafting-input input') ?? root.current)?.focus()

  function selectSimilar() {
    setSelection(findSimilar(pickable(), selected))
  }

  /** A typed spacing that is a length above 0; anything else goes back to what it was. */
  function spaceGrid(input: HTMLInputElement) {
    const spacing = parseLength(input.value, document.units)
    if (spacing !== null && spacing > 0 && spacing !== grid.spacing) changeGrid({ ...grid, spacing })
    else input.value = String(grid.spacing)
  }

  function selectAll() {
    choose('select')
    setSelection(expandGroupSelection(document, pickable().map((element) => element.id)))
  }

  // Gone with an undo, or removed by someone else, a layout gives way to the model.
  const paper = withLayouts ? (document.layouts?.find((layout) => layout.id === sheetId) ?? null) : null

  // A layout taken away, by undo too, takes what had the focus with it: the editor keeps the keyboard, if it had it.
  const shownSheet = useRef<string | null>(null)
  const sheetGone = shownSheet.current !== null && !document.layouts?.some((layout) => layout.id === shownSheet.current)
  // Asked while the layout is still on the screen: once it is gone, what had the focus cannot be told from nothing.
  const heldFocus = sheetGone && Boolean(root.current?.contains(window.document.activeElement))
  useLayoutEffect(() => {
    const active = window.document.activeElement
    // Whatever had it is gone, or is now another control in its place. A field outside the editor keeps it.
    if (heldFocus && (!active || active === window.document.body || root.current?.contains(active))) root.current?.focus()
    shownSheet.current = paper?.id ?? null
  })

  /** The block whose definition is open, as it was when opened. */
  const [blockOpen, setBlockOpen] = useState<BlockDefinition | null>(null)
  /** Whether there is work in the block's editor that the drawing has not got. */
  const [blockUnsaved, setBlockUnsaved] = useState(false)
  // Closed, the keyboard goes back to the drawing once that is shown again.
  const [closedBlock, setClosedBlock] = useState(0)
  useLayoutEffect(() => {
    if (closedBlock > 0) toInput()
  }, [closedBlock])

  /** BEDIT: opens the definition of the one block chosen. */
  function editBlock() {
    if (readOnly || paperSpace) return
    const insert = selected.length === 1 ? document.elements.find((element) => element.id === selected[0]) : undefined
    const block = insert?.type === 'insert' ? getBlockById(document.blocks, insert.blockId) : undefined
    if (!block) {
      setNotice(text['block-edit-choose'])
      return
    }
    // The selection stays, for when the block is closed.
    setNotice(null)
    setBlockOpen(block)
  }

  /** Back to the drawing; with `focus` the keyboard goes with it. */
  function closeBlock(focus = true) {
    setBlockOpen(null)
    setBlockUnsaved(false)
    if (focus) setClosedBlock((count) => count + 1)
  }

  /** To the model or a layout; what was under way on the one does not go on to the other. */
  function showSheet(id: string | null) {
    cancel()
    setSheetId(id)
  }

  function keyDown(event: KeyboardEvent) {
    // The drawing is out of sight while a block is edited: its keys are not for it.
    if (blockOpen) return
    // On a layout the model is out of sight: only undo and redo reach the drawing.
    if (paper) {
      const letter = event.key.toLowerCase()
      // A field still being typed in keeps its own undo; one that says what the drawing has passes it on.
      const field =
        event.target instanceof HTMLInputElement && event.target.type !== 'checkbox' && !('settled' in event.target.dataset)
      if (field || event.defaultPrevented || readOnly || !(event.ctrlKey || event.metaKey) || (letter !== 'z' && letter !== 'y')) return
      event.preventDefault()
      if (letter === 'y' || event.shiftKey) history.redo()
      else history.undo()
      return
    }
    // F3 and F11 turn object snap and tracking on and off, as F9 does grid snap.
    if ((event.key === 'F3' || event.key === 'F11') && !event.defaultPrevented) {
      event.preventDefault()
      if (event.key === 'F3') snapping.setOn(!snapping.on)
      else snapping.setTracking(!snapping.tracking)
      return
    }
    // Where several snap points lie together, Tab takes the next one.
    if (event.key === 'Tab' && !event.shiftKey && snapping.live.current.candidates > 1 && awaitsPoint() && lastMove.current) {
      event.preventDefault()
      snapping.live.current.skip += 1
      follow(lastMove.current)
      return
    }
    // F9 turns grid snap on and off from anywhere in the editor.
    if (event.key === 'F9' && !event.defaultPrevented) {
      event.preventDefault()
      changeGrid({ ...grid, snap: !grid.snap })
      return
    }
    // Fields keep their own keys, and a key the host has taken is the host's.
    const field =
      event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement
    if (event.defaultPrevented || (field && !forDrawing(event))) return
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault()
      grips.cancel()
      if (key === 'y' || event.shiftKey) history.redo()
      else history.undo()
    } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && key === 'c') {
      // Ctrl+C, X and V come as the browser's copy, cut and paste.
      event.preventDefault()
      runCommand('copybase')
    } else if ((event.ctrlKey || event.metaKey) && key === 'a') {
      event.preventDefault()
      selectAll()
    } else if (event.key === 'Escape') cancel()
    else if (event.key === '+' || event.key === '=') view.zoomBy(1.25)
    else if (event.key === '-') view.zoomBy(0.8)
    else if (event.key === 'Home') zoomExtents()
    else if (event.key.startsWith('Arrow')) {
      event.preventDefault()
      view.panBy(
        event.key === 'ArrowLeft' ? 50 : event.key === 'ArrowRight' ? -50 : 0,
        event.key === 'ArrowUp' ? 50 : event.key === 'ArrowDown' ? -50 : 0,
      )
    }
    else if (event.key === 'Delete' || event.key === 'Backspace') {
      // With a point of a shape held, it is the point that goes.
      if (grips.removeVertex) grips.removeVertex()
      else if (!grips.held) erase()
    }
    // A focused button takes Enter and Space for itself.
    else if ((event.key === 'Enter' || (event.key === ' ' && commandLine)) && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault()
      if (commandLine && !readOnly) enter()
      else finish()
    }
    else if (
      (((tool === 'polyline' || tool === 'spline') && draw.state.points.length > 0 && (tool === 'polyline' ? /^[alc]$/ : /^c$/).test(key)) ||
        (tool === 'ellipse' && draw.state.points.length === 0 && /^[ac]$/.test(key)) ||
        (tool === 'wipeout' && (draw.state.points.length === 0 ? key === 'f' && frames.any && Boolean(frames.toggle) : key === 'c')) ||
        (tool === 'dimension-ordinate' && /^[dxy]$/.test(key))) &&
      !event.ctrlKey && !event.metaKey
    ) {
      event.preventDefault()
      if (tool === 'dimension-ordinate') dimension.submit(key)
      else if (tool === 'wipeout' && key === 'f') frames.toggle?.()
      else draw.submit(key)
    } else if (
      commandLine && !readOnly && !event.ctrlKey && !event.metaKey && !event.altKey &&
      // `Process` is what a key is called while an input method has it.
      ((event.key.length === 1 && event.key !== ' ') || event.key === 'Process')
    ) {
      // Not prevented: the character is typed into the line it now has focus on.
      root.current?.querySelector<HTMLInputElement>('.flowmat-drafting-input input')?.focus()
    }
  }

  /** What was measured, or the size of a single selected shape. */
  function readout(): string | null {
    const unit = document.units ? ` ${document.units}` : ''
    const value = (number: number) => formatDimensionValue(number)
    if (tool === 'measure' && measure) {
      const { distance, dx, dy, angle } = measureDistance(measure.from, measure.to)
      return `${value(distance)}${unit}  ·  Δx ${value(dx)}  Δy ${value(-dy)}  ·  ${value(angle)}°`
    }
    if (tool !== 'select' || selected.length !== 1) return null
    const element = document.elements.find((entry) => entry.id === selected[0])
    const size = element && measureElement(element)
    if (!size) return null
    const area = size.area === null ? '' : `  ·  ${text.area} ${value(size.area)}${unit ? `${unit}²` : ''}`
    return `${text.length} ${value(size.length)}${unit}${area}`
  }

  const step: keyof typeof PROMPTS | null = grips.held ? 'grip' : pasting ? 'paste-point' : basePick ? 'copy-base' : defining ? 'attribute-point' : underlayPlacing ? (underlayPlacing.at ? 'underlay-width' : 'underlay-corner') : scaling ? (scaling.to ? 'underlay-distance' : scaling.from ? 'underlay-second' : 'underlay-first') : branchingLeader() ? `leader-${branching!.way}` : leader ? 'leader-words' : tool === 'table' ? 'table-place' : tool === 'mtext' ? (!textBox ? 'text-corner' : textBox.done ? 'text-words' : 'text-across') : tool === 'hatch-area' ? 'pick-inside' : tool === 'insert' ? 'insert-at' : tool === 'measure' ? (measure && !measure.done ? 'second-point' : 'first-point') : selecting
    ? tool === 'select' ? null : 'select'
    : chainMode ? (chain.picking ? 'select-dimension' : 'next-measure') : tool === 'line' ? (line.from ? 'next' : 'start') : (draw.step ?? modify.step ?? dimension.step)
  const preview = leader ?? (chainMode ? chain.previewElement : tool === 'line' ? line.previewElement : drawShape ? draw.previewElement : dimension.previewElement)
  const shown = pasting?.cursor ? pasteClipboard(document, pasting.content, pasting.cursor).document : (modify.previewDocument ?? document)
  // A preview may hold elements the document does not yet; only the selection is carried over.
  const placed = tool === 'insert' && insertAt ? blockToPlace() : undefined
  const ghost = placed ? insertOf(placed, insertAt!, toElementId('insert-preview')) : null
  // The picture as wide as the pointer would make it, or the length being shown.
  const box = underlayPlacing?.at && pointing ? underlayBox(underlayPlacing.at, pointing, underlayPlacing.pixels) : null
  const underlayGhost =
    box && box.width > 0
      ? createImageElement({ id: toElementId('underlay-preview'), source: underlayPlacing!.source, pixels: underlayPlacing!.pixels, x: box.x, y: box.y - (box.width * underlayPlacing!.pixels.height) / underlayPlacing!.pixels.width + 0, width: box.width, opacity: 0.6 })
      : scaling?.from && (scaling.to ?? pointing)
        ? createLineElement({ id: toElementId('underlay-preview'), start: scaling.from, end: (scaling.to ?? pointing)! })
        : null
  const drawn = {
    ...shown,
    selectedIds: selected,
    ...(placed && !getBlockById(shown.blocks, placed.id) ? { blocks: [...(shown.blocks ?? []), placed] } : null),
  }
  const only = selected.length === 1 ? document.elements.find((element) => element.id === selected[0]) : undefined
  const selectedInsert = only?.type === 'insert' ? only : undefined
  // The one table chosen, if it may be written in.
  const editedTable =
    !readOnly && tool === 'select' && only?.type === 'table' && pickable().some((element) => element.id === only.id) ? only : null
  const rangeEnd = (at: CellPlace | null) =>
    reach && editedTable && at && reach.id === editedTable.id && reach.from === `${at.row} ${at.col}` &&
    reach.row < editedTable.rows.length && reach.col < editedTable.columns.length
      ? { row: reach.row, col: reach.col }
      : undefined
  const cellPlace = editedTable && cell?.id === editedTable.id && cell.row < editedTable.rows.length && cell.col < editedTable.columns.length ? cell : null
  const chosenElements = selected.length > 0 ? pickable().filter((element) => selected.includes(element.id)) : []
  const hatchable = chosenElements.filter(canHatch)
  // Decided as something is chosen, not while it is dragged: whether its fields go below, out of its way.
  const [optionsBelow, setOptionsBelow] = useState(false)
  useLayoutEffect(() => {
    const stage = root.current?.querySelector('.flowmat-drafting-stage')
    const row = stage?.querySelector('.flowmat-drafting-options')?.getBoundingClientRect()
    const wanted = new Set<string>(selected)
    const boxes = [...(stage?.querySelectorAll('.flowmat-editor-surface [data-element-id]') ?? [])]
      .filter((drawn) => wanted.has(drawn.getAttribute('data-element-id')!))
      .map((drawn) => drawn.getBoundingClientRect())
    if (!row || boxes.length === 0) return setOptionsBelow(false)
    const frame = stage!.getBoundingClientRect()
    const x = Math.min(...boxes.map((box) => box.left))
    const y = Math.min(...boxes.map((box) => box.top))
    const chosen = {
      x: x - frame.left,
      y: y - frame.top,
      width: Math.max(...boxes.map((box) => box.right)) - x,
      height: Math.max(...boxes.map((box) => box.bottom)) - y,
    }
    setOptionsBelow(optionsPlace(chosen, row, frame) === 'bottom')
  }, [selected.join(' '), tool])
  const sizedDimension =
    chosenElements.find((element) => element.type === 'dimension') ?? chosenElements.find((element) => element.type === 'leader')
  /** Takes the typed lettering height for the chosen dimensions. */
  function sizeText(input: HTMLInputElement) {
    const typed = parseLength(input.value)
    if (typed === null || !sizedDimension || Number(input.defaultValue) === typed) return
    const size = paperFontSize(document, typed) ?? typed
    commit(setDimensionTextSize(history.current.current, chosenElements.map((element) => element.id), size))
  }
  const usesDistance = tool === 'offset' || tool === 'chamfer'
  // Written out where an SVG has to stand on its own: on layouts, and to print or save.
  const underlay = useUnderlayImages(images, underlaySources, Boolean(given.layouts?.length) || sheet !== null)

  return (
    <ImageUrlsContext.Provider value={underlay.shown}>
    <div ref={root} className={`flowmat-drafting${theme ? ` flowmat-drafting--${theme}` : ''}${paper ? ' flowmat-drafting--paper' : ''}${blockOpen ? ' flowmat-drafting--block' : ''}`} tabIndex={0}
      // For the host to ask before it leaves: a block's editor holds work that is not in the document.
      data-unsaved={blockUnsaved || undefined}
      onKeyDown={keyDown}
      onCopy={(event) => copied(event, false)}
      onCut={(event) => copied(event, true)}
      onPaste={pasted}
      onInput={(event) => {
        const typed = event.target
        if (typed instanceof HTMLInputElement && typed.value !== '' && typed.parentElement?.classList.contains('flowmat-drafting-input')) {
          typedSinceEnter.current = true
        }
      }}
    >
      <style>{STYLE}</style>
      <div role="toolbar" aria-label={text.toolbar} {...toolbar}>
        <div role="group" aria-label={text['group-select']} className="flowmat-drafting-group flowmat-drafting-group--select" data-group="common">
          <button type="button" aria-pressed={tool === 'select'} onClick={() => choose('select')}>{text.select}</button>
          {!readOnly && (
            <>
              <button type="button" onClick={history.undo} disabled={!history.canUndo}>{text.undo}</button>
              <button type="button" onClick={history.redo} disabled={!history.canRedo}>{text.redo}</button>
              <button type="button" onClick={erase} disabled={selected.length === 0}>{text.erase}</button>
            </>
          )}
          {children}
        </div>
        <div role="tablist" aria-label={text.tabs} className="flowmat-drafting-tabs">
          {TABS.filter((name) => (!readOnly || name === 'view' || name === 'inspect' || name === 'file') && !(paperSpace && name === 'file')).map((name) => (
            <button key={name} type="button" role="tab" aria-selected={tab === name} aria-controls={`${tabsId}-${name}`} data-group={name} onClick={() => setTab(name)}>
              {text[`group-${name}`]}
            </button>
          ))}
        </div>
        <div className="flowmat-drafting-tabpanels">
          {!readOnly && (
            <div id={`${tabsId}-draw`} role="group" aria-label={text['group-draw']} className="flowmat-drafting-group flowmat-drafting-group--draw" data-group="draw" hidden={tab !== 'draw'}>
              {DRAWING_TOOLS.filter((name) => !ANNOTATION_TOOLS.includes(name) && !BLOCK_TOOLS.includes(name)).map((name) => (
                <button key={name} type="button" aria-pressed={tool === name} onClick={() => choose(name)}>
                  {text[name]}
                </button>
              ))}
            </div>
          )}
          {!readOnly && (
            <div id={`${tabsId}-dimension`} role="group" aria-label={text['group-dimension']} className="flowmat-drafting-group flowmat-drafting-group--dimension" data-group="dimension" hidden={tab !== 'dimension'}>
              {[...ANNOTATION_TOOLS, ...DIMENSIONING_TOOLS].map((name) => (
                <button key={name} type="button" aria-pressed={tool === name} onClick={() => choose(name)}>
                  {text[name]}
                </button>
              ))}
                  <button type="button" aria-pressed={showStyles} onClick={() => setShowStyles(!showStyles)}>{text.dimstyle}</button>
        </div>
          )}
          {!readOnly && (
            <div id={`${tabsId}-modify`} role="group" aria-label={text['group-modify']} className="flowmat-drafting-group flowmat-drafting-group--modify" data-group="modify" hidden={tab !== 'modify'}>
              {MODIFY_TOOLS.map((name) => (
                <button key={name} type="button" aria-pressed={tool === name} onClick={() => choose(name)}>
                  {text[name]}
                </button>
              ))}
              <button type="button" disabled={selected.length < 2} onClick={join}>{text.join}</button>
              <button type="button" disabled={selected.length === 0} onClick={() => commit(bringToFront(history.current.current, selected))}>{text['to-front']}</button>
              <button type="button" disabled={selected.length === 0} onClick={() => commit(sendToBack(history.current.current, selected))}>{text['to-back']}</button>
              <button type="button" aria-pressed={showArray} disabled={selected.length === 0} onClick={() => setShowArray(!showArray)}>{text.array}</button>
            </div>
          )}
          {!readOnly && (
            <div id={`${tabsId}-blocks`} role="group" aria-label={text['group-blocks']} className="flowmat-drafting-group flowmat-drafting-group--blocks" data-group="blocks" hidden={tab !== 'blocks'}>
              {BLOCK_TOOLS.map((name) => (
                <button key={name} type="button" aria-pressed={tool === name} onClick={() => choose(name)}>
                  {text[name]}
                </button>
              ))}
            </div>
          )}
          {!readOnly && (
            <div id={`${tabsId}-clipboard`} role="group" aria-label={text['group-clipboard']} className="flowmat-drafting-group flowmat-drafting-group--clipboard" data-group="clipboard" hidden={tab !== 'clipboard'}>
              <button type="button" disabled={selected.length === 0} onClick={() => runCommand('cutclip')}>{text['clip-cut']}</button>
              <button type="button" disabled={selected.length === 0} onClick={() => runCommand('copyclip')}>{text['clip-copy']}</button>
              <button type="button" disabled={selected.length === 0} onClick={() => runCommand('copybase')}>{text['clip-base']}</button>
              <button type="button" onClick={() => runCommand('pasteclip')}>{text['clip-paste']}</button>
            </div>
          )}
          <div id={`${tabsId}-view`} role="group" aria-label={text['group-view']} className="flowmat-drafting-group flowmat-drafting-group--view" data-group="view" hidden={tab !== 'view'}>
            <button type="button" onClick={() => view.zoomBy(1.25)}>{text['zoom-in']}</button>
            <button type="button" onClick={() => view.zoomBy(0.8)}>{text['zoom-out']}</button>
            <button type="button" onClick={zoomExtents}>{text['zoom-extents']}</button>
            <button type="button" aria-pressed={showLayers} onClick={() => setShowLayers(!showLayers)}>{text.layers}</button>
            <button type="button" aria-pressed={showUnderlays} onClick={() => setShowUnderlays(!showUnderlays)}>{text.underlay}</button>
            <button type="button" aria-pressed={showSnap} onClick={() => setShowSnap(!showSnap)}>{text.osnap}</button>
            <label>
              <input type="checkbox" checked={ortho} onChange={(event) => setOrtho(event.target.checked)} />
              {text.ortho}
            </label>
            <label>
              <input type="checkbox" checked={grid.snap} onChange={(event) => changeGrid({ ...grid, snap: event.target.checked })} />
              {text['grid-snap']}
            </label>
            <label>
              {text['grid-spacing']}{' '}
              <input
                // Made anew when the spacing changes from elsewhere.
                key={grid.spacing}
                size={4}
                defaultValue={grid.spacing}
                onBlur={(event) => spaceGrid(event.currentTarget)}
                onKeyDown={(event) => event.key === 'Enter' && spaceGrid(event.currentTarget)}
              />
            </label>
          </div>
          <div id={`${tabsId}-inspect`} role="group" aria-label={text['group-inspect']} className="flowmat-drafting-group flowmat-drafting-group--inspect" data-group="inspect" hidden={tab !== 'inspect'}>
            <button type="button" aria-pressed={tool === 'measure'} onClick={() => choose('measure')}>{text.measure}</button>
            <button type="button" disabled={selected.length === 0} onClick={() => runCommand('selectsimilar')}>{text['select-similar']}</button>
            <button type="button" aria-pressed={showFind} onClick={() => setShowFind(!showFind)}>{text.find}</button>
            <button type="button" aria-pressed={showQuick} onClick={() => setShowQuick(!showQuick)}>{text.quick}</button>
            <button type="button" aria-pressed={showProperties} onClick={() => setShowProperties(!showProperties)}>{text.properties}</button>
            {!readOnly && (
              <>
                <button type="button" aria-pressed={showOverkill} onClick={() => setShowOverkill(!showOverkill)}>{text.overkill}</button>
                {!paperSpace && <button type="button" aria-pressed={showPurge} onClick={() => setShowPurge(!showPurge)}>{text.purge}</button>}
              </>
            )}
          </div>
          <div id={`${tabsId}-file`} role="group" aria-label={text['group-file']} className="flowmat-drafting-group flowmat-drafting-group--file" data-group="file" hidden={tab !== 'file'}>
            <button
              type="button"
              aria-pressed={sheet !== null}
              onClick={() => setSheet(sheet ? null : { paper: 'A4', landscape: true, scale: '', title: '' })}
            >
              {text.print}
            </button>
            {!readOnly && (
              <label>
                {text['open-dxf']}{' '}
                <input
                  type="file"
                  accept=".dxf"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    // Cleared, so that the same file can be opened again.
                    event.target.value = ''
                    if (file) void openDxf(file)
                  }}
                />
              </label>
            )}
          </div>
        </div>
      </div>
      <div className="flowmat-drafting-stage">
        <div className={`flowmat-drafting-options${optionsBelow ? ' flowmat-drafting-options--below' : ''}`}>
          {!readOnly && tool === 'select' && selected.length > 0 && (
            <>
              <label>
                {text['line-type']}{' '}
                <select
                  value=""
                  onChange={(event) =>
                    commit(setLineStyle(history.current.current, selected, { lineType: event.target.value as StrokeStyle }))
                  }
                >
                  <option value="" disabled />
                  {(['solid', 'dashed', 'dotted', 'dashdot'] as const).map((type) => (
                    <option key={type} value={type}>{text[type]}</option>
                  ))}
                </select>
              </label>
              <label>
                {text['line-width']}{' '}
                <select
                  value=""
                  onChange={(event) =>
                    commit(
                      setLineStyle(history.current.current, selected, {
                        lineWeight: event.target.value === 'default' ? null : Number(event.target.value),
                      }),
                    )
                  }
                >
                  <option value="" disabled />
                  <option value="default">{text['default-width']}</option>
                  {LINE_WEIGHTS.map((weight) => (
                    <option key={weight} value={weight}>{weight}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          {!readOnly && tool === 'select' && selected.length > 0 && showArray && (
            <>
              {(['rows', 'columns', 'row-spacing', 'column-spacing'] as const).map((field) => (
                <label key={field}>
                  {text[field]} <input size={4} value={array[field]} onChange={(event) => setArray({ ...array, [field]: event.target.value })} />
                </label>
              ))}
              <button type="button" onClick={makeArray}>{text['make-array']}</button>
            </>
          )}
          {([
            ['add-vertex', grips.addVertex],
            ['remove-vertex', grips.removeVertex],
            ['to-arc', grips.toArc],
            ['to-straight', grips.toStraight],
          ] as const).map(
            ([name, run]) =>
              run && (
                <button key={name} type="button" onClick={run}>{text[name]}</button>
              ),
          )}
          {!readOnly && tool === 'select' && sizedDimension && (
            <label>
              {paperTextHeight(document, 1) === null
                ? text[`${sizedDimension.type}-text${sizedDimension.type === 'leader' ? '-size' : ''}` as 'dimension-text' | 'leader-text-size']
                : text[`${sizedDimension.type}-paper-text`]}{' '}
              <input
                // Made anew when the size changes from elsewhere.
                key={`${selected.join()} ${sizedDimension.style.fontSize}`}
                size={5}
                defaultValue={Number((paperTextHeight(document, sizedDimension.style.fontSize) ?? sizedDimension.style.fontSize).toFixed(3))}
                onBlur={(event) => sizeText(event.currentTarget)}
                onKeyDown={(event) => event.key === 'Enter' && sizeText(event.currentTarget)}
              />
            </label>
          )}
          {!readOnly && tool === 'select' && hatchable.length > 0 && (
            <HatchFields
              key={selected.join()}
              hatch={hatchable[0].style.hatch}
              // 3 mm apart on paper; without a scale, ten units.
              spacing={fromPaper(document, 3) ?? 10}
              stroke={hatchable[0].style.stroke}
              units={document.units}
              text={text}
              onApply={(hatch) => commit(setHatch(history.current.current, hatchable.map((element) => element.id), hatch))}
            />
          )}
          {!readOnly && tool === 'hatch-area' && (
            <HatchFields
              key="area"
              hatch={areaHatch.current ?? undefined}
              spacing={fromPaper(document, 3) ?? 10}
              stroke="#111827"
              units={document.units}
              text={text}
              onSettings={(hatch) => (areaHatch.current = hatch)}
            />
          )}
          {modify.step === 'align-scale' && (
            <>
              <button type="button" onClick={() => modify.submit('y')}>{text['align-scale-yes']}</button>
              <button type="button" onClick={() => modify.submit('n')}>{text['align-scale-no']}</button>
            </>
          )}
          {!readOnly && tool === 'mtext' && textBox?.done && (
            <TextFields
              value={{ text: '', wrapWidth: Math.abs(textBox.to.x - textBox.from.x) }}
              units={document.units}
              labels={text}
              autoFocus
              onSubmit={(values) => {
                addTextBlock(values)
                toInput()
              }}
              onCancel={() => {
                setTextBox(null)
                toInput()
              }}
            />
          )}
          {tool === 'array-path' && (
            <>
              <label>
                {text['path-method']}{' '}
                <select value={pathArray.by} onChange={(event) => setPathArray({ ...pathArray, by: event.target.value as 'count' | 'distance' })}>
                  <option value="count">{text['path-count']}</option>
                  <option value="distance">{text['path-distance']}</option>
                </select>
              </label>
              <label>
                {text[`path-${pathArray.by}`]}{' '}
                <input size={5} value={pathArray[pathArray.by]} onChange={(event) => setPathArray({ ...pathArray, [pathArray.by]: event.target.value })} />
              </label>
              <label>
                <input type="checkbox" checked={pathArray.align} onChange={(event) => setPathArray({ ...pathArray, align: event.target.checked })} />{' '}
                {text['place-align']}
              </label>
            </>
          )}
          {(tool === 'divide' || tool === 'measure-place') && (
            <>
              <label>
                {text[tool === 'divide' ? 'place-count' : 'place-length']}{' '}
                <input
                  size={5}
                  value={tool === 'divide' ? along.count : along.length}
                  onChange={(event) => setAlong({ ...along, [tool === 'divide' ? 'count' : 'length']: event.target.value })}
                />
              </label>
              <label>
                {text['place-block']}{' '}
                <select value={along.block} onChange={(event) => setAlong({ ...along, block: event.target.value })}>
                  <option value="">{text['place-points']}</option>
                  {document.blocks?.map((block) => (
                    <option key={block.id} value={block.id}>{block.name}</option>
                  ))}
                </select>
              </label>
              {along.block !== '' && (
                <label>
                  <input type="checkbox" checked={along.align} onChange={(event) => setAlong({ ...along, align: event.target.checked })} /> {text['place-align']}
                </label>
              )}
            </>
          )}
          {tool === 'lengthen' && (
            <>
              <label>
                {text['lengthen-by']}{' '}
                <select value={along.by} onChange={(event) => setAlong({ ...along, by: event.target.value as Lengthening['type'] })}>
                  {(['delta', 'percent', 'total'] as const).map((by) => (
                    <option key={by} value={by}>{text[`lengthen-${by}`]}</option>
                  ))}
                </select>
              </label>
              <label>
                {text['lengthen-value']}{' '}
                <input size={6} value={along.value} onChange={(event) => setAlong({ ...along, value: event.target.value })} />
              </label>
            </>
          )}
          {tool === 'table' && (
            <>
              {(['rows', 'columns'] as const).map((field) => (
                <label key={field}>
                  {text[`table-${field}`]}{' '}
                  <input size={3} value={tableSize[field]} onChange={(event) => setTableSize({ ...tableSize, [field]: event.target.value })} />
                </label>
              ))}
            </>
          )}
          {editedTable && (
            <TableFields
              key={editedTable.id}
              element={editedTable}
              place={cellPlace ?? { row: 0, col: 0 }}
              focus={cellPlace?.focus}
              onHistory={(redo) => (redo ? history.redo() : history.undo())}
              labels={text}
              onText={(at, value) => changeTable(editedTable.id, (table) => setCellText(table, at, value), 'table-text-too-long')}
              onPlace={(at) => setCell({ id: editedTable.id, ...at, focus: (focusCount.current += 1) })}
              onPaste={(at, pasted) => changeTable(editedTable.id, (table) => pasteCells(table, at, parseCellText(pasted)))}
              onDone={() => toInput()}
              range={rangeEnd(cellPlace ?? { row: 0, col: 0, id: editedTable.id, focus: 0 })}
              onRange={(end) => {
                const from = cellPlace ?? { row: 0, col: 0 }
                setReach({ id: editedTable.id, from: `${from.row} ${from.col}`, ...end })
              }}
              onAction={(action) => tableAction(editedTable.id, action, cellPlace ?? { row: 0, col: 0 }, rangeEnd(cellPlace ?? { row: 0, col: 0 }))}
            />
          )}
          {!readOnly && leader && (
            <LeaderFields
              value={{ text: '', arrow: true, balloon: false }}
              labels={text}
              autoFocus
              onSubmit={(values) => {
                endLeader(values)
                toInput()
              }}
              onCancel={() => {
                setLeader(null)
                toInput()
              }}
            />
          )}
          {!readOnly && tool === 'select' && chosenElements.length === 1 && chosenElements[0].type === 'leader' && (
            <span className="flowmat-drafting-group">
              {(['add', 'remove'] as const).map((way) => {
                const leader = chosenElements[0] as LeaderElement
                const pressed = branching?.id === leader.id && branching.way === way
                return (
                  <button
                    key={way}
                    type="button"
                    aria-pressed={pressed}
                    disabled={way === 'remove' && !leader.branches?.length}
                    onClick={() => {
                      setBranching(pressed ? null : { id: leader.id, way })
                      toInput()
                    }}
                  >
                    {text[`leader-${way}-line`]}
                  </button>
                )
              })}
            </span>
          )}
          {!readOnly && tool === 'select' && chosenElements.length === 1 && chosenElements[0].type === 'leader' && (
            <LeaderFields
              key={JSON.stringify(chosenElements[0])}
              value={{ text: chosenElements[0].text ?? '', arrow: chosenElements[0].arrow !== 'none', balloon: chosenElements[0].frame === 'circle' }}
              labels={text}
              onSubmit={(values) => {
                changeLeader(chosenElements[0].id, values)
                toInput()
              }}
              onCancel={() => {
                cancel()
                toInput()
              }}
            />
          )}
          {!readOnly && tool === 'select' && chosenElements.length === 1 && chosenElements[0].type === 'text' && (
            <TextFields
              // Made anew when the text changes from elsewhere.
              key={JSON.stringify(chosenElements[0])}
              value={chosenElements[0]}
              units={document.units}
              labels={text}
              onSubmit={(values) => {
                changeText(chosenElements[0].id, values)
                toInput()
              }}
              onCancel={() => {
                cancel()
                toInput()
              }}
            />
          )}
          {tool === 'array-polar' && (
            <label>
              {text.count} <input size={4} value={array.count} onChange={(event) => setArray({ ...array, count: event.target.value })} />
            </label>
          )}
          {usesDistance && (
            <label>
              {text.distance} <input size={6} value={distance} onChange={(event) => setDistance(event.target.value)} />
            </label>
          )}
          {tool === 'polygon' && (
            <label>
              {text.sides} <input size={3} value={sides} onChange={(event) => setSides(event.target.value)} />
            </label>
          )}
          {(tool === 'text' || tool === 'mtext' || (tool === 'leader' && paperFontSize(document) === null)) && (
            <label>
              {text['text-size']} <input size={4} value={textSize} onChange={(event) => setTextSize(event.target.value)} />
            </label>
          )}
          {tool === 'dimension-ordinate' && (
            <>
              <button type="button" aria-pressed={dimension.state.pickingDatum ?? false} onClick={() => dimension.submit('d')}>
                {text['ordinate-datum']}
              </button>
              <button type="button" aria-pressed={dimension.state.axis === 'horizontal'} onClick={() => dimension.submit('x')}>
                {text['ordinate-x']}
              </button>
              <button type="button" aria-pressed={dimension.state.axis === 'vertical'} onClick={() => dimension.submit('y')}>
                {text['ordinate-y']}
              </button>
            </>
          )}
          {tool === 'ellipse' && draw.state.points.length === 0 && (
            <>
              <button type="button" aria-pressed={draw.state.ellipse?.byCenter ?? false} onClick={() => draw.submit('c')}>
                {text['ellipse-by-center']}
              </button>
              <button type="button" aria-pressed={draw.state.ellipse?.arc ?? false} onClick={() => draw.submit('a')}>
                {text['ellipse-arc']}
              </button>
            </>
          )}
          {tool === 'wipeout' && draw.state.points.length === 0 && frames.any && frames.toggle && (
            <button type="button" aria-pressed={frames.framed} onClick={frames.toggle}>{text['wipeout-frames']}</button>
          )}
          {tool === 'wipeout' && draw.state.points.length > 0 && (
            <button type="button" onClick={() => draw.finish(true)}>{text.finish}</button>
          )}
          {tool === 'spline' && draw.state.points.length > 0 && (
            <>
              <button type="button" onClick={() => draw.finish(true)}>{text.close}</button>
              <button type="button" onClick={() => draw.finish()}>{text.finish}</button>
            </>
          )}
          {tool === 'polyline' && draw.state.points.length > 0 && (
            <>
              <button type="button" aria-pressed={draw.state.arcMode} onClick={() => draw.submit(draw.state.arcMode ? 'l' : 'a')}>
                {text['arc-segment']}
              </button>
              <button type="button" onClick={() => draw.finish(true)}>{text.close}</button>
              <button type="button" onClick={() => draw.finish()}>{text.finish}</button>
            </>
          )}
          {tool === 'fillet' && (
            <label>
              {text.radius} <input size={6} value={radius} onChange={(event) => setRadius(event.target.value)} />
            </label>
          )}
        </div>
        <div className="flowmat-drafting-canvas" ref={view.ref} {...view.gestures} onAuxClick={(event) => event.detail === 2 && zoomExtents()}>
          <SvgEditorSurface
            underlay={paperSpace?.underlay}
            document={drawn}
            width={width}
            height={height}
            handles={false}
            cull
            previewElement={grips.preview ?? ghost ?? underlayGhost ?? preview}
            omit={grips.omit}
            gridSpacing={gridSize || undefined}
            marquee={marquee ? boxBetween(marquee.from, marquee.to) : null}
            crossing={marquee !== null && marquee.to.x < marquee.from.x}
            onPointerDown={(event) => view.press(event, pointerDown)}
            onPointerMove={(event) => view.drag(event, pointerDown, pointerMove)}
            onPointerUp={(event) => view.release(event, pointerDown, pointerUp)}
          >
            {boxes.map((box) => (
              <rect
                key={box.id}
                className="flowmat-drafting-reference"
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                transform={box.rotation ? `rotate(${box.rotation} ${box.x + box.width / 2} ${box.y + box.height / 2})` : undefined}
              />
            ))}
            {tool === 'measure' && measure && (
              <line
                x1={measure.from.x}
                y1={measure.from.y}
                x2={measure.to.x}
                y2={measure.to.y}
                stroke="#f59e0b"
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            )}
            {grips.overlay}
            <TrackingGuides snapping={snapping} size={5 / document.camera.zoom} />
            {textBox && !textBox.done && (
              <rect className="flowmat-drafting-reference" {...boxBetween(textBox.from, textBox.to)} />
            )}
            {openEnds.map((end) => (
              <circle
                key={`${end.x} ${end.y}`}
                className="flowmat-drafting-open-end"
                cx={end.x}
                cy={end.y}
                r={7 / document.camera.zoom}
                fill="none"
                stroke="#dc2626"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            ))}
            {editedTable && cellPlace && (
              <g transform={getElementSvgTransform(editedTable)}>
                <rect
                  {...tableCellBox(
                    editedTable,
                    rangeEnd(cellPlace) ? tableRange(editedTable, cellPlace, rangeEnd(cellPlace)!) : (tableCellAt(editedTable, cellPlace) ?? cellPlace),
                  )}
                  className="flowmat-editor-selection"
                />
              </g>
            )}
            {chainMode ? chain.overlay : tool === 'line' ? line.overlay : drawShape ? draw.overlay : dimensionKind ? dimension.overlay : modify.overlay}
          </SvgEditorSurface>
        </div>
        <div className="flowmat-drafting-panels">
          {showProperties && (
            <PropertiesPanel
              document={document}
              selected={selected}
              labels={text}
              readOnly={readOnly}
              autoFocus
              onChange={(next) => commit(next)}
              onClose={() => {
                setShowProperties(false)
                toInput()
              }}
            />
          )}
          {showStyles && (
            <DimensionStylePanel
              document={document}
              current={dimensionStyle}
              onCurrent={setDimensionStyle}
              selected={selected}
              labels={text}
              readOnly={readOnly}
              onChange={(next) => {
                if (!readOnly && next !== document) commit(next)
              }}
              onClose={() => {
                setShowStyles(false)
                toInput()
              }}
            />
          )}
          {showSnap && (
            <SnapPanel
              snapping={snapping}
              labels={text}
              onClose={() => {
                setShowSnap(false)
                toInput()
              }}
            />
          )}
          {showFind && (
            <FindPanel
              autoFocus
              onClose={() => {
                setShowFind(false)
                toInput()
              }}
              onDone={toInput}
              document={document}
              labels={text}
              readOnly={readOnly}
              onSelect={(ids) => {
                choose('select')
                setSelection(expandGroupSelection(document, ids))
              }}
              onReplace={(result) => {
                if (readOnly) return
                // One step to undo; nothing to record where nothing changed.
                if (result.document !== document) commit(result.document)
                const done = text['find-done'].replace('{count}', String(result.replaced))
                setNotice(result.refused > 0 ? `${done}. ${text['find-refused'].replace('{count}', String(result.refused))}` : done)
              }}
            />
          )}
          {showQuick && (
            <QuickSelectPanel
              autoFocus
              onClose={() => {
                setShowQuick(false)
                toInput()
              }}
              document={document}
              labels={text}
              onSelect={(condition, add) => {
                const found = quickSelect(pickable(), condition, document.blocks)
                choose('select')
                setSelection(expandGroupSelection(document, add ? [...selected, ...found.filter((id) => !selected.includes(id))] : found))
                setNotice(text['quick-done'].replace('{count}', String(found.length)))
              }}
            />
          )}
          {!readOnly && showOverkill && (
            <OverkillPanel
              onClose={() => {
                setShowOverkill(false)
                toInput()
              }}
              onDone={toInput}
              document={document}
              selected={selected}
              labels={text}
              onShow={(ids) => {
                choose('select')
                setSelection(ids)
              }}
              onApply={(result) => {
                if (result.document !== document) commit(result.document)
                setSelection([])
              }}
            />
          )}
          {!readOnly && showPurge && (
            <PurgePanel
              onClose={() => {
                setShowPurge(false)
                toInput()
              }}
              onDone={toInput}
              document={document}
              currentLayer={layer}
              currentStyle={dimensionStyle}
              labels={text}
              onApply={(next) => {
                if (next !== document) commit(next)
              }}
            />
          )}
          {showUnderlays && (
            <UnderlayPanel
              underlays={document.elements.filter((element): element is ImageElement => element.type === 'image')}
              labels={text}
              readOnly={readOnly}
              scaling={scaling?.id ?? null}
              layerLocked={(element) => document.layers?.some((entry) => entry.id === element.layerId && entry.locked) ?? false}
              seen={(element) => Boolean(underlay.shown(element.source))}
              onAdd={images?.add ? (file) => void addUnderlay(file) : undefined}
              onReplace={images?.add ? (id, file) => void replaceUnderlay(id, file) : undefined}
              onChange={(id, changes) => changeUnderlay(id, (element) => ({ ...element, ...changes }))}
              onScale={(id) => {
                const was = scaling?.id
                choose('select')
                setSelection([])
                setUnderlayPlacing(null)
                setPointing(null)
                setScaling(was === id ? null : { id })
                toInput()
              }}
              onRemove={(id) => {
                const doc = history.current.current
                setScaling(null)
                commit({ ...doc, elements: doc.elements.filter((element) => element.id !== id) })
              }}
            />
          )}
          {showLayers && (
            <LayerPanel
              document={document}
              onChange={
                readOnly
                  ? (next) => setSeenLayers(Object.fromEntries((next.layers ?? []).map((entry) => [entry.id, entry.visible])))
                  : (next) => (layerRenamed.current = commit(next))
              }
              current={layer}
              onCurrentChange={(id) => setLayer(id === null ? null : layerRenamed.current(id))}
              labels={layerLabels}
              readOnly={readOnly}
            />
          )}
          {!readOnly && (tool === 'insert' || (tool === 'select' && selected.length > 0 && tab === 'blocks')) && (
            <BlockPanel
              choices={choices}
              chosen={chosenBlock ?? ''}
              onChoose={setBlockChoice}
              scale={placing.scale}
              rotation={placing.rotation}
              onScale={(scale) => setPlacing({ ...placing, scale })}
              onRotation={(rotation) => setPlacing({ ...placing, rotation })}
              onMakeBlock={tool === 'select' ? makeSelectionBlock : undefined}
              insert={selectedInsert}
              onEditBlock={paperSpace ? undefined : editBlock}
              onExplode={() => {
                const apart = explodeInsert(history.current.current, selected[0])
                if (!apart) return
                const renamed = commit(apart.document)
                setSelection(apart.ids.map(renamed))
              }}
              onAttributes={(attributes) => commit(setAttributes(history.current.current, selected[0], attributes))}
              labels={blockLabels}
              definitions={selectedInsert ? getBlockById(document.blocks, selectedInsert.blockId)?.attributeDefinitions : undefined}
              onDefine={selectedInsert ? (definition) => setDefining({ insertId: selectedInsert.id, definition }) : undefined}
              onRemoveDefinition={(tag) => {
                const doc = history.current.current
                const block = selectedInsert && getBlockById(doc.blocks, selectedInsert.blockId)
                if (block) {
                  commit(setAttributeDefinitions(doc, block.id, (block.attributeDefinitions ?? []).filter((each) => each.tag !== tag)))
                }
              }}
            />
          )}
          {sheet && (
            <fieldset className="flowmat-drafting-sheet">
              <legend>{text.print}</legend>
              <label>
                {text.paper}{' '}
                <select value={sheet.paper} onChange={(event) => setSheet({ ...sheet, paper: event.target.value as PaperSize })}>
                  {Object.keys(PAPER_SIZES).map((paper) => (
                    <option key={paper} value={paper}>{paper}</option>
                  ))}
                </select>
              </label>
              <label>
                <input type="checkbox" checked={sheet.landscape} onChange={(event) => setSheet({ ...sheet, landscape: event.target.checked })} />
                {text.landscape}
              </label>
              <label>
                {text['paper-scale']} <input size={6} value={sheet.scale} onChange={(event) => setSheet({ ...sheet, scale: event.target.value })} />
              </label>
              <label>
                {text['sheet-title']} <input size={16} value={sheet.title} onChange={(event) => setSheet({ ...sheet, title: event.target.value })} />
              </label>
              <button type="button" onClick={() => printSheet(sheet)}>{text['print-now']}</button>
              <button type="button" onClick={() => saveSheet(sheet)}>{text['save-svg']}</button>
              {!layOut(sheet).fits && <span role="alert">{text['cut-off']}</span>}
            </fieldset>
          )}
        </div>
      </div>
      <output aria-live="polite">{notice ?? (grips.crowded ? text['too-many-grips'] : null) ?? (grips.held || basePick || defining ? null : readout()) ?? (step ? `${commandLine && tool !== 'select' ? `${text[tool]}: ` : ''}${prompt?.(step) ?? PROMPTS[step]}` : '')}</output>
      {!readOnly && (
        <PointInputField
          label={text.input}
          placeholder={text['input-placeholder']}
          className="flowmat-drafting-input"
          onSubmit={take}
          spaceSubmits={commandLine && draw.step !== 'text'}
          onCancel={() => {
            typedSinceEnter.current = false
            cancel()
          }}
        />
      )}
      {paper && (
        <LayoutPaper
          document={document}
          layout={paper}
          labels={text}
          readOnly={readOnly}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          onUndo={history.undo}
          onRedo={history.redo}
          onChange={(next) => {
            if (!readOnly && next !== document) commit(next)
          }}
          images={underlay.whole}
          onPrint={() => {
            const made = toSvgLayout(document, paper.id, { images: underlay.whole })
            if (made) printPage({ ...made, scale: 1, fits: true }, paper.name)
          }}
          onSave={() => {
            const made = toSvgLayout(document, paper.id, { images: underlay.whole })
            if (made) saveSvg(made.svg, paper.name)
          }}
          drawing={() => {
            const view = paperView(paper)
            const size = paperSizeOf(paper)
            // What the windows show, without what is on the paper itself: that is drawn by the editor.
            const under = toSvgLayout({ ...document, layouts: [{ ...paper, elements: [] }] }, paper.id, { images: underlay.whole })!
            return (
              <DraftingEditor
                key={paper.id}
                document={paperDocument(document, paper.id)}
                images={images}
                onChange={() => {}}
                paperSpace={{
                  history: paperHistory(history, paper.id),
                  frames,
                  textSize: '3.5',
                  width: view.width,
                  height: view.height,
                  underlay: (
                    // The paper stands on (0, 0), its lower left corner there.
                    <g className="flowmat-drafting-underlay" pointerEvents="none" transform={`translate(0 ${-size.height})`}>
                      <rect width={size.width} height={size.height} fill="#ffffff" stroke="#64748b" vectorEffect="non-scaling-stroke" />
                      <image href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(under.svg)}`} width={size.width} height={size.height} />
                      {/* The windows' edges, to draw by; they are not printed. */}
                      {paper.viewports.map((viewport) => (
                        <rect
                          key={viewport.id}
                          className="flowmat-drafting-underlay-window"
                          x={viewport.x}
                          y={viewport.y}
                          width={viewport.width}
                          height={viewport.height}
                          fill="none"
                          stroke="#94a3b8"
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </g>
                  ),
                }}
                labels={labels}
                prompt={prompt}
                layerLabels={layerLabels}
                blockLabels={blockLabels}
                symbolNames={symbolNames}
                theme={theme}
                commandLine={commandLine}
                grid={givenGrid}
                onGridChange={onGridChange}
                nextId={hostId}
              />
            )
          }}
        />
      )}
      {blockOpen && (
        <BlockEditor
          key={blockOpen.id}
          document={document}
          opened={blockOpen}
          current={document.blocks?.find((entry) => entry.id === blockOpen.id)}
          onUnsaved={setBlockUnsaved}
          onGone={(held) => {
            closeBlock(held)
            setNotice(text['block-edit-removed'])
          }}
          labels={text}
          onClose={closeBlock}
          onSave={(opened, edited) => {
            const saved = saveBlock(history.current.current, blockOpen, opened, edited)
            if (typeof saved === 'string') return saved
            commit(saved)
            closeBlock()
            return null
          }}
          editor={(space) => (
            <DraftingEditor
              {...space}
              images={images}
              paperSpace={{ ...space.paperSpace, frames: { any: frames.any, framed: frames.framed } }}
              labels={labels}
              prompt={prompt}
              layerLabels={layerLabels}
              blockLabels={blockLabels}
              symbolNames={symbolNames}
              theme={theme}
              commandLine={commandLine}
              grid={givenGrid}
              onGridChange={onGridChange}
              nextId={hostId}
            />
          )}
          width={width}
          height={height}
        />
      )}
      {withLayouts && (
        <LayoutTabs
          document={document}
          current={paper?.id ?? null}
          onCurrent={showSheet}
          labels={text}
          readOnly={readOnly}
          onChange={(next) => {
            if (!readOnly) commit(next)
          }}
        />
      )}
    </div>
    </ImageUrlsContext.Provider>
  )
}

/** What of a block's editor the drawing would get on saving. */
const worked = (document: EditorDocument) => JSON.stringify([document.elements, document.blocks, document.layers, document.dimensionStyles])

/**
 * A block's definition open in an editor of its own, with its own undo, until it is saved to the drawing or left.
 */
function BlockEditor({ document, opened, current, labels, width, height, onSave, onClose, onGone, onUnsaved, editor }: {
  document: EditorDocument
  opened: BlockDefinition
  /** The block as the drawing has it now; undefined when another has taken it out. */
  current: BlockDefinition | undefined
  labels: Record<`block-edit-${'title' | 'save' | 'cancel' | 'changed' | 'empty' | 'cycle' | 'removed-open' | 'unsaved' | 'discard' | 'keep'}`, string>
  width: number
  height: number
  /** Null when saved; else why what was drawn cannot be the block's definition. */
  onSave: (opened: EditorDocument, edited: EditorDocument) => 'empty' | 'cycle' | null
  onClose: () => void
  /** The block is gone and there is nothing to lose; `held` where the keyboard was in here. */
  onGone: (held: boolean) => void
  onUnsaved: (unsaved: boolean) => void
  editor: (space: Pick<DraftingEditorProps, 'document' | 'onChange'> & { paperSpace: Omit<PaperSpace, 'frames'> }) => ReactNode
}) {
  const [first] = useState(() => {
    const open = openBlock(document, opened.id)!
    const { bounds } = toSvgFragment(open.elements, { blocks: open.blocks })
    // The base point stays in sight with what is drawn.
    const all = unionBoxes([bounds ?? { x: -100, y: -60, width: 200, height: 120 }, { x: 0, y: 0, width: 0, height: 0 }])
    return { ...open, camera: fitCamera(all, width, height) }
  })
  const [drawn, setDrawn] = useState(first)
  const history = useDocumentHistory(drawn, setDrawn)
  const unsaved = useMemo(() => worked(drawn) !== worked(first), [drawn, first])
  useEffect(() => onUnsaved(unsaved), [unsaved])
  const [refused, setRefused] = useState<'empty' | 'cycle' | null>(null)
  /** Cancel was pressed with work to lose. */
  const [asking, setAsking] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const focusDrawing = () => root.current?.querySelector<HTMLElement>('.flowmat-drafting')?.focus()
  useEffect(focusDrawing, [])
  useLayoutEffect(() => {
    if (!current && !unsaved) onGone(Boolean(root.current?.contains(window.document.activeElement)))
  })
  // A cross at the base point, a fixed size on the screen as first shown.
  const arm = 12 / first.camera.zoom
  return (
    <div ref={root} className="flowmat-drafting-block-editor">
      <div className="flowmat-drafting-paper-fields">
        <strong>{labels['block-edit-title'].replace('{name}', (current ?? opened).name)}</strong>
        <button
          type="button"
          onClick={() => {
            if (unsaved) setRefused(onSave(first, history.current.current))
            else onClose()
          }}
        >
          {labels['block-edit-save']}
        </button>
        <button type="button" onClick={() => (unsaved ? setAsking(true) : onClose())}>{labels['block-edit-cancel']}</button>
        {asking && (
          <span role="alert" className="flowmat-drafting-paper-fields">
            {labels['block-edit-unsaved']}
            <button type="button" onClick={onClose}>{labels['block-edit-discard']}</button>
            <button
              type="button"
              autoFocus
              onClick={() => {
                setAsking(false)
                focusDrawing()
              }}
            >
              {labels['block-edit-keep']}
            </button>
          </span>
        )}
        {current && JSON.stringify(current) !== JSON.stringify(opened) && <span role="note">{labels['block-edit-changed']}</span>}
        {!current && <span role="alert">{labels['block-edit-removed-open']}</span>}
        {refused && <span role="alert">{labels[`block-edit-${refused}`]}</span>}
      </div>
      {editor({
        document: drawn,
        onChange: () => {},
        paperSpace: {
          history,
          width,
          height,
          underlay: (
            <path className="flowmat-drafting-base-point" d={`M${-arm} 0H${arm}M0 ${-arm}V${arm}`} stroke="#0f766e" fill="none" vectorEffect="non-scaling-stroke" pointerEvents="none" />
          ),
        },
      })}
    </div>
  )
}

/** The leader with these words and arrowhead; what is as usual is left out. */
function withNote(element: LeaderElement, { text, arrow, balloon }: LeaderValues): LeaderElement {
  const { text: _, arrow: __, frame: ___, ...rest } = element
  return { ...rest, ...(text.trim() === '' ? null : { text }), ...(arrow ? null : { arrow: 'none' as const }), ...(balloon ? { frame: 'circle' as const } : null) }
}

function boxBetween(from: Vec2, to: Vec2): Box2 {
  return normalizeBox({ x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y })
}

/** The edit command a tool runs, or null for other tools and while its value is not a usable number. */
function modifyCommand(tool: DraftingTool, distance: number | null, radius: number | null, count: number): ModifyCommand | null {
  switch (tool) {
    case 'array-polar':
      return Number.isInteger(count) && count >= 2 && count <= 1000 ? { type: 'array-polar', count } : null
    case 'move':
    case 'copy':
    case 'rotate':
    case 'scale':
    case 'mirror':
    case 'trim':
    case 'extend':
    case 'break':
    case 'stretch':
    case 'matchprop':
    case 'align':
      return { type: tool }
    case 'offset':
      return distance !== null && distance > 0 ? { type: 'offset', distance } : null
    case 'chamfer':
      return distance !== null && distance >= 0 ? { type: 'chamfer', firstDistance: distance, secondDistance: distance } : null
    case 'fillet':
      return radius !== null && radius >= 0 ? { type: 'fillet', radius } : null
    default:
      return null
  }
}
