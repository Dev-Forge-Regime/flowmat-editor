# flowmat-editor

FlowMat's vector editor core as a standalone TypeScript package: the element model, geometry, selection, snapping,
tools, undo history and an SVG renderer, with a React binding. It was split out of
[FlowMat](https://github.com/Dev-Forge-Regime/FlowMat) (`flowmat_frontend/src/lib/flowmat-editor/`) with its history.

The core does not depend on React Flow, any product API or any state library (`src/core/importBoundary.test.ts` checks
this). Product code, such as FlowMat's backend document format and its canvas annotation adapter, stays in the product
and imports this package.

## Entries

| Import | What it holds |
|---|---|
| `@dev-forge-regime/flowmat-editor` | The core: `Editor`, the document model and elements, geometry, selection, snapping, tools, history, the SVG renderer |
| `@dev-forge-regime/flowmat-editor/react` | The React binding: `SvgEditorSurface`, `SvgEditorReadOnlyLayer` and their overlays (`react` is a peer dependency) |

## Install

The package is public on npm (from 0.1.1). No token or `.npmrc` entry is needed:

```bash
npm install @dev-forge-regime/flowmat-editor
```

Versions up to 0.1.0 were published to GitHub Packages as `@dev-forge-group/flowmat-editor`, under the
organization's former name. They stay there for old builds; new versions go only to npm.

## Develop and release

```bash
npm ci
npm run typecheck
npm test
npm run build
```

Bump `version` in `package.json` and merge. Then either push the matching tag (`vX.Y.Z`), or run the Publish workflow on
`main` from the Actions tab: it tests, builds, publishes to npm with provenance and tags the commit itself. It needs the
repository secret `NPM_TOKEN` (an npm automation or granular token that may publish `@dev-forge-regime` packages).
Publishing a version that already exists fails, so each release needs a new version. npm keeps a published version for
good once 72 hours have passed, so check the version and contents before running it.
