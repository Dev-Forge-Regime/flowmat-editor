import { useState, type FormEvent, type KeyboardEvent } from 'react'

interface Props {
  /** Takes the typed text; false marks it as not understood and keeps it for correction. */
  onSubmit: (text: string) => boolean
  /** Escape. */
  onCancel?: () => void
  label?: string
  className?: string
}

/** A field for typed points and distances, read by `parsePointInput`. */
export function PointInputField({ onSubmit, onCancel, label = 'Point or distance', className }: Props) {
  const [text, setText] = useState('')
  const [refused, setRefused] = useState(false)

  function submit(event: FormEvent) {
    event.preventDefault()
    const accepted = onSubmit(text)
    setRefused(!accepted)
    if (accepted) setText('')
  }

  function keyDown(event: KeyboardEvent) {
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
        placeholder="x,y  @dx,dy  @length<angle"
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
