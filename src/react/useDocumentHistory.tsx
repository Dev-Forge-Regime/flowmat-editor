import { useCallback, useRef, useState } from 'react'
import type { EditorDocument } from '../model/EditorDocument'

const MOST_STEPS = 100

/**
 * Undo and redo over a controlled document. Changes go through `commit`; a document that arrives from elsewhere (another
 * file, another user's edit) empties the history, so that undo cannot write over it. With `readOnly`, nothing changes.
 */
export function useDocumentHistory(document: EditorDocument, onChange: (document: EditorDocument) => void, readOnly = false) {
  const [history, setHistory] = useState<{ past: EditorDocument[]; future: EditorDocument[] }>({ past: [], future: [] })
  // Events can arrive faster than renders, so changes build on the newest document.
  const current = useRef(document)
  const seen = useRef(document)
  const steps = useRef(history)

  if (document !== seen.current) {
    seen.current = document
    if (document !== current.current) {
      current.current = document
      steps.current = { past: [], future: [] }
      setHistory(steps.current)
    }
  }

  const show = useCallback(
    (next: EditorDocument, past: EditorDocument[], future: EditorDocument[]) => {
      current.current = next
      steps.current = { past, future }
      setHistory(steps.current)
      onChange(next)
    },
    [onChange],
  )

  return {
    /** The newest document, which may be ahead of the one rendered. */
    current,
    canUndo: !readOnly && history.past.length > 0,
    canRedo: !readOnly && history.future.length > 0,
    commit(next: EditorDocument) {
      if (readOnly || next === current.current) return
      show(next, [...steps.current.past, current.current].slice(-MOST_STEPS), [])
    },
    undo() {
      const { past, future } = steps.current
      if (!readOnly && past.length > 0) show(past[past.length - 1], past.slice(0, -1), [current.current, ...future])
    },
    redo() {
      const { past, future } = steps.current
      if (!readOnly && future.length > 0) show(future[0], [...past, current.current], future.slice(1))
    },
  }
}
