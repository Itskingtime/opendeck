import { desktopCapturer, screen, type Display } from 'electron'
import sharp from 'sharp'
import type { DisplayInfo, Rect } from '@shared/types'
import { shotGeometry, type ShotGeometry } from './mapping'

/** Every monitor with its size in DIPs (what the window system uses) and in real pixels (what the screen shows). */
export function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, i) => {
    const physical: Rect = screen.dipToScreenRect(null, d.bounds)
    const primary = d.id === primaryId
    return {
      id: d.id,
      label: `Display ${i + 1}${primary ? ' (primary)' : ''} ${physical.width}×${physical.height} @${Math.round(d.scaleFactor * 100)}%`,
      primary,
      scaleFactor: d.scaleFactor,
      dip: { ...d.bounds },
      physical
    }
  })
}

/** The chosen display if it still exists, else the primary one. */
export function pickDisplay(displayId: number | null): Display {
  return screen.getAllDisplays().find((x) => x.id === displayId) ?? screen.getPrimaryDisplay()
}

/** The chosen display and how its screenshot maps to real pixels. The AI's clicks are placed with this before the new screenshot is taken. */
export function displayGeometry(displayId: number | null, longSide: number): { display: Display; geometry: ShotGeometry } {
  const display = pickDisplay(displayId)
  return { display, geometry: shotGeometry(screen.dipToScreenRect(null, display.bounds), longSide) }
}

/** A JPEG of one display, scaled so its long side is at most `longSide`. */
export async function captureDisplay(displayId: number | null, longSide: number): Promise<{ jpeg: Buffer; geometry: ShotGeometry; display: Display }> {
  const d = pickDisplay(displayId)
  const phys = screen.dipToScreenRect(null, d.bounds)
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: phys.width, height: phys.height } })
  const all = screen.getAllDisplays()
  const idx = all.findIndex((x) => x.id === d.id)
  const src = sources.find((s) => s.display_id === String(d.id)) ?? (sources.length === all.length ? sources[idx] : sources[0])
  if (!src) throw new Error('NO_DISPLAY: Could not capture the screen.')
  const geometry = shotGeometry(phys, longSide)
  const jpeg = await sharp(src.thumbnail.toPNG()).resize(geometry.imgW, geometry.imgH, { fit: 'fill' }).jpeg({ quality: 80 }).toBuffer()
  return { jpeg, geometry, display: d }
}
