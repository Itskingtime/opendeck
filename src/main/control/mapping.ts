import type { Rect } from '@shared/types'

// Pure maths for the screenshots the model sees (PLAN §15.2). No electron import.
export interface ShotGeometry { phys: Rect; imgW: number; imgH: number }

/** The screenshot size for a display: the long side is at most `longSide`; a smaller display is never scaled up. */
export function shotGeometry(phys: Rect, longSide: number): ShotGeometry {
  const s = Math.min(1, longSide / Math.max(phys.width, phys.height))
  return { phys, imgW: Math.round(phys.width * s), imgH: Math.round(phys.height * s) }
}

export type CoordMode = 'pixels' | 'norm1000'

/**
 * Where a point of the screenshot is on the real screen. `x` and `y` are pixels of the screenshot (`pixels`) or numbers from 0 to 1000
 * across its width and height (`norm1000`). Points outside the picture are moved to its edge. The result is in physical pixels, and
 * negative for a monitor left of or above the primary one.
 */
export function toPhysical(x: number, y: number, g: ShotGeometry, mode: CoordMode): { x: number; y: number } {
  let ix = mode === 'norm1000' ? (x / 1000) * g.imgW : x
  let iy = mode === 'norm1000' ? (y / 1000) * g.imgH : y
  ix = Math.min(Math.max(ix, 0), g.imgW - 1)
  iy = Math.min(Math.max(iy, 0), g.imgH - 1)
  return { x: g.phys.x + Math.round((ix * g.phys.width) / g.imgW), y: g.phys.y + Math.round((iy * g.phys.height) / g.imgH) }
}
