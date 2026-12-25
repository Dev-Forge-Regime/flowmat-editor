import { useState, type FormEvent, type KeyboardEvent } from 'react'

interface Props {
  /** Takes the typed text; false marks it as not understood and keeps it for correction. */
  onSubmit: (text: string) => boolean
  /** Escape. */
  onCancel?: () => void
  label?: string
  /** The hint in the empty field. */
  placeholder?: string
  className?: string
  /** Space takes what is typed as Enter does, for commands and points. */
  spaceSubmits?: boolean
}

/** A field for typed points and distances, read by `parsePointInput`. */
export function PointInputField({ onSubmit, onCancel, label = 'Point or distance', placeholder = 'x,y  @dx,dy  @length<angle', className, spaceSubmits }: Props) {
  const [text, setText] = useState('')
  const [refused, setRefused] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = event.currentTarget.querySelector('input')
    const accepted = onSubmit(text)
    setRefused(!accepted)
    if (accepted) setText('')
    // Kept to be mended, and all selected, so that typing anew takes its place.
    else input?.select()
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    // A space that finishes a Korean syllable is the input method's.
    if (event.key === ' ' && spaceSubmits && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
      return
    }
    if (event.key !== 'Escape') return
    setText('')
    setRefused(false)
    onCancel?.()
  }

  return (
    <form className={className} onSubmit={submit}>
      <input
        aria-label={label}
        aria-invalid={refused}
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setRefused(false)
        }}
        onKeyDown={keyDown}
      />
    </form>
  )
}
