import { useCallback, useRef, useState } from 'react'
import { applyStep, stepLostItsLayout } from '../model/DocumentSteps'
import type { EditorDocument } from '../model/EditorDocument'

const MOST_STEPS = 100

interface Step {
  before: EditorDocument
  after: EditorDocument
}

/**
 * Undo and redo over a controlled document. Changes go through `commit`, each one a step. Someone else's change of the
 * same drawing goes through `merge`, which keeps the steps: undoing one then changes back only what is still as that step
 * left it. A document that arrives any other way (another file) empties the history. With `readOnly`, nothing changes.
 */
export function useDocumentHistory(document: EditorDocument, onChange: (document: EditorDocument) => void, readOnly = false) {
  const [history, setHistory] = useState<{ past: Step[]; future: Step[] }>({ past: [], future: [] })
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
    (next: EditorDocument, past: Step[], future: Step[]) => {
      current.current = next
      steps.current = { past, future }
      setHistory(steps.current)
      onChange(next)
    },
    [onChange],
  )

  /** Takes the newest step of one side that still changes something; steps others have overtaken are dropped. */
  function take(side: 'past' | 'future') {
    if (readOnly) return
    const left = [...steps.current[side]]
    while (left.length > 0) {
      const step = side === 'past' ? left.pop()! : left.shift()!
      const [from, to] = side === 'past' ? [step.after, step.before] : [step.before, step.after]
      const next = applyStep(current.current, from, to)
      if (next === current.current) {
        // Its layout is gone: the step goes too, and no earlier one is taken in its place.
        if (stepLostItsLayout(current.current, from, to)) break
        continue
      }
      if (side === 'past') show(next, left, [step, ...steps.current.future])
      else show(next, [...steps.current.past, step], left)
      return
    }
    steps.current = { ...steps.current, [side]: left }
    setHistory(steps.current)
  }

  return {
    /** The newest document, which may be ahead of the one rendered. */
    current,
    canUndo: !readOnly && history.past.length > 0,
    canRedo: !readOnly && history.future.length > 0,
    commit(next: EditorDocument) {
      if (readOnly || next === current.current) return
      show(next, [...steps.current.past, { before: current.current, after: next }].slice(-MOST_STEPS), [])
    },
    /**
     * Takes in someone else's change of this drawing: call it, then pass the same object as `document`. `onChange` is not
     * called.
     */
    merge(next: EditorDocument) {
      current.current = next
    },
    undo() {
      take('past')
    },
    redo() {
      take('future')
    },
  }
}
