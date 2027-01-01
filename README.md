# flowmat-editor

FlowMat's vector editor core as a standalone TypeScript package: the element model, geometry, selection, snapping,
tools, undo history, an SVG renderer and SVG export, with a React binding. It was split out of
[FlowMat](https://github.com/Dev-Forge-Regime/FlowMat) (`flowmat_frontend/src/lib/flowmat-editor/`) with its history.

The core does not depend on React Flow, any product API or any state library (`src/core/importBoundary.test.ts` checks
this). Product code, such as FlowMat's backend document format and its canvas annotation adapter, stays in the product
and imports this package.

## Entries

| Import | What it holds |
|---|---|
| `@dev-forge-regime/flowmat-editor` | The core: `Editor`, the document model and elements, geometry, selection, snapping, tools, history, the SVG renderer and SVG export |
| `@dev-forge-regime/flowmat-editor/locales/ko` | Korean texts for `DraftingEditor` |
| `@dev-forge-regime/flowmat-editor/dxf` | DXF export and import |
| `@dev-forge-regime/flowmat-editor/react` | The React binding: `SvgEditorSurface`, `SvgEditorReadOnlyLayer` and their overlays (`react` is a peer dependency) |

## Install

The package is public on npm (from 0.1.1). No token or `.npmrc` entry is needed:

```bash
npm install @dev-forge-regime/flowmat-editor
```

Versions up to 0.1.0 were published to GitHub Packages as `@dev-forge-group/flowmat-editor`, under the
organization's former name. They stay there for old builds; new versions go only to npm.

## Units and layers

A document may carry `units` (`mm`, `cm`, `m`, `in`, `ft`), a `drawingScale` (the n of 1:n) and `layers`; elements may
carry `layerId` and `byLayer`. All are optional. A document that uses any of them, or a dimension, is written with `schemaVersion` 2
(`requiredSchemaVersion`); versions up to 0.2.0 refuse it rather than save over it without that content. Other documents
stay at 1. A document with a `leader`, in the drawing or in a block, is written with `schemaVersion` 3. A newer version
than this one knows is refused. Reading a document keeps the fields this
version does not know, and writing puts them back. The renderers and the SVG export follow layers: a hidden layer is not
drawn, and `byLayer` takes the colour, line type or line width (mm) from the layer. For hit testing, box selection and
connection points, pass them `applyLayers(document.elements, document.layers)`; `locked` in that list includes the
layer's lock. The plan is in [docs/cad-roadmap.md](docs/cad-roadmap.md) (Korean).

## Object snap

`findObjectSnap(elements, cursor, { radius, kinds, from, excludeIds })` returns the endpoint, intersection, midpoint,
centre, ellipse quadrant or perpendicular foot nearest the cursor, or null. `radius` is in canvas units (divide screen
pixels by the zoom), and `from` is the point a perpendicular is dropped from. Pass `applyLayers(...)` as the elements to
leave out hidden layers. A rounded rectangle snaps as a sharp one, and two ellipses give no intersection.

## Typed points and tracking

`parsePointInput(text, { from, cursor, units, yAxis })` reads `x,y`, `@dx,dy`, `length<angle`, `@length<angle` or a
distance alone, and returns canvas coordinates or null. Typed y grows upwards by default, as in drafting programs; the
canvas grows downwards. `applyOrtho(from, point)` and `findPolarTracking(from, point, { increment, tolerance })`
constrain the pointer.

## Dimensions

`createDimensionElement({ id, from, to, offset, kind, axis })` makes an `aligned` or `linear` dimension; `kind: 'radius'` (centre to
circle) and `kind: 'angular'` (with `vertex`; `offset` is the arc's radius) measure a radius and an angle. It shows the
measured length in drawing units (or `text`), and its `fontSize` is in drawing units too, so in a drawing in millimetres
printed at 1:100 a 2.5 mm text is 250. It does not follow the shapes it measures.

## Line tool

```tsx
const tool = useLineTool({ document, ortho, onSegment: ({ start, end }) => addLine(start, end) })

<SvgEditorSurface document={document} previewElement={tool.previewElement}
  onPointerDown={tool.onPointerDown} onPointerMove={tool.onPointerMove}>
  {tool.overlay}
</SvgEditorSurface>
<PointInputField onSubmit={tool.submit} onCancel={tool.cancel} />
```

Each click or typed point ends a segment and starts the next, until Escape in the field (`cancel`). The pointer snaps to
objects first, then follows ortho or polar tracking, then the grid; `resolveDrawingPoint` does the same without React.

## Polylines and arcs

`createPolylineElement({ id, points, closed })` draws straight and arc segments: a vertex's `bulge` (as in DXF: the
tangent of a quarter of the arc's angle, positive counterclockwise on screen) curves the segment after it.
`createArcElement({ id, start, through, end })` makes a single arc. Uneven resizing keeps arcs circular.

`ELLIPSE` (`el`) takes the two ends of an axis, or after `c` the centre and one end, and then how far the other axis
reaches: a point, or its half length typed. After `a` two more, points or degrees, say where an arc of it starts and
ends, counterclockwise from the first end given. An elliptical arc is kept as a polyline of circular arcs that follow on from
one another without a kink, within 0.1% of the longer half-axis, so it is written to DXF as `LWPOLYLINE`; a whole ellipse is written as `ELLIPSE`.

`PROPERTIES` (`pr`) opens a window on what is chosen: layer, colour, and by kind the place, length, radius, angle,
size, turn, scale and text height, with y going up and angles counterclockwise as they are typed. With several chosen it
shows what all have, and "Several values" where they differ; a value typed goes to all of them as one step. It is taken on Enter or on leaving the field, a press on the drawing included;
a length may have commas between thousands or a unit, and a value that cannot be taken stays in the field with the reason
beside it. What is on a
locked layer is only read. A dimension's and a leader's points are moved on the drawing, not here.

`BEDIT` (`be`), or "Edit block" with one insert chosen, opens the block's definition in the editor with its base point
at (0, 0), with its own undo. "Save and close" puts it in place as one step of the drawing's undo: every insert of it,
on the layouts too and inside other blocks, keeps its base point where it was. "Cancel" leaves the drawing as it was, and
asks first where there is work to lose. A block cannot be placed inside itself, directly or through others. Saving takes
to the drawing only what was added, changed or taken out in the block's editor, so that what others did meanwhile stays;
a block another removed is made again. While there is unsaved work the editor's element has `data-unsaved`, for a host
to ask before it leaves.

## Editing

`rotateElementsAbout`, `scaleElementsAbout` and `mirrorElements` return moved copies of the elements given;
`arrayRectangular` and `arrayPolar` return the new elements of an array, with ids from your function.
`offsetElement(element, distance, side, id)` makes a parallel copy of a line, polyline, polygon, rectangle or circle on the
side of the point `side`.
`trimElement(target, cutters, pick, nextId)` cuts away the part under `pick` up to the crossings, and
`extendElement(target, boundaries, pick)` lengthens a line or open polyline to the first boundary. Uneven ellipses take no
part in either.
`filletLines`, `chamferLines` and `filletCorners` round or cut corners.

`useModifyTool({ document, command, selection, onChange })` runs move, copy, rotate, scale, mirror, offset, trim, extend,
fillet and chamfer on the surface, by clicks and typed input; `step` says what it waits for. The same commands without
React: `startModify`, `modifyAt`, `modifyTyped`.

`useDimensionTool({ document, kind, onDimension, nextId })` places them on the surface.

A closed shape's `style.hatch` (`{ pattern: 'lines' | 'cross', angle, spacing, color }`) hatches it.

## Export to DXF

```ts
import { toDxf } from '@dev-forge-regime/flowmat-editor/dxf'

const { dxf, skipped, notes } = toDxf(document) // AutoCAD 2007 (AC1021), in the document's units; save as UTF-8
const old = toDxf(document, { version: 'R12' }) // ASCII, for a program that reads nothing newer
```

The drawing keeps layers (names, colours, line types and widths, off and locked), blocks with their inserts and
attributes, hatching and fills, line widths, true colours and dimensions. Black and the default near-black are written as
colour 7. A drawing with Korean in it asks for the Malgun Gothic font. `skipped` counts what is not there as it was (hidden elements, groups, arrowheads on lines, opacity, the
drawing scale) and `notes` says which elements. `fromDxf` reads the file back with the same elements, places, layers and
attributes; rectangles and polygons come back as polylines, and dimensions and text take their size from the file.

A line width is written from `lineWeight` (millimetres) or, without one, from `strokeWidth` (CSS pixels, which is also
what prints), as the nearest width DXF has; a `strokeWidth` of 1 stays the default. Read back, it is a `lineWeight`.

R12 has the nine standard colours, no hatching or line widths, and draws blocks and dimensions as lines and text. Its
layer names are Latin capitals: a Korean name becomes `LAYER1` and so on by its place, counted in `skipped` as
`layer-renamed` with the layer's id in `notes`.

## The editor in one component

```tsx
import { DraftingEditor } from '@dev-forge-regime/flowmat-editor/react'

const [document, setDocument] = useState(createEmptyEditorDocument)
<DraftingEditor document={document} onChange={setDocument} />
```

Drawing (line, polyline with arcs, arc, circle, ellipse, polygon, rectangle, text), edit commands, dimensions, selection (click, Shift-click, box), previews, typed input, dimensions, erase and undo/redo (Ctrl+Z,
Ctrl+Y). Zoom with the wheel or two fingers, pan by dragging with the middle button, and double
middle-click or Home for zoom extents; the view is the editor's own and does not change the document. Layers opens `LayerPanel`; new elements go on the current layer and take its colour, line type and
width. `labels` and `prompt` replace the English texts. A document that arrives from elsewhere empties the undo history.

A host can show boxes of its own to draw against, such as the processes of a flow:

```tsx
<DraftingEditor document={document} onChange={setDocument} references={[{ id: 'mixer', x: 0, y: 0, width: 160, height: 80 }]} />
```

They are outlined, snapped to and dimensioned like rectangles, and are not part of the document: never saved, selected,
edited or exported. A dimension keeps the points it was given and does not follow a box that moves later. The tool hooks
(`useLineTool`, `useDrawTool`, `useModifyTool`, `useDimensionTool`) take the same `references`.

`readOnly` leaves looking: pan, zoom, select, measure, show and hide layers (for this view only), Print and Save SVG.
The drawing, edit, undo and Open DXF controls and the input line are gone, the keyboard cannot change anything, and
`onChange` is never called. Moving the view never calls `onChange`, read-only or not. The editor has no DXF save button;
use `toDxf` from `./dxf` on the host's side.

`onImport` is asked before an opened DXF file replaces the drawing. It gets what `fromDxf` returned (`document`,
`skipped`, `approximated`, `blockBytes`); false, or a promise of false, keeps the drawing.

```tsx
<DraftingEditor document={document} onChange={setDocument}
  onImport={({ blockBytes }) => blockBytes <= 2 * 1024 * 1024 && window.confirm('Replace this drawing?')} />
```

`fromDxf` throws a `DxfError` with a `code` and `params`; the editor shows the label `dxf-<code>` (`DXF_ERRORS` holds the
English), filling `{name}` from `params`.

## Grips

With elements selected, `DraftingEditor` shows their grips: the ends and middle of a line, the vertices and sides of a
polyline or polygon, the corners, sides and centre of a rectangle, the centre and quadrants of a circle or ellipse, the
base point of a block, where a text starts, and a dimension's measured points and line. Drag a grip, or click it (Tab to
it and press Enter) and then click or type where it goes; object snap, ortho and typed points work as when drawing, and
Escape leaves the element as it was. A held vertex can be removed (Delete) and a held side can get a new point, be bent
into an arc or straightened. Locked layers and `readOnly` show none, and with more than 500 in view none show until you
zoom in or select less. `getGrips`, `dragGrip`, `addVertex`, `removeVertex` and `setSegmentBulge` are the same without
React, and `useGripEdit` puts them on an `SvgEditorSurface`.

## Dividing, measuring and lengthening

`DIV` cuts a line, arc, circle, polyline or spline into equal parts and `ME` steps along it by a length, from the end
nearer the click; each puts points, or a block that can be turned with the path. `LEN` makes a line, arc or open
polyline longer or shorter at the clicked end, by an added length, a percentage or a total. A spline can only be made
shorter, and becomes a polyline. `measuredPath`, `dividePlaces`, `measurePlaces`, `placeAlong` and `lengthenElement` are
the same parts. `measure` now names MEASURE, as in AutoCAD; the distance between two points stays `dist` or `di`.

## Arraying along a path

`ARRAYPATH` (`ARP`) takes what is selected and a click on a line, arc, circle, polyline or spline: copies go along it by
a count over the whole path, or a distance apart, from the end nearer the click, turned with the path or not. The
originals stay as the first item and stand for the path's start; an item that lands on a corner is turned the way the path
came into it. The copies are ordinary elements, not tied to the path.
`arrayPath` is the same part.

## Find and replace, quick select

`FIND` (or the Find and replace button) looks in texts, dimension texts, leader notes, table cells and attribute values,
and says how many places hold the words before Replace all changes them as one step to undo. Locked elements and layers
are counted and left; hidden ones are passed over; text inside block definitions is not reached. `QSELECT` chooses by
type, layer and one property (colour, text, block name, length or area). `findText`, `replaceText` and `quickSelect` are
the same parts.

## Cleaning up

`OVERKILL` drops exact copies and lines of no length and makes one of lines that overlap along the same line (and, if
asked, that touch end to end), for lines of the same look, layer and group. Connectors and lines with arrowheads are only
dropped as exact copies. The tolerance is for places and lengths; line width, opacity, turn and the like have to be the
same. A dimension lets go of a line that is joined into a longer one unless the point it measures is still an end of
it, so its value does not change. `PURGE` takes out layers and blocks the drawing does not use; a locked layer and the current one
stay. Both say what would go before doing it, leave locked and hidden elements alone, and undo in one step.
`findOverkill`, `findUnused` and `purge` are the same parts.

`OVERKILL` compares lines that are near one another, so crowded drawings take longer: about 1.4 s for 6,000 closely
spaced parallel lines (an exploded hatch) and over a minute for 20,000 lines fanning out from one point.

## Dimension styles

`DIMSTYLE` (`D`) makes named styles: text height, arrow size and kind (arrow, tick, dot, none), extension line gap and
overrun, text gap, baseline spacing, decimals and colours, lengths in millimetres on paper. New dimensions and leaders
are drawn in the chosen style, and it can be applied to the selection. What a style says is written on each element, so
the drawing looks the same to readers that know nothing of styles. Changing a style says first how many elements it
will change: those still having the old value; one set by hand to the same value cannot be told apart. Copy and paste
brings the styles along (under a new name where the drawing has another by that name), keeping lettering and arrowheads
as large on paper; MATCHPROP carries a dimension's style and what it wrote to another dimension or leader. A drawing without a scale takes a style's paper millimetres at 1:1, so a dimension pasted from a 1:100 drawing into
one without a scale comes out a hundredth of the size in drawing units.

A style may also multiply the measured length (`DIMLFAC`) and put a prefix and a suffix round it (`DIMPOST`): 100 drawn
reads `L=1000 mm` with a factor of 10, `L=` and ` mm`. Linear, aligned and radius dimensions take them, a prefix standing
in place of a radius's `R`; angles and leaders' notes are left as they are. Words typed for a dimension's text are written
exactly as typed: neither the factor nor the prefix or suffix is added to them. Like the other values these are written
on each dimension (80 characters of prefix and suffix together; DXF reads `%%c`, `%%d` and `%%p` in them as `⌀`, `°`
and `±`), and a dimension keeps them when its style is removed. A drawing where a dimension has them, or names a
style that does, is written with `schemaVersion` 6, so that a reader that would show the plain number refuses it; other
styles do not raise the version.

In DXF (not R12) each style is a `DIMSTYLE` that dimensions and leaders name, and is read back; a file's own named styles
become styles of the drawing, and where they agree on a `DIMSCALE` it becomes the drawing scale (a drawing without a
scale is written with `DIMSCALE` 1). A dot and no arrowhead are the `_DOT` and `_NONE` blocks. What is read from a
`DIMSTYLE`, and from what a dimension or leader sets over it (`DSTYLE`):

- kept: `DIMTXT`, `DIMSCALE`, `DIMASZ`, `DIMEXO`, `DIMEXE`, `DIMGAP`, `DIMDLI`, `DIMTSZ`, `DIMDEC`, `DIMCLRD`,
  `DIMCLRT`, `DIMLFAC` (above 0; a negative one, which AutoCAD keeps for dimensions on paper space, counts as 1),
  `DIMPOST` (without its `<>` mark it is a suffix; `\X`, the line under the dimension line, goes on the same line),
  and `DIMBLK`, `DIMBLK1`, `DIMBLK2`, `DIMLDRBLK`, `DIMSAH` as far as they name `_ARCHTICK` or `_OBLIQUE`
  (tick), `_DOT`, `_DOTSMALL` or `_DOTBLANK` (dot) or `_NONE`. Another block, or two different ends, is drawn as a usual
  arrow and reported;
- dropped: everything else, among it `DIMTAD`, `DIMTIH`/`DIMTOH`, `DIMTXSTY`, `DIMZIN`, `DIMLUNIT`,
  `DIMADEC`, `DIMCLRE`, line weights and tolerances. Writing the drawing again does not bring them back.

## Layouts

The document model holds layouts (paper space) in `layouts`: a paper size, viewports that each show the model round a
point at a scale with layers of their own hidden, and elements placed in paper millimetres. `addLayout`,
`removeLayout`, `paperSizeOf` and `toSvgLayout` are the parts; `<DraftingEditor layouts>`
shows tabs under the drawing for the model and each layout: a new layout is an A3 sheet with one viewport on the whole
model, and can be renamed, given another paper or removed. Viewports can be added, moved (by dragging or the arrow keys),
sized by their corner or by typing, given a scale and layers of their own to hide, and deleted. Locking a viewport
holds its scale and what it shows; it can still be moved and sized. With "Move the view" on, dragging in the chosen viewport or pressing
the arrow keys moves what it shows; the viewport stays.

"Draw on the paper" opens the editor on the layout's own elements, in paper millimetres counted from the sheet's lower
left corner with y upwards (as in DXF), over the sheet and its windows. Points cannot be snapped to what a window shows.
There the tools, snapping, dimensions, blocks and layers work as on the model, and undo is the drawing's one history. Opening a
file, printing and PURGE are not offered there, and a layer, block or style the model uses cannot be taken from it.

A frame and title block can be put on the paper and its words changed; its scale
follows the viewports unless other words were typed there. Other texts on the paper are changed by drawing on it. A
title block is known by its elements' ids, which DXF does not keep: after a sheet has been through DXF, "Add title
block" puts a second one over it, so clear the paper first. A sheet can be printed (and saved as PDF from
the print dialog) or saved as SVG; and a DXF file opened in the editor brings its layouts. Without the prop the
editor is as before, and layouts in a document are kept. DXF (not R12) writes
each layout as a paper space with its viewports on an unprinted `VIEWPORTS` layer; and `fromDxf(file, { layouts: true })`
reads them back, a viewport's scale being what it shows against its height on paper. Turned, clipped, 3D and switched-off
viewports are left out and named in `skipped`; a sheet with nothing on it is no layout. The paper space is stood inside
the layout's limits, or without them the margins of the page setup turned with the paper and moved by its plot origin,
and sized by the plot scale. `toSvgLayout` starts its ids with
the layout's id, or `idPrefix`, so that sheets can share a page. Without `layouts`, which the editor passes only with its own `layouts` prop, what a file has on
paper space is left out, and reported, where the file has a model. PURGE and removing a layer count what layouts use. A drawing with a layout is written with `schemaVersion` 6,
which older versions refuse; an empty list is kept as such and needs no newer version.

