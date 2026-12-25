# Changelog

## Unreleased

- `layouts` prop: tabs for the model and layouts, making and looking at sheets, editing their viewports, drawing on the
  paper, title blocks, printing and SVG.
- DXF writes layouts and, with `fromDxf(..., { layouts: true })`, reads them. Paper space in a read file is no longer
  mixed into the model.
- Undo keeps a layer that a block still draws on.
- Undo after others’ changes now takes dimension styles and layouts back too.
- Layouts (paper space) in the document model and `toSvgLayout`; not yet in the editor. A drawing with layouts is
  schemaVersion 6.
- Dimension commands take typed points.
- The toolbar is grouped into tabs and takes one Tab stop; its windows open in one panel beside the drawing.
- Object snap settings, one-point overrides, Tab through snap points, and object snap tracking.
- Selecting, changing tab or starting a command no longer moves or resizes the drawing.
- Dimension styles (DIMSTYLE).
- DXF reads and writes dimension styles.
- OVERKILL and PURGE.
- FIND (find and replace) and QSELECT.
- ARRAYPATH (`ARP`): copies of the selection along a path.
- DIVIDE (`DIV`), MEASURE (`ME`) and LENGTHEN (`LEN`). The typed command `measure` now starts MEASURE; the distance tool
  is `dist` or `di`.
- DXF import reads tables: this editor's own from their extended data, and `ACAD_TABLE`.
- A click on an empty place of a table without a fill picks what lies under it, if anything does.
- Tables: rows and columns in and out, cells merged and split.
- `DraftingEditor` makes tables (`TABLE`, `TB`), writes their cells, and pastes and copies spreadsheet cells.
- New element type `table`: `createTableElement`, `fitTableRows`, `explodeTable`, DXF as a block. A document that holds
  one is written with `schemaVersion` 5. Code that switches over every element type has to handle it.
- SPLINE (`SPL`): `createSplineElement`, `getSpline`. A spline is a `polyline` with a `spline` field, so the document
  version does not change. DXF `SPLINE` keeps its control points, knots and fit points both ways, and is no longer
  counted in `approximated` when the file has control points.
- Fix: the SVG of a drawing of construction lines alone shows them.
- New element types `point`, `xline` and `ray` (POINT, XLINE, RAY): `createPointElement`, `createConstructionLine`, DXF
  both ways. A document that holds one is written with `schemaVersion` 4. Code that switches over every element type has
  to handle them.
- Dimensions follow the shapes their points were snapped to (`dimension.anchors`, `anchorAt`,
  `updateAnchoredDimensions`, `renameElement`). Documents stay at `schemaVersion` 2.
- Fix: a `MULTILEADER` note ending in a brace is read as words.
- New element type `leader` (LEADER, `LE`): a line with an arrow and a note, `createLeaderElement`, `getLeaderGeometry`,
  DXF `LEADER` + `MTEXT` both ways and `MULTILEADER` read in part. A document that holds one, in the drawing or a block,
  is written with `schemaVersion` 3. Code that switches over every element type has to handle it.
- Documents may carry `units`, `drawingScale` and `layers`; elements may carry `layerId` and `byLayer`
  (`createLayer`, `addLayer`, `updateLayer`, `removeLayer`, `setElementLayer`, `getElementLayer`).
- Reading a document keeps unknown fields, and writing puts them back.
- Moving a line's end and re-routing a bound line no longer drop fields of the line.
- The React layers and the SVG export follow layer visibility and `byLayer`; `applyLayers` gives the same view for hit
  testing and selection.
- `findObjectSnap`: endpoint, intersection, midpoint, centre, quadrant and perpendicular snap points.
- `parsePointInput` and `parseLength` for typed points; `applyOrtho` and `findPolarTracking`.
- New element type `dimension` (linear and aligned), `createDimensionElement` and `getDimensionGeometry`. Code that
  switches over every element type has to handle it, and versions up to 0.2.0 cannot read a document that holds one.
