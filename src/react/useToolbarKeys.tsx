import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from 'react'

/**
 * The keys of a toolbar: Tab goes in and out once, and the arrows, Home and End move among what is shown. In a text
 * field the arrows move the caret first, and leave the field from its ends.
 */
export function useToolbarKeys() {
  const bar = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLElement | null>(null)

  const items = () =>
    [...(bar.current?.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input') ?? [])].filter(
      (item) => !item.disabled && !item.closest('[hidden]'),
    )

  /** Only one of the items is reached by Tab: the one last used, or the first. */
  function settle() {
    const shown = items()
    const stop = current.current && shown.includes(current.current as HTMLButtonElement) ? current.current : shown[0]
    bar.current?.querySelectorAll<HTMLElement>('button, input').forEach((item) => (item.tabIndex = item === stop ? 0 : -1))
  }
  /**
   * A button that goes off while it has the focus would drop it out of the editor, and the next Ctrl+Z with it. The
   * focus goes to the next button that is on, or the one before.
   */
  function handOn() {
    const held = bar.current?.ownerDocument.activeElement as HTMLButtonElement | null
    if (!held?.disabled || !bar.current!.contains(held)) return
    const shown = items()
    const after = (item: HTMLElement) => Boolean(held.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING)
    ;(shown.find(after) ?? shown[shown.length - 1])?.focus()
  }
  useLayoutEffect(() => {
    handOn()
    settle()
  })

  return {
    ref: bar,
    onFocus(event: FocusEvent) {
      current.current = event.target as HTMLElement
      settle()
    },
    onKeyDown(event: KeyboardEvent) {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return
      const field = event.target
      if (field instanceof HTMLInputElement && field.type === 'text') {
        const at = event.key === 'ArrowLeft' ? 0 : event.key === 'ArrowRight' ? field.value.length : null
        if (at === null || field.selectionStart !== at || field.selectionEnd !== at) return
      }
      const shown = items()
      const index = shown.indexOf(event.target as HTMLButtonElement)
      if (index < 0) return
      // Not for the drawing, which the arrows would move.
      event.preventDefault()
      const step = event.key === 'ArrowRight' ? 1 : -1
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? shown.length - 1 : (index + step + shown.length) % shown.length
      shown[next].focus()
    },
  }
}