## Object snap and tracking

`F3` turns object snap on and off, and `osnap` (`os`) chooses the kinds. Typing `end`, `int`, `mid`, `cen`, `qua`,
`per` or `non` while a point is awaited sets what the next point alone snaps to; a click with none of that kind in reach
places nothing. Where several points lie together, `Tab` takes the next. With tracking on (`F11`), resting on a snap
point acquires it (up to seven; resting again lets it go): the cursor then holds level or upright with it, or at another
angle step, and at the crossing of two such lines. Acquired points go when a point is placed. None of this is saved in
the document.

## The toolbar

Select, undo, redo, erase and the host's own buttons are always shown. The other commands are on tabs (`draw`,
`dimension`, `modify`, `blocks`, `clipboard`, `view`, `inspect`, `file`, each with that `data-group`), and typing a
command shows its tab. The toolbar is one stop for Tab; the arrows, Home and End move inside it. Find, quick select,
overkill, purge, layers, blocks and print open in one panel over the side of the drawing (`.flowmat-drafting-panels`).
A selection shows the block panel only while the `blocks` tab is open.

The drawing stays where it is while you work: the fields for a selection or a command (`.flowmat-drafting-options`) lie
over its top (or its bottom, when a selection is
under the top), the toolbar is as tall as its tallest tab, and the prompt below is always one line.

