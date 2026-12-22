import { describe, expect, it } from 'vitest'
import { canvasToScreenPoint, fitCamera, MAX_ZOOM, pinchCamera, screenToCanvasPoint } from './Camera'

describe('fitCamera', () => {
  it('centres the box and fills the tighter direction', () => {
    const camera = fitCamera({ x: 100, y: 200, width: 400, height: 100 }, 1000, 800, 100)
    expect(camera.zoom).toBe(2)
    expect(canvasToScreenPoint({ x: 300, y: 250 }, camera)).toEqual({ x: 500, y: 400 })
  })

  it('copes with a flat box, a point and a very large drawing', () => {
    expect(fitCamera({ x: 0, y: 5, width: 100, height: 0 }, 300, 300, 50).zoom).toBe(2)
    expect(fitCamera({ x: 7, y: 7, width: 0, height: 0 }, 300, 300).zoom).toBe(1)
    expect(fitCamera({ x: 0, y: 0, width: 60000, height: 30000 }, 1200, 800).zoom).toBeCloseTo(0.01893, 4)
    expect(fitCamera({ x: 0, y: 0, width: 1e-9, height: 1e-9 }, 300, 300).zoom).toBe(MAX_ZOOM)
  })
})

describe('pinchCamera', () => {
  const camera = { x: 10, y: 20, zoom: 1 }

  it('keeps what was between the fingers between them', () => {
    const next = pinchCamera(camera, [{ x: 100, y: 100 }, { x: 200, y: 100 }], [{ x: 100, y: 300 }, { x: 300, y: 300 }])
    expect(next.zoom).toBe(2)
    expect(canvasToScreenPoint(screenToCanvasPoint({ x: 150, y: 100 }, camera), next)).toEqual({ x: 200, y: 300 })
  })

  it('only pans when the fingers have no spread', () => {
    const at = { x: 5, y: 5 }
    expect(pinchCamera(camera, [at, at], [{ x: 8, y: 9 }, { x: 8, y: 9 }])).toEqual({ x: 13, y: 24, zoom: 1 })
  })
})
