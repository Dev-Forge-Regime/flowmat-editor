import { useState } from 'react'
import type { InsertElement } from '../model/EditorElement'

const DEFAULT_BLOCK_LABELS = {
  blocks: 'Blocks',
  place: 'Block to place',
  scale: 'Scale',
  rotation: 'Rotation',
  'block-name': 'Block name',
  'make-block': 'Make block',
  explode: 'Explode',
  attribute: 'Attribute',
  value: 'Value',
  'add-attribute': 'Add attribute',
  remove: 'Remove',
}

export type BlockLabels = typeof DEFAULT_BLOCK_LABELS

export interface BlockChoice {
  id: string
  name: string
}

export interface BlockPanelProps {
  /** What can be placed: the document's blocks and the built-in symbols. */
  choices: readonly BlockChoice[]
  chosen: string
  onChoose: (id: string) => void
  scale: string
  rotation: string
  onScale: (value: string) => void
  onRotation: (value: string) => void
  /** Makes the selection into a block; absent while nothing is selected. */
  onMakeBlock?: (name: string) => void
  /** The one selected insert, for its attributes and to take it apart. */
  insert?: InsertElement
  onExplode: () => void
  onAttributes: (attributes: Record<string, string>) => void
  labels?: Partial<BlockLabels>
}

/** Choosing a block to place, making one from the selection, and a selected insert's attributes. */
export function BlockPanel(props: BlockPanelProps) {
  const { choices, chosen, onChoose, insert, onAttributes, onMakeBlock } = props
  const text = { ...DEFAULT_BLOCK_LABELS, ...props.labels }
  const [name, setName] = useState('')
  const [added, setAdded] = useState('')
  const attributes = insert?.attributes ?? {}

  function add() {
    const key = added.trim()
    if (!key || key in attributes) return
    onAttributes({ ...attributes, [key]: '' })
    setAdded('')
  }

  return (
    <fieldset className="flowmat-drafting-blocks">
      <legend>{text.blocks}</legend>
      <label>
        {text.place}{' '}
        <select value={chosen} onChange={(event) => onChoose(event.target.value)}>
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>{choice.name}</option>
          ))}
        </select>
      </label>
      <label>
        {text.scale} <input size={4} value={props.scale} onChange={(event) => props.onScale(event.target.value)} />
      </label>
      <label>
        {text.rotation} <input size={4} value={props.rotation} onChange={(event) => props.onRotation(event.target.value)} />
      </label>
      {onMakeBlock && (
        <div>
          <label>
            {text['block-name']} <input size={12} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => {
              onMakeBlock(name)
              setName('')
            }}
          >
            {text['make-block']}
          </button>
        </div>
      )}
      {insert && (
        <div>
          <button type="button" onClick={props.onExplode}>{text.explode}</button>
          {Object.entries(attributes).map(([key, value]) => (
            <div key={key}>
              <label>
                {key}{' '}
                <input
                  // Undo changes the value from outside, so the field is made anew for each value.
                  key={`${insert.id}:${value}`}
                  defaultValue={value}
                  aria-label={`${text.value}: ${key}`}
                  onBlur={(event) => event.target.value !== value && onAttributes({ ...attributes, [key]: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
              </label>
              <button
                type="button"
                aria-label={`${text.remove}: ${key}`}
                onClick={() => onAttributes(Object.fromEntries(Object.entries(attributes).filter(([other]) => other !== key)))}
              >
                {text.remove}
              </button>
            </div>
          ))}
          <label>
            {text.attribute}{' '}
            <input
              size={10}
              value={added}
              onChange={(event) => setAdded(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && add()}
            />
          </label>
          <button type="button" onClick={add}>{text['add-attribute']}</button>
        </div>
      )}
    </fieldset>
  )
}