## Tables

A `table` element has `columns` (widths), `rows` (heights), `cells` (`row`, `col`, `text`, `rowSpan?`, `colSpan?`,
`align?`; empty ones may be left out) and a style like a dimension's with an optional `fill`. At most 100 columns, 500
rows, 5,000 cells and 2,000 characters a cell. `createTableElement` makes one and `fitTableRows` raises rows for text
that needs it. It moves, turns, mirrors (still reading from the left), scales and resizes as one (the lettering keeps its
size on resize), and `explodeTable` gives its lines and texts. A document that holds one is written with `schemaVersion`
5. In `DraftingEditor`, Table or `TB` asks for rows and columns and a place. A chosen table has a field for one cell
(click a cell to go to it): Tab and Enter take the words and go across or down (Shift goes back), Alt+Enter starts a
line, Ctrl or Cmd with an arrow moves, Escape leaves the cell; each cell is one step to undo. Cells copied in a
spreadsheet paste from the chosen cell on, the table growing as needed, or make a new table where you click; a chosen
table copies out as such cells. What would pass a limit, or fall under a merged cell, is refused whole. Locked tables and
`readOnly` cannot be written in. Buttons put a row or column in beside the cell and take it out (a merged cell only gets smaller), merge the range
reached with Shift-click or Ctrl+Shift+arrows (only the top left words stay) and split a merged cell.
`setCellText`, `pasteCells`, `parseCellText`, `tableText`, `insertInTable`, `removeFromTable`, `mergeCells` and
`splitCell` are the same parts.