- A document with units, scale, layers, layer fields or a dimension is written with `schemaVersion` 2, which versions up
  to 0.2.0 refuse. Other documents stay at 1.
- Line tool: `useLineTool`, `SnapMarker`, `PointInputField`; `resolveDrawingPoint` and `placeLinePoint` in the core.
  `SvgEditorSurface` takes `children`.
- Fix: `SvgEditorSurface` pointer positions are right when its size differs from `width` × `height`.
- New element type `polyline` with arc segments (`createPolylineElement`, `createArcElement`, `Arc` geometry), with
  drawing, export, hit testing and object snap.
- Rotate and scale about a point, mirror, rectangular and polar arrays. Dimension text stays readable when the element
  is turned.
- `offsetElement`: parallel copies of lines, polylines (arcs included), polygons, rectangles and circles.
- `trimElement` and `extendElement`; `getElementPath` gives an element's outline as lines and arcs.
- `filletLines`, `chamferLines` and `filletCorners`.
- Edit commands on the surface: `useModifyTool`, and `startModify`, `modifyAt`, `modifyTyped` in the core.
- Radius and angular dimensions.
- `useDimensionTool`; `startDimension`, `dimensionAt` and `dimensionPreview` in the core.
- `style.hatch` (lines or crossed lines) on closed shapes, on screen and in SVG export. A hatched document is written with
  `schemaVersion` 2.
- DXF export: `toDxf` in the new `./dxf` entry.
- `DraftingEditor`: the tools in one component, with selection, erase and undo (`useDocumentHistory`).
  `SvgEditorSurface` takes `handles`, and its background is white when the page defines no `--surface`.
- Zoom, pan and zoom extents in `DraftingEditor` (`useViewport`, `fitCamera`, `pinchCamera`); Enter on an empty field
  ends the running command.
- Drawing tools for polylines with arcs, arcs, circles, regular polygons, rectangles and text (`useDrawTool`,
  `startDraw`, `drawAt`, `drawTyped`).
- `LayerPanel`, also in `DraftingEditor`: add, rename, restyle, hide, lock, remove and pick the current layer.
- Window and crossing selection by drag direction (`findElementsWithin`; `findElementsInBox` now tests outlines), DIST and
  area (`measureDistance`, `measureElement`), draw order (`bringToFront`, `sendToBack`).
- STRETCH (`stretchElements`), BREAK (`breakElement`), JOIN (`joinElements`), rectangular and polar arrays in
  `DraftingEditor`.
- Dash-dot line type (`strokeStyle: 'dashdot'`) and `style.lineWeight` in millimetres, set for a selection with
  `setLineStyle`. Documents using them are `schemaVersion` 2.
- Fix: a polygon with `closed: false` is no longer drawn closed, and snapping, editing and export treat it as open.
- Blocks: `document.blocks` and the `insert` element (`createBlock`, `createInsertElement`, `makeBlock`, `explodeInsert`,
  `explodeInserts`). Code that switches over every element type has to handle `insert`.
- Block UI in `DraftingEditor` (`BlockPanel`) and nine built-in layout symbols.
- DXF import: `fromDxf` and `decodeDxf`, and Open DXF in `DraftingEditor`.
- Sheets to scale: `toSvgSheet`, `toPrintHtml`, the `pixel` option of `toSvgFragment`, and Print in `DraftingEditor`.
- Changed: picking a rectangle, ellipse or closed polygon with no fill and no hatch hits only near its outline (0.1.x hit
  anywhere inside). Of two elements with the same `order`, the one drawn on top is picked.
- `DraftingEditor`: Enter finishes and `a`, `l`, `c` work with the focus on the drawing; the toolbar is in named groups and
  fields show only when they apply. `pickElement` picks a block by what it draws.
- `insert.mirrored`: MIRROR now flips a block; DXF import reads mirrored inserts. `fromDxf` also returns `blockBytes`.
- Fix: whether blocks nest too deep no longer depends on their order.
- `historyRef` on `DraftingEditor`: the host's own changes become undo steps (`commit`), and others' changes are taken in
  without losing them (`merge`, also on `useDocumentHistory`). Undo never takes back another's change (`applyStep`).
