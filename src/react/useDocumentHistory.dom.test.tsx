// @vitest-environment jsdom
import { act, createElement, createRef, useImperativeHandle, useState, type Ref } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { createLineElement } from '../elements/LineElement'
import { createEmptyEditorDocument, type EditorDocument } from '../model/EditorDocument'
import { toElementId } from '../model/ElementId'
import type { Layout } from '../model/Layout'
import { useDocumentHistory } from './useDocumentHistory'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type History = ReturnType<typeof useDocumentHistory>

function Holder({ first, at }: { first: EditorDocument; at: Ref<History> }) {
  const [document, setDocument] = useState(first)
  const history = useDocumentHistory(document, setDocument)
  useImperativeHandle(at, () => history)
  return null
}

describe('undo on a layout another has taken out', () => {
  it('drops that step and goes no further back on the same press', () => {
    const sheet: Layout = { id: 'l', name: 'A', paper: 'A4', landscape: true, viewports: [], elements: [] }
    const first: EditorDocument = { ...createEmptyEditorDocument(), layouts: [sheet] }
    const line = createLineElement({ id: toElementId('p'), start: { x: 0, y: 0 }, end: { x: 9, y: 0 } })
    const history = createRef<History>()
    const root = createRoot(document.createElement('div'))
    act(() => root.render(createElement(Holder, { first, at: history })))
    const now = () => history.current!.current.current
    act(() => history.current!.commit({ ...now(), units: 'mm' }))
    act(() => history.current!.commit({ ...now(), layouts: [{ ...sheet, elements: [line] }] }))
    act(() => history.current!.merge({ ...now(), layouts: [] }))
    act(() => history.current!.undo())
    expect(now().units).toBe('mm')
    // The step before is still there for the next press.
    act(() => history.current!.undo())
    expect(now().units).toBeUndefined()
    act(() => root.unmount())
  })
})