DXF writes a table as a block of lines and texts (not `ACAD_TABLE`), noted `table-as-block` (and `table-fill-left-out` for a `fill`, which is not drawn there); where it fits in 16 KB the
definition goes along as extended data. Reading it back, the block is first compared with what that definition draws: the
same, it is the table again; changed by another program, it is read as the block, counted in `approximated` as
`TABLE (text)`. An `ACAD_TABLE` is read for its sizes, words and merged cells, not its styles (`ACAD_TABLE (styles)`);
one that cannot be followed is read as the block it names.

## Splines

`SPL` (Spline) takes fit points; Enter finishes and `c` closes. The curve is stored as a `polyline` that draws it, with a
`spline` field that says what it is (`degree`, `fit` or `control` and `knots`, `weights`), so older readers show the same
shape and the document version stays. A selected spline has a grip on each defining point; moving, turning, mirroring,
scaling and stretching keep it a spline. These give a plain polyline instead, without `spline`: TRIM, BREAK, JOIN,
FILLET and CHAMFER of its corners, and the copy OFFSET makes. On screen, in SVG and print, and for picking, snapping and cutting, the
curve is followed by 64 chords between two knots (4,000 points at most, `drawnPoints`); what is saved in `points` is 16
chords between two knots (2,000 points at most). That saved count is part of the format: a spline is recognised by its
points. DXF reads and
writes `SPLINE`; one that has fit points only is counted in `approximated`, since its end tangents are chosen here.