- New dimensions in a drawing with a scale are lettered 2.5 mm on paper. `DraftingEditor` can size selected dimensions'
  text and hatch selected shapes; the input hint and new layer names are labels.
- DIMCONTINUE and DIMBASELINE: Enter picks another base, measured from the end nearer the click (default change: Enter
  no longer ends at once).
- `nextId` on `DraftingEditor` for the host's ids (`assignHostIds`). A DXF file waiting for `onImport` no longer
  replaces a drawing that changed meanwhile, and the later of two opened files wins.
- Korean texts for the editor as `./locales/ko`; the reasons in DXF notices are labels (`dxf-note-*`).
- Fix: a copy takes no insert whose block is missing, and a clipboard holding one is refused.
- Select similar (`findSimilar`) and grid snap (F9, `grid` and `onGridChange`; `gridSize` on the tool hooks).
- Cut, copy and paste, with a base point, within and between drawings (`copyElements`, `pasteClipboard`,
  `renameElementIds`).
- Fix: focus returns to the input line from the multiline text box, and a backslash typed in a text stays one through
  DXF.
- Block attribute definitions (ATTDEF): shown per insert, defined and filled in `DraftingEditor`, read and written in
  DXF.
- Multiline text: `wrapWidth`, `lineSpacing` and `align` on `text`, an MTEXT tool (`T` and `MT` now open it; `DT` is the
  single line), and MTEXT read and written as one element.
- Fix: undo, redo and Delete work while the focus is in the empty input line; Ctrl/Cmd+A selects all.
- MATCHPROP and ALIGN (`matchProperties`; `matchprop` and `align` commands of `startModify`).
- HATCH by a point inside an area (`findBoundary`); a shape without an outline keeps none on a layer with a colour.
- DIMCONTINUE and DIMBASELINE (`chainDimension`, `useDimensionChain`).
- Command line: AutoCAD's command names and short names typed into the input line, Enter and Space to end or repeat,
  Korean keyboard input read by its keys; `commandLine={false}` turns it off.
- Fix: DXF export keeps screen line widths (`strokeWidth`), and R12 names Korean layers `LAYER1`… and reports renames.
- DXF export writes AutoCAD 2007 by default, keeping blocks, attributes, hatching, fills, line widths, true colours and
  dimensions; `{ version: 'R12' }` gives the old output. The result also has `skipped`.
- Fix: DXF import no longer loses the layer of elements whose layer name is not ASCII.
- Grip editing of selected elements, adding, removing and bending polyline vertices: `getGrips`, `dragGrip`,
  `addVertex`, `removeVertex`, `setSegmentBulge`, `useGripEdit`; `SvgEditorSurface` takes `omit`.
- `DraftingEditor` takes `readOnly` and `onImport`. DXF import throws `DxfError` with a code, shown through `dxf-<code>`
  labels.
- Fix: DXF hatches with elliptic or spline edges no longer fail the whole file; a broken entity is skipped; dimension
  settings of a single dimension are read.
- DXF import reads dimensions and hatches, and splines and partial ellipses as polylines (`approximated`). Hatch lines
  are wider where they stand far apart.
- `references` on `DraftingEditor` and the tool hooks: host boxes (`ReferenceBox`) to snap and dimension to, outside
  the document.
- Fix: wide or tall windows no longer drop elements or the grid beside the fitted view.
- Fix: on dark screens, dark greys are drawn as ink and dark colours lighter; near-white lines show on light ones.
- Large drawings: `DraftingEditor` draws only what is near the view and moves the painted picture during gestures;
  picking and snapping pass over far elements (`getPaintExtent`, `getSnapExtent`). `SvgEditorSurface` takes `cull`.
- Dark screens: `DraftingEditor theme`, and the `--flowmat-*` colour variables on screen. Stored colours and exports are
  unchanged.
