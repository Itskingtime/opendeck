import { app, nativeTheme, safeStorage } from 'electron'
import { join } from 'node:path'
import { registerDebugIpc } from './debug'
import { getModelCaps } from './deepseek/models'
import { getEnvConfig, loadEnv, setSavedKeys } from './env'
import { emitRunEvent, setMainWindow } from './events'
import { registerIpc } from './ipc'
import { log } from './log'
import { APP_ROOT, DATA_DIR, dataPath, initPaths } from './paths'
import { mcpManager } from './mcp/manager'
import { initCatalog } from './openrouter/catalog'
import { handleDsdProtocol, registerDsdScheme } from './protocol'
import { JsonChatStore } from './storage/chats'
import { KeyStore } from './storage/keys'
import { ModelStats } from './storage/modelStats'
import { ProjectStore } from './storage/projects'
import { SettingsStore } from './storage/settings'
import { ptyManager } from './terminal/ptyManager'
import { createMainWindow, getMainWindow } from './window'

// The installed app keeps its data in %APPDATA%\OpenDeck, a run from source in <project>\data (OD §3.2).
initPaths(app.getAppPath(), app.isPackaged ? join(app.getPath('appData'), 'OpenDeck') : undefined)
app.setPath('userData', join(DATA_DIR, 'electron'))
app.setAppUserModelId('OpenDeck.App')
nativeTheme.themeSource = 'dark'

// One instance per data folder, so two processes never write the same JSON files.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = getMainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  registerDsdScheme()                                  // must happen before the app is ready
  void app.whenReady().then(async () => {
    handleDsdProtocol()
    loadEnv(APP_ROOT, { readFile: !app.isPackaged })             // only a run from source reads .env
    // Keys saved in the app are encrypted with the Windows account (safeStorage, OD §5.3).
    const keyStore = new KeyStore(dataPath('keys.json'), {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (s) => safeStorage.encryptString(s).toString('base64'),
      decrypt: (b) => safeStorage.decryptString(Buffer.from(b, 'base64'))
    })
    const loadedKeys = keyStore.load()
    setSavedKeys(loadedKeys)
    const settings = new SettingsStore()
    await settings.load()
    initCatalog(DATA_DIR, { pricing: () => settings.get().pricing, deepseekCaps: getModelCaps })
    const chats = new JsonChatStore(() => ({
      model: settings.get().defaultModel || getEnvConfig().defaultModel,
      thinking: settings.get().defaultThinking
    }))
    await chats.init()
    chats.onChange = (entry) => emitRunEvent({ type: 'chat_updated', chatId: entry.id, entry })   // sidebar refresh
    const projects = new ProjectStore(chats)
    await projects.load()
    const stats = new ModelStats()
    await stats.load()
    registerIpc({ chats, settings, projects, stats }, { store: keyStore, unreadable: loadedKeys.unreadable })
    registerDebugIpc({ settings, keyStore })
    setMainWindow(createMainWindow())
    void mcpManager.start().catch((e: Error) => log.warn('MCP could not start:', e.message))      // in the background, after the window is up
  })
  app.on('window-all-closed', () => app.quit())

  // Before quitting, stop every terminal (and what it started) so nothing keeps running without a window.
  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    const quit = (): void => app.quit()
    void Promise.race([Promise.all([ptyManager.killAll(), mcpManager.close()]), new Promise<void>((resolve) => setTimeout(resolve, 3000))]).then(quit, quit)
  })
}
