import { getLeaderGeometry } from '../geometry/Leader'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { toDxf } from '../dxf/DxfExport'
import { dragGrip, getGrips } from '../edit/Grips'
import { stretchElements } from '../edit/Stretch'
import { mirrorElements, rotateElementsAbout, scaleElementsAbout } from '../edit/Transforms'
import { getElementBounds } from '../geometry/Bounds'
import { hitTestElement } from '../geometry/HitTest'
import { toCanvasPoint } from '../geometry/Placement'
import { resizeElementToBox } from '../geometry/Transform'
import { findObjectSnap } from '../snapping/ObjectSnap'
import type { LeaderElement } from './EditorElement'
import { cloneEditorElement } from './EditorElementClone'
import { deserializeEditorDocument } from './EditorDocumentSerializer'
import { toElementId } from './ElementId'

const document = deserializeEditorDocument(
  readFileSync(new URL('../../test/fixtures/version-7/accept/leader-branches-and-balloon.json', import.meta.url), 'utf8'),
)
const leader = document.elements[0] as LeaderElement
/** The first line's points and each further line's first point, on the canvas. */
const tips = (element: unknown) => {
  const made = element as LeaderElement
  const place = toCanvasPoint(made)
  return [...made.points, ...made.branches!.map((branch) => branch[0])].map((point) => {
    const { x, y } = place(point)
    return [Math.round(x * 1000) / 1000 + 0, Math.round(y * 1000) / 1000 + 0]
  })
}

describe('a leader’s further lines', () => {
  const origin = { x: 0, y: 0 }

  it('start where the fixture says', () => {
    expect(tips(leader)).toEqual([[0, 0], [20, 20], [40, 0], [0, 40]])
  })

  it('are scaled, mirrored, turned and resized with the first', () => {
    expect(tips(scaleElementsAbout([leader], origin, 2)[0])).toEqual([[0, 0], [40, 40], [80, 0], [0, 80]])
    expect(tips(mirrorElements([leader], origin, { x: 0, y: 1 })[0])).toEqual([[0, 0], [-20, 20], [-40, 0], [0, 40]])
    expect(tips(rotateElementsAbout([leader], origin, 90)[0])).toEqual([[0, 0], [-20, 20], [0, 40], [-40, 0]])
    const box = getElementBounds(leader)
    const bigger = resizeElementToBox(leader, { x: box.x + 5, y: box.y, width: box.width * 2, height: box.height })
    expect(tips(bigger)).toEqual([[5, 0], [45, 20], [85, 0], [5, 40]])
  })

  it('are stretched point by point, and whole when all are in the box', () => {
    // Only the second line's tip.
    expect(tips(stretchElements([leader], { x: 35, y: -5, width: 10, height: 10 }, { x: 10, y: 0 })[0])).toEqual([[0, 0], [20, 20], [50, 0], [0, 40]])
    expect(tips(stretchElements([leader], { x: -5, y: -5, width: 100, height: 100 }, { x: 1, y: 2 })[0])).toEqual([[1, 2], [21, 22], [41, 2], [1, 42]])
    // The first line's points alone leave the further tips where they are.
    expect(tips(stretchElements([leader], { x: -5, y: -5, width: 30, height: 30 }, { x: 0, y: -10 })[0])).toEqual([[0, -10], [20, 10], [40, 0], [0, 40]])
  })

  it('are copied deeply, and have grips of their own', () => {
    const copy = cloneEditorElement(leader, toElementId('c'), 9, { x: 10, y: 0 }) as LeaderElement
    expect(tips(copy)).toEqual([[10, 0], [30, 20], [50, 0], [10, 40]])
    expect(copy.branches![0][0]).not.toBe(leader.branches![0][0])
    const grips = getGrips(leader)
    expect(grips).toHaveLength(5)
    expect(tips(dragGrip(leader, grips[2].id, { x: 60, y: 5 }))).toEqual([[0, 0], [20, 20], [60, 5], [0, 40]])
    // Moving a point of the first line, which moves the box, leaves the further tips where they are.
    expect(tips(dragGrip(leader, grips[0].id, { x: -10, y: -10 }))).toEqual([[-10, -10], [20, 20], [40, 0], [0, 40]])
  })

  it('are within its bounds, can be picked and snapped to', () => {
    const box = getElementBounds(leader)
    expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, 40, 40])
    // Half way along the further line as drawn, which in a balloon makes for its middle.
    const [tip, , end = getLeaderGeometry(leader).branches[0].path[1]] = getLeaderGeometry(leader).branches[0].path
    expect(hitTestElement(leader, { x: (tip.x + end.x) / 2, y: (tip.y + end.y) / 2 }, { tolerance: 1 })).toBe(true)
    expect(findObjectSnap([leader], { x: 40, y: 0 }, { radius: 2, kinds: ['endpoint'] })!.point).toEqual({ x: 40, y: 0 })
  })

  it('says a tolerance is left out of DXF, and nothing of the further lines', () => {
    for (const version of ['2007', 'R12'] as const) {
      const { notes } = toDxf(document, { version })
      expect(notes.map((note) => note.id)).not.toContain('l')
    }
  })
})