## Construction lines and points

`XL` (Construction line) takes a base and then a point for each line through it; `RAY` the same for lines that run one
way; `PO` puts points. Construction lines are drawn across the view (in SVG and print, across the rest of the drawing),
are left out of zoom extents and export bounds, snap at crossings, bases and perpendiculars, and bound TRIM, EXTEND and
hatching; they are not trimmed themselves. A point is a dot of the same size at any zoom. DXF reads and writes `POINT`,
`XLINE` and `RAY`; R12 has no endless lines and leaves them out, with a note. A document that holds one of these three is
written with `schemaVersion` 4.

## Dimensions that follow

A dimension whose measured points were snapped to a shape keeps them in `anchors` (`{ from?, to?, vertex? }`, each the
`elementId` and the `grip`, as `getGrips` names it). When the shape is edited the dimension is measured again in the same
undo step; its line keeps its offset. A radius holds the centre of a circle and keeps its direction. A shape that is
deleted leaves the dimension where it was; copied together, the copy follows the copy; a dimension copied or moved away
by itself lets go. Nothing is measured again when a document is only opened. Elements inside a block, the host's
`references` boxes and crossings that are no element's own point are not followed; while a grip is dragged the dimension
moves when it is let go.

`DraftingEditor` and `modifyAt`/`modifyTyped` do this themselves. A host that edits elements its own way calls
`updateAnchoredDimensions(before, after)` on the result, and one that gives an element another id calls
`renameElement`.

## Continued and baseline dimensions

DIMCONTINUE (`DCO`) and DIMBASELINE (`DBA`) go on from the selected linear, aligned or angular dimension, else from the
last one made: each click or typed point is measured to. Enter asks for another base (click it, near the end to measure
from); a second Enter, or Escape, ends. Continued ones share the base's line;
baselines measure from its first point, each one and a half text heights further out. They take the base's layer and
style. `chainDimension` and `useDimensionChain` are the same parts.

## Hatching an area

With nothing closed selected, `H` or the Hatch area button takes a point inside an area that lines, arcs and shapes close
round, not only one closed shape. The smallest outline round the point becomes a closed polyline with the hatching and no
line of its own; it is a copy and does not follow what it was found from. Where the outline is open the loose ends nearby
are circled. Things standing inside are hatched over, with a notice. Ellipses and freehand lines are followed as straight
pieces; text, dimensions and leaders bound nothing. `findBoundary` does the finding.

## Match properties and align

MATCHPROP (`MA`) takes the selected object, or the first one clicked, and gives its looks to each one clicked after:
layer, colour, line type and width, opacity, between closed shapes the fill and hatching, between texts, dimensions or leaders the
lettering (a block takes the layer only). `matchProperties` does it without React.

ALIGN (`AL`) moves the selection so that a point of it lands on another, then, if a second pair is given, turns it to line
up and, on `y`, scales it to fit. Enter at the second point only moves.

## Text in lines

