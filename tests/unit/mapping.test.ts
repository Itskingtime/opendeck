import { describe, expect, it } from 'vitest'
import { shotGeometry, toPhysical } from '../../src/main/control/mapping'

const full = { x: 0, y: 0, width: 1920, height: 1080 }

describe('shotGeometry', () => {
  it('shrinks a 1920x1080 display to 1280x720', () => {
    const g = shotGeometry(full, 1280)
    expect(g).toMatchObject({ imgW: 1280, imgH: 720, phys: full })
  })

  it('never scales a smaller display up', () => {
    expect(shotGeometry({ x: 0, y: 0, width: 1280, height: 720 }, 1280)).toMatchObject({ imgW: 1280, imgH: 720 })
    expect(shotGeometry({ x: 0, y: 0, width: 800, height: 600 }, 1280)).toMatchObject({ imgW: 800, imgH: 600 })
  })

  it('keeps the shape of a tall or ultra wide display', () => {
    expect(shotGeometry({ x: 0, y: 0, width: 3440, height: 1440 }, 1280)).toMatchObject({ imgW: 1280, imgH: 536 })
    expect(shotGeometry({ x: 0, y: 0, width: 1080, height: 1920 }, 1280)).toMatchObject({ imgW: 720, imgH: 1280 })
  })
})

describe('toPhysical', () => {
  const g = shotGeometry(full, 1280)

  it('maps picture pixels to screen pixels', () => {
    expect(toPhysical(640, 360, g, 'pixels')).toEqual({ x: 960, y: 540 })
    expect(toPhysical(0, 0, g, 'pixels')).toEqual({ x: 0, y: 0 })
  })

  it('a monitor left of the primary one gives negative screen coordinates', () => {
    const left = shotGeometry({ x: -2560, y: 0, width: 2560, height: 1440 }, 1280)
    expect(toPhysical(0, 0, left, 'pixels')).toEqual({ x: -2560, y: 0 })
    expect(toPhysical(1279, 719, left, 'pixels')).toEqual({ x: -2, y: 1438 })
  })

  it('a monitor above the primary one gives negative y', () => {
    const above = shotGeometry({ x: 0, y: -1080, width: 1920, height: 1080 }, 1280)
    expect(toPhysical(640, 360, above, 'pixels')).toEqual({ x: 960, y: -540 })
  })

  it('0-1000 mode counts across the width and the height of the picture', () => {
    expect(toPhysical(500, 500, g, 'norm1000')).toEqual({ x: 960, y: 540 })
    expect(toPhysical(0, 0, g, 'norm1000')).toEqual({ x: 0, y: 0 })
    expect(toPhysical(1000, 1000, g, 'norm1000')).toEqual({ x: 1919, y: 1079 })
  })

  it('points outside the picture are moved to its edge', () => {
    const p = toPhysical(-50, 99999, g, 'pixels')
    expect(p.x).toBe(0)
    expect(p.y).toBeGreaterThanOrEqual(1078)
    expect(p.y).toBeLessThanOrEqual(1079)
    const q = toPhysical(5000, -3, g, 'pixels')
    expect(q.x).toBeGreaterThanOrEqual(1918)
    expect(q.x).toBeLessThanOrEqual(1919)
    expect(q.y).toBe(0)
  })

  it('a display that is already small enough keeps its own pixels', () => {
    const small = shotGeometry({ x: 100, y: 50, width: 1280, height: 720 }, 1280)
    expect(small).toMatchObject({ imgW: 1280, imgH: 720 })
    expect(toPhysical(10, 20, small, 'pixels')).toEqual({ x: 110, y: 70 })
  })
})
