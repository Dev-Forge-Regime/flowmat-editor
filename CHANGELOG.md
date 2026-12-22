# Changelog

## Unreleased

- Documents may carry `units`, `drawingScale` and `layers`; elements may carry `layerId` and `byLayer`
  (`createLayer`, `addLayer`, `updateLayer`, `removeLayer`, `setElementLayer`, `getElementLayer`).
- Reading a document keeps unknown fields, and writing puts them back.
- Moving a line's end and re-routing a bound line no longer drop fields of the line.
- The React layers and the SVG export follow layer visibility and `byLayer`; `applyLayers` gives the same view for hit
  testing and selection.
- `findObjectSnap`: endpoint, intersection, midpoint, centre, quadrant and perpendicular snap points.
- `parsePointInput` and `parseLength` for typed points; `applyOrtho` and `findPolarTracking`.