A `text` element breaks its `text` at `\n`, and between words to keep to `wrapWidth`; `align` (`left`, `center`,
`right`) and `lineSpacing` (times the usual) say how the lines stand. A text with none of these is one line, as before.
`MT` or Multiline text takes two corners and the words (Ctrl or Cmd+Enter takes them, Escape drops them); a selected text
has the same fields. `DT` is the single-line text. DXF reads and writes an MTEXT as one such element (R12 writes a TEXT for
each line). Widths are estimated, so another program's fonts can break a wrapped line elsewhere; breaks written with `\n`
are kept exactly. `wrapText`, `layoutText` and `fitTextBox` are the same parts.

## Leaders

A `leader` element is a line from an arrow's tip to a note: `points` (two or more, the tip first), `text` (`\n` starts a
new line; optional) and `arrow` (`'arrow'` or `'none'`), styled as a dimension. `LE` or the Leader button takes the
points, Enter ends them, and the note is typed (Ctrl or Cmd+Enter takes it, empty for none, Escape drops the leader). A
short level landing is drawn before the note, on the side the last segment heads; where the drawing has a scale the
lettering is sized for paper. A selected leader has fields for the note and the arrow, and a grip on each point. It is
not tied to what it points at. `createLeaderElement` and `getLeaderGeometry` are the same parts.

DXF writes a `LEADER` with the note as an `MTEXT` it names, and reads both back; R12 writes lines, a solid and texts. Of a
`MULTILEADER` the lines, words and text height are read, counted in `approximated`; block content and styles are not.

## Korean

```tsx
import { ko } from '@dev-forge-regime/flowmat-editor/locales/ko'

<DraftingEditor {...ko.editor} document={document} onChange={setDocument} />
<DraftingEditor {...ko.editor} labels={{ ...ko.editor.labels, line: '선분' }} />   // change some words
```

`ko.editor` holds `labels`, `prompt`, `layerLabels`, `blockLabels` and `symbolNames`; `ko.prompts` the prompts as a table,
and `ko.dxfExportReasons` names for what `toDxf` counts in `skipped`. It is a separate entry, so a host that does not
import it carries none of it. A text added to the editor without Korean fails the type check. The words follow FlowMat's
drawing screen; command names were not checked against AutoCAD's Korean edition.

## Ids for drawings several people add to

`nextId(kind)` gives the ids of what `DraftingEditor` adds (`shape`, `insert`, `dim`, `group`, `layer` or `block`),
whether drawn, copied, arrayed, mirrored, pasted, exploded, made into a block or layer, or opened from DXF (an opened file
is wholly new). References follow. An id already in the drawing is asked for again, and after 100 tries gets a number
after the host's last answer, so ids never clash. `nextElementSeq` is then left as it is. Built-in symbols' blocks keep
their `symbol-…` ids, the same for everyone. Changes the host commits through `historyRef` are left as given. Without
`nextId` nothing differs. `assignHostIds` does the same outside the editor.

`onImport` may answer with a promise, such as from the host's own dialog. The file replaces the drawing only if the drawing
is as it was when the question was asked (else `open-changed` is shown and nothing changes); of two files opened one after
the other, the later one counts, whichever is answered first.

## Attributes

A block may define attributes (`attributeDefinitions`: tag, prompt, default, where the text stands, size, turn, shown or
not). Each insert shows its own value from `attributes`, else the default; the text stays readable when the insert is
mirrored. With an insert selected, `DraftingEditor` edits the values and can define a new attribute by placing its text,
which every insert of the block then has. Clicking such text picks the insert, and exploding leaves it as text. DXF
writes `ATTDEF` and `ATTRIB` and reads them; an `ATTRIB` moved on one insert comes back to the definition's place.

## Copy and paste

Ctrl or Cmd with C, X and V (`COPYCLIP`, `CUTCLIP`, `PASTECLIP`, and buttons) copy, cut and place; the copy follows the
pointer until clicked or typed. Ctrl+Shift+C (`COPYBASE`) asks for the point to place it by; else it is the lower left
corner. A copy brings its layers and blocks to another drawing: a same name with other content gets a new name, and
between drawings with units it keeps its real size. Locked elements are not cut, and `readOnly` copies only. Keys typed in
a field with text in it are the field's. Where the system clipboard cannot be used, copy and paste work within the editor.
What is read from a clipboard passes the same checks as a document and is limited to 5 million characters.
`copyElements`, `writeClipboard`, `readClipboard` and `pasteClipboard` do it without React, and `renameElementIds`
changes every id an element holds.

## Select similar and grid snap

Select similar (`SELECTSIMILAR`) adds everything with the same type and layer as what is selected (for a block, the same
block), leaving out hidden and locked layers. `findSimilar` does it without React.

Grid snap (the checkbox, F9 or `SNAP`) puts points on multiples of the spacing where no object snap is near; the
background grid shows the spacing. It is a view setting: `grid={{ snap, spacing }}` and `onGridChange` let the host keep
it. The tool hooks take `gridSize`.

## Command line

With the drawing in focus, typing goes to the input line, where `DraftingEditor` takes command names and the short ones
AutoCAD users know (`L`, `PL`, `C`, `REC`, `A`, `M`, `CO`, `RO`, `SC`, `MI`, `O`, `TR`, `EX`, `F`, `CHA`, `S`, `BR`,
`AR`, `E`, `J`, `H`, `MA`, `AL`, `MT` (`T`), `DT`, `I`, `DLI`, `DAL`, `DRA`, `DAN`, `DCO`, `DBA`, `DI`, `U`, `REDO`, `Z`, `LA`, `PLOT`; `findCommand` has them
all). Enter or Space takes what is typed; with nothing typed they end what is running, then leave the command, then repeat
the last one. Escape drops what is under way, then leaves the command. `E`, `J` and `AR` with nothing selected wait for
the selection and Enter. `Z` fits the drawing in the view (AutoCAD asks for a further option). A command typed with the
keyboard in Korean counts by its keys (`ㅣ` is `l`, `채` is `co`); the words of a text are left as they are.

