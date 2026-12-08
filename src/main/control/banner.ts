import { BrowserWindow } from 'electron'
import type { ControlStatus } from '@shared/events'
import { applyNavigationGuards, loadRenderer, WINDOW_PREFERENCES } from '../window'
import { pickDisplay } from './capture'

const WIDTH = 560
const HEIGHT = 52
let banner: BrowserWindow | null = null

export function getBanner(): BrowserWindow | null {
  return banner && !banner.isDestroyed() ? banner : null
}

/**
 * The red bar at the top of the screen while the AI controls the PC (PLAN §15.5): always on top, never takes the keyboard focus
 * (so the app being controlled keeps it), and kept out of screenshots by content protection (U8).
 */
export async function showBanner(displayId: number | null, first: ControlStatus): Promise<void> {
  closeBanner()
  const d = pickDisplay(displayId)
  const win = new BrowserWindow({
    width: WIDTH, height: HEIGHT, x: Math.round(d.bounds.x + (d.bounds.width - WIDTH) / 2), y: d.bounds.y + 8,
    frame: false, thickFrame: false, resizable: false, movable: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false,
    backgroundColor: '#b42318', title: 'OpenDeck Control', webPreferences: WINDOW_PREFERENCES
  })
  banner = win
  win.on('page-title-updated', (e) => e.preventDefault())                   // the title stays "OpenDeck Control"
  win.on('closed', () => {
    if (banner === win) banner = null
  })
  applyNavigationGuards(win.webContents)
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setContentProtection(true)
  loadRenderer(win, 'banner')
  await new Promise<void>((resolve) => {
    win.once('ready-to-show', () => resolve())
    setTimeout(resolve, 3000)                                                  // never wait for the bar longer than this
  })
  if (win.isDestroyed()) return
  win.showInactive()
  // The page may not be listening yet at this moment: say it again a little later.
  sendBannerStatus(first)
  setTimeout(() => sendBannerStatus(first), 400)
}

export function sendBannerStatus(status: ControlStatus): void {
  const win = getBanner()
  if (win && !win.webContents.isDestroyed()) win.webContents.send('control:status', status)
}

/** Closes the bar at once (destroyed, so it is gone before the run is reported as finished). */
export function closeBanner(): void {
  const win = getBanner()
  banner = null
  if (win) win.destroy()
}

/** For U8: the bar is made invisible for the moment of a screenshot. */
export function setBannerOpacity(opacity: number): void {
  getBanner()?.setOpacity(opacity)
}
