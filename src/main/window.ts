import { BrowserWindow, Menu, shell, type WebContents } from 'electron'
import { join } from 'node:path'

let mainWindow: BrowserWindow | null = null

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/** Navigation guards for every window (PLAN §17). */
export function applyNavigationGuards(wc: WebContents): void {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  wc.on('will-navigate', (e, url) => {
    if (!devUrl || !url.startsWith(devUrl)) e.preventDefault()
  })
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
}

/** The same page and the same preload for every window; `hash` picks the screen (#banner, #input-target). */
export const WINDOW_PREFERENCES = {
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true
} as const

export function loadRenderer(win: BrowserWindow, hash = ''): void {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

export function createMainWindow(): BrowserWindow {
  Menu.setApplicationMenu(null)
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#000000',
    title: 'OpenDeck',
    titleBarStyle: 'hidden',                                                  // our top bar is the title bar
    titleBarOverlay: { color: '#000000', symbolColor: '#ffffff', height: 47 }, // Windows draws its 3 buttons over it; 47, so the bar's 1 px line stays whole
    autoHideMenuBar: true,
    show: false,
    webPreferences: WINDOW_PREFERENCES
  })
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  applyNavigationGuards(win.webContents)
  win.once('ready-to-show', () => win.show())

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    // F12 toggles DevTools only when running against the dev server.
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools()
    })
  }
  loadRenderer(win)
  return win
}