While the input line is empty, Ctrl or Cmd with Z, Y or A, and Delete, act on the drawing from there too (Backspace as
well if nothing has been typed since Enter). Ctrl or Cmd+A selects everything that can be.

Only keys typed inside the editor are read: none with Ctrl, Alt or Meta, none from a field, and none the host has called
`preventDefault` on. `commandLine={false}` turns all of this off; the line then takes points only.

## Wipeout

`WIPEOUT` takes the corners of an area and hides what is behind it: on screen with the background, in SVG and print with
`background`, or white. It goes over what is there already; draw order moves it. It is picked and snapped to by its
outline only, so that what is behind it can still be picked, and its corners have grips. Outlines are shown or hidden for
the whole drawing at once, blocks and layouts too (`f` before the first corner, or the button; not while editing a
block). In DXF it is a `WIPEOUT` with
`WIPEOUTVARIABLES`, which holds one outline setting for the file: where only some are outlined, all are written so. R12
leaves wipeouts out with a note, and an inverted one in a file is not read. Making one from a polyline is not there yet.

## Leaders with more lines and balloons

A chosen leader has `Add line` and `Remove line` (MLEADEREDIT): each click or typed point is the tip of another line to
the same note, and a clicked line is taken away, the first one too while another is left; the note stays where it was,
with a short last piece added to another line if none ends the same way. Enter, Escape, another tool or another choice
ends it. The
lines move, turn, scale, mirror, stretch and copy with the leader and have grips. `Balloon` in the note's fields puts it
in a circle that touches the end of the line; further lines make for its middle and stop at the circle. In DXF a leader with more lines is several `LEADER`s, marked so that this
editor reads them as one again; other programs see separate leaders, one of them with the note, and a balloon as a
`CIRCLE`. It is not written as a `MULTILEADER`.

## Underlays

A picture laid under the drawing, such as a floor plan or a scan. The document holds no file and no address, only the
host's id for the file, its name, its size and where it stands. Give `DraftingEditor` the files with `images`:

```ts
images={{
  resolve: async (id) => url,            // blob:, data:image/ (not SVG) or this page's own address; null to show none
  add: async (file) => ({ id, name: file.name, width, height }), // keep a chosen file; without it none can be put in
}}
```

Only those addresses are drawn, whatever `resolve` answers; without one, or without `images`, an underlay is its frame
and file name, and stays in the drawing. The `Underlays` panel (View tab, `imageattach`) puts a PNG or JPEG in (a lower
left corner, then a width typed or clicked) under everything else, and for each one sets its strength, locks and unlocks
it, fits its scale (two points a known length apart, then the length: one step of undo, the first point stays), takes it
out or chooses its file again. Lines inside a picture are not snapped to; its corners and edges are. PDF is not taken
yet, mirroring does not flip a picture, and DXF export still leaves underlays out.

On layouts, prints and saved SVG the editor writes the picture out as `data:`, reading it from the address; where the
page may not fetch it, the address itself is written. `toSvgDocument`, `toSvgSheet` and `toSvgLayout` take
`images: (source) => url` under the same rule.

## Document version 7

`DIMDIAMETER` (`ddi`) is made by clicking a circle or arc, as a radius is, and writes `⌀` and twice the radius.
`DIMORDINATE` (`dor`) takes a point and the end of its line, and writes how far the point is from the datum: across where
the line is pulled up or down, up where it is pulled sideways, or as `x` or `y` says. `d` then a point sets the datum;
without it a new one goes on from the last one's, or (0, 0). The number is written without a sign, upright for a distance across and level for one
up, past a line that bends along its axis where its end is off it (the length of those legs was not checked against
AutoCAD). A turned one keeps its axes in DXF (group 51). Both are written to DXF and read back. A DXF file holding
either is read as such, so the drawing is then version 7.

A dimension style may give a tolerance (`DIMTOL`, `DIMLIM`): how far above and below the part may be. Equal
differences are written `100±0.1`; different ones as two smaller lines after the value; "as limits" writes the two
limits instead of the value. Unless the style gives the tolerance decimals of its own, it is written with as many as show
both differences, and `±` only where the two are the same number. The suffix goes on the differences too; the prefix does
not (`Unverified.ts`). Where a file's own words hold the value (`<> TYP`), the tolerance is written out there on one
line, with a note if it had two. The differences are not multiplied by the style's factor, angles take none, typed words
are written as typed, and DXF reads and writes them (a negative difference, which AutoCAD allows, is not kept and is
reported). The smaller lines are 0.7 of the text height; that and the layout were not checked against AutoCAD.

`test/fixtures/version-7` holds documents to be
taken and to be refused, for a server to test with.

## Undo and changes from outside

A new `document` that did not come from the editor is taken for another drawing and empties undo. For the same drawing,
tell the editor what kind of change it is through `historyRef`:

```tsx
const history = useRef<DraftingHistory>(null)
<DraftingEditor historyRef={history} document={document} onChange={setDocument} />

history.current!.commit({ ...document, units: 'mm', drawingScale: 100 }) // mine: one undo step, `onChange` is called
history.current!.merge(theirs); setDocument(theirs)                      // someone else's: my steps are kept
```

