import { BrowserWindow, ipcMain, screen } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import type { KeyName } from '@shared/types'
import { workingFolderOf } from './agent/context'
import { getModelCaps } from './deepseek/models'
import { getEnvConfig } from './env'
import { extractText } from './files/extract'
import { applySavedKeys } from './ipc'
import { ensureCatalog } from './openrouter/catalog'
import { APP_ROOT } from './paths'
import { providerOf } from './providers'
import { appendActivity } from './storage/activity'
import type { KeyStore } from './storage/keys'
import type { SettingsStore } from './storage/settings'
import { putPreview } from './protocol'
import { executeTool } from './tools/registry'
import { getMainWindow } from './window'
import { applyNavigationGuards, loadRenderer, WINDOW_PREFERENCES } from './window'

function attempt(load: () => unknown): string {
  try {
    load()
    return 'ok'
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

/** Test-only IPC. Registers nothing unless DSD_DEBUG_TOOLS=1. */
export function registerDebugIpc(deps: { settings: SettingsStore; keyStore: KeyStore }): void {
  if (process.env.DSD_DEBUG_TOOLS !== '1') return

  // Saves the keys of a .env file the way the app would, so a key never passes through the test process (OD §5.5).
  ipcMain.handle('debug:saveKeysFromEnv', async () => {
    const vars = parseEnv(readFileSync(process.env.DSD_TEST_ENV_FILE || join(APP_ROOT, '.env'), 'utf8'))
    const saved: KeyName[] = []
    for (const [name, value] of [['openrouter', vars.OPENROUTER_API_KEY], ['deepseek', vars.DEEPSEEK_API_KEY]] as const) {
      const key = value?.trim()
      if (!key) continue
      await deps.keyStore.set(name, key)
      saved.push(name)
    }
    applySavedKeys(deps.keyStore)
    return { saved }                                  // names only
  })

  ipcMain.handle('debug:nativeCheck', () => ({
    pty: attempt(() => require('node-pty')),
    koffi: attempt(() => require('koffi').load('user32.dll')),
    sharp: attempt(() => require('sharp'))
  }))

  // Shows this page in the preview panel of the main window (the panel listens for the browser event below).
  ipcMain.handle('debug:openPreview', async (_e, req: { html: string }) => {
    const win = getMainWindow()
    if (!win) throw new Error('There is no window.')
    await win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('dsd-open-preview', { detail: ${JSON.stringify(req.html)} }))`)
    return { ok: true as const }
  })

  // A test window with fixed controls (a text box, a button, a scroll box, a drag area) that counts what the computer tool does to it.
  let target: BrowserWindow | null = null
  ipcMain.handle('debug:openInputTarget', async () => {
    if (target && !target.isDestroyed()) target.close()
    const area = screen.getPrimaryDisplay().workArea
    const win = new BrowserWindow({
      x: area.x + 100, y: area.y + 100, width: 700, height: 500, frame: false, thickFrame: false, resizable: false,
      alwaysOnTop: true, show: false, backgroundColor: '#ffffff', title: 'Input target', webPreferences: WINDOW_PREFERENCES
    })
    target = win
    win.on('page-title-updated', (e) => e.preventDefault())          // the title stays "Input target", so a test can find the window
    applyNavigationGuards(win.webContents)
    loadRenderer(win, 'input-target')
    await new Promise<void>((resolve) => win.once('ready-to-show', () => resolve()))
    win.show()
    win.focus()
    await win.webContents.executeJavaScript('new Promise((r) => { const t = () => (window.__dsdState ? r(true) : setTimeout(t, 20)); t() })')
    return { bounds: win.getBounds() }
  })
  ipcMain.handle('debug:readInputTarget', async () => {
    if (!target || target.isDestroyed()) throw new Error('The input target is not open.')
    return target.webContents.executeJavaScript('window.__dsdState')
  })

  // Runs one tool the way the loop would, in the default working folder, and writes it to the activity log.
  ipcMain.handle('debug:runTool', async (_e, req: { name: string; args: unknown; chatId?: string }) => {
    const settings = deps.settings.get()
    const started = Date.now()
    const model = getEnvConfig().defaultModel
    if (providerOf(model) === 'openrouter') await ensureCatalog()          // as the loop does: the real abilities, not the guess made before the list is loaded
    const result = await executeTool(req.name, req.args, {
      chatId: req.chatId ?? 'debug',
      runId: 'debug',
      mode: req.name === 'computer' ? 'control' : 'chat',          // the computer tool runs as in Take control, with no banner
      control: req.name === 'computer' ? { reportStep: () => {} } : undefined,
      workingFolder: workingFolderOf(settings, null),
      signal: new AbortController().signal,
      settings,
      vision: getModelCaps(model).vision,
      extractText
    })
    await appendActivity({
      ts: new Date().toISOString(), chatId: req.chatId ?? 'debug', runId: 'debug', tool: req.name,
      args: JSON.stringify(req.args ?? {}), ok: !result.isError, durationMs: Date.now() - started, result: result.content
    })
    return { content: result.content, images: result.images, isError: result.isError }
  })
}
