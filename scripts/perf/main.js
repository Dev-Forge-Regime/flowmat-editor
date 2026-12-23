import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { fitCamera, toSvgFragment } from '../../dist/index.js'
import { DraftingEditor } from '../../dist/react/index.js'
import { buildDocument } from './scene.js'

const built = buildDocument()
const { bounds } = toSvgFragment(built.elements, { blocks: built.blocks })
const whole = { ...built, camera: fitCamera(bounds, 1600, 800) }

function App() {
  const [document, setDocument] = useState(whole)
  return h('div', { style: { width: 1600, height: 900 } }, h(DraftingEditor, { document, onChange: setDocument, width: 1600, height: 800 }))
}
window.started = performance.now()
createRoot(window.document.getElementById('root')).render(h(App))