After a `merge`, undo and redo change back only what is still as the step left it (element by element, layer by layer,
block by block, a layout's elements and viewports one by one and its other fields each by itself, and units and
scale), so they never take back the other person's change. A step they have overtaken entirely is passed over, but where
the step's layout has been removed, that undo does nothing more: it does not go on to an earlier step. Where a host gives
one of my elements a new id while merging, the steps do not learn of it, and undo no longer reaches that element. Two limits: what both changed stays theirs, even the parts of it they did not touch; and an
element is compared as a whole, so a server that rewrites numbers or adds fields to elements makes earlier steps count as
theirs.

## Scale, lettering and hatching

In a document with a `drawingScale` (100 is 1:100), new dimensions get lettering 2.5 mm high on paper, with arrowheads and
gaps to match; without one they are as before. `DraftingEditor` has a field for the text size of selected dimensions
(millimetres on paper when there is a scale) and, for selected closed shapes, hatching by pattern, angle, spacing and
colour, 3 mm apart on paper unless typed otherwise. `paperFontSize`, `fromPaper`, `setDimensionTextSize` and `setHatch`
are the same without React.

## Blocks

`document.blocks` holds definitions (`{ id, name, base, elements }`), and `insert` elements place them with a `blockId`,
`scale`, `rotation`, optional `mirrored` (flipped left to right before the turn; text stays readable) and optional
`attributes`. `makeBlock` turns elements into one, `createInsertElement` places it and
`explodeInsert` takes it apart. A block may hold other blocks but not itself; an insert whose block is missing is drawn as
a crossed box. `DraftingEditor` places blocks and generic built-in symbols (`createSymbolBlock`: tank, pump, valve,
motor, conveyor, workbench, rack, column, door), makes blocks from a selection, explodes them and edits attributes.

## Import from DXF

```ts
import { decodeDxf, fromDxf } from '@dev-forge-regime/flowmat-editor/dxf'

const { document, skipped } = fromDxf(decodeDxf(bytes)) // throws for a broken or oversized file
```

Reads ASCII DXF: lines, circles, arcs, full ellipses, polylines, text and MTEXT (one element per line), blocks with
their inserts and attributes, dimensions (with settings of their own), leaders, splines, hatches, layers and units. Partial
ellipses and curved hatch edges become straight pieces and a hatch's holes are filled, counted in `approximated`, as is a
dimension whose number differs from the one the file showed. `skipped` counts what was not read (unevenly scaled inserts,
ordinate dimensions, broken entities and so on); one broken entity does not stop the rest. Limits default to 30 million characters, 50,000 entities and 16 levels of
blocks. `DraftingEditor` has an Open DXF button.

## Print to scale

`toSvgSheet(document, { paper, orientation, scale, margin, titleBlock })` lays the drawing out on an ISO sheet at 1:`scale`
(or filling it), with line widths in true millimetres; `toPrintHtml(sheet)` is a page whose print dialog saves it as PDF.
`DraftingEditor` has both behind its Print button. Text and dimension sizes are drawing sizes, so choose them for the
scale.

## Large drawings

`DraftingEditor` draws only what is near the view, and above 1,000 elements it moves the painted picture during a wheel,
pan or pinch and draws again when the gesture rests. Export and print always hold everything. `npm run perf` times a
5,000 element drawing in Chromium (`npm run perf -- 4` with the CPU slowed four times); it needs Playwright, which is not
a dependency.

## Dark screens

`<DraftingEditor theme="dark" />` (or `"auto"`) turns the background dark and the drawing's ink light. A page can set the
colours itself: `--flowmat-background`, `--flowmat-ink` (black and the default near-black strokes, text and fills),
`--flowmat-paper` (white fills), `--flowmat-grid`, `--flowmat-selection` and `--flowmat-window`; they also apply to
`SvgEditorSurface` and the read-only layer. `SvgEditorSurface` also keeps lines and text from being lost in the
background: on a dark one, greys under 3:1 contrast become ink and dark colours lighter; on a light one, near-white lines
become ink. Stored colours, exports and prints do not change.

## Export to SVG

Both functions draw what `SvgEditorReadOnlyLayer` shows (without the camera), and need no DOM or React:

```ts
import { toSvgDocument, toSvgFragment } from '@dev-forge-regime/flowmat-editor'

// A stand-alone .svg file. The viewBox fits the drawing; padding and background are optional.
const file = toSvgDocument(document, { padding: 16, background: '#ffffff' })

// Pieces for an <svg> you build yourself. `bounds` (null when nothing is drawn) helps to size it.
const { defs, content, bounds } = toSvgFragment(document.elements, { idPrefix: 'annotations-' })
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600">${defs}${content}</svg>`
```

Text and attribute values are escaped, so an untrusted document cannot add tags or attributes. Style values are
otherwise written as given: a CSS variable resolves only where the page that shows the SVG defines it. Give each fragment
of one page its own `idPrefix`. Text width in `bounds` is an estimate, since nothing is measured.

## Develop and release

```bash
npm ci
npm run typecheck
npm test
npm run build
```

Bump `version` in `package.json` and merge. Then either push the matching tag (`vX.Y.Z`), or run the Publish workflow on
`main` from the Actions tab: it tests, builds, publishes to npm with provenance and tags the commit itself. npm accepts
the upload because the package names this workflow as its Trusted Publisher (npmjs.com → package settings: organization
`Dev-Forge-Regime`, repository `flowmat-editor`, workflow `publish.yml`, with `npm publish` allowed). Without that entry
it falls back to the repository secret `NPM_TOKEN`; npm removes direct publishing with such tokens in January 2027.
Publishing a version that already exists fails, so each release needs a new version. npm keeps a published version for
good once 72 hours have passed, so check the version and contents before running it.
