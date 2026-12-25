import { useState } from 'react'
import type { AttributeDefinition } from '../model/Block'
import type { InsertElement } from '../model/EditorElement'

const DEFAULT_BLOCK_LABELS = {
  blocks: 'Blocks',
  place: 'Block to place',
  scale: 'Scale',
  rotation: 'Rotation',
  'block-name': 'Block name',
  'make-block': 'Make block',
  explode: 'Explode',
  'edit-block': 'Edit block',
  attribute: 'Attribute',
  value: 'Value',
  'add-attribute': 'Add attribute',
  remove: 'Remove',
  'define-attribute': 'Define an attribute of this block',
  tag: 'Tag',
  prompt: 'Prompt',
  default: 'Default',
  'shown-attribute': 'Shown',
  'place-attribute': 'Place its text',
  'remove-definition': 'Remove from block',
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
  /** Opens the selected insert's block to be edited. Left out, it cannot be. */
  onEditBlock?: () => void
  onAttributes: (attributes: Record<string, string>) => void
  labels?: Partial<BlockLabels>
  /** The attribute definitions of the selected insert's block. */
  definitions?: readonly AttributeDefinition[]
  /** A new definition, whose place is still to be picked. Left out, none can be defined. */
  onDefine?: (definition: Pick<AttributeDefinition, 'tag' | 'prompt' | 'default' | 'visible'>) => void
  onRemoveDefinition?: (tag: string) => void
}

/** Choosing a block to place, making one from the selection, and a selected insert's attributes. */
export function BlockPanel(props: BlockPanelProps) {
  const { choices, chosen, onChoose, insert, onAttributes, onMakeBlock, definitions = [], onDefine, onRemoveDefinition } = props
  const [defining, setDefining] = useState({ tag: '', prompt: '', default: '', visible: true })
  const text = { ...DEFAULT_BLOCK_LABELS, ...props.labels }
  const [name, setName] = useState('')
  const [added, setAdded] = useState('')
  const attributes = insert?.attributes ?? {}
  // What the block asks for, then what this insert has besides.
  const fields = [...new Set([...definitions.map((definition) => definition.tag), ...Object.keys(attributes)])]

  function define() {
    const tag = defining.tag.trim()
    if (!tag || definitions.some((definition) => definition.tag === tag)) return
    onDefine?.({
      tag,
      ...(defining.prompt ? { prompt: defining.prompt } : null),
      ...(defining.default ? { default: defining.default } : null),
      visible: defining.visible,
    })
    setDefining({ tag: '', prompt: '', default: '', visible: true })
  }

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
          {props.onEditBlock && <button type="button" onClick={props.onEditBlock}>{text['edit-block']}</button>}
          {fields.map((key) => {
            const definition = definitions.find((each) => each.tag === key)
            const value = attributes[key] ?? definition?.default ?? ''
            return (
              <div key={key}>
                <label>
                  {definition?.prompt ?? key}{' '}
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
                {key in attributes && (
                  <button
                    type="button"
                    aria-label={`${text.remove}: ${key}`}
                    onClick={() => onAttributes(Object.fromEntries(Object.entries(attributes).filter(([other]) => other !== key)))}
                  >
                    {text.remove}
                  </button>
                )}
                {definition && onRemoveDefinition && (
                  <button type="button" aria-label={`${text['remove-definition']}: ${key}`} onClick={() => onRemoveDefinition(key)}>
                    {text['remove-definition']}
                  </button>
                )}
              </div>
            )
          })}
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
          {onDefine && (
            <div role="group" aria-label={text['define-attribute']}>
              <span>{text['define-attribute']}</span>
              {(['tag', 'prompt', 'default'] as const).map((field) => (
                <label key={field}>
                  {text[field]}{' '}
                  <input size={8} value={defining[field]} onChange={(event) => setDefining({ ...defining, [field]: event.target.value })} />
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={defining.visible}
                  onChange={(event) => setDefining({ ...defining, visible: event.target.checked })}
                />
                {text['shown-attribute']}
              </label>
              <button type="button" onClick={define} disabled={!defining.tag.trim()}>{text['place-attribute']}</button>
            </div>
          )}
        </div>
      )}
    </fieldset>
  )
}
