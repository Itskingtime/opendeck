import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { app, dialog, ipcMain, shell } from 'electron'
import type { DeepPartial } from '@shared/api'
import type { Settings } from '@shared/settings'
import type { Chat, FileRef, ImageRef, KeyName, KeysStatus, Owner, PlanDecision, QuestionAnswer, RunMode, ShellKind, TermInfo, ThinkingLevel, UserMessage } from '@shared/types'
import { runAgent, type LoopDeps } from './agent/loop'
import { registry, type ActiveRun } from './agent/runs'
import { listDisplays } from './control/capture'
import { readControlLog } from './control/session'
import { toOneLine } from './deepseek/errors'
import { getModelCaps, listModels, resetModelCache } from './deepseek/models'
import { getDeepSeekKey, getEnvConfig, getEnvStatus, getOpenRouterKey, loadEnv, retireKey, setSavedKeys } from './env'
import { emitRunEvent, sendToWindow } from './events'
import { exportChatMarkdown } from './export/markdown'
import { addPageImages, ingestFile } from './files/ingest'
import { ingestImage } from './images/process'
import { checkKey } from './keyCheck'
import { log } from './log'
import { APP_ROOT, DATA_DIR } from './paths'
import { mcpManager } from './mcp/manager'
import { ensureCatalog, getCatalog, getCredits, getEndpoints, getRanking, resetCatalogCache } from './openrouter/catalog'
import { providerOf } from './providers'
import { listActivity } from './storage/activity'
import { captureHidingWindow } from './tools/screenshot'
import { truncateChat } from './storage/chats'
import type { KeyStore, LoadedKeys } from './storage/keys'
import { ptyManager } from './terminal/ptyManager'
import { listShells } from './terminal/shells'
import { putPreview } from './protocol'
import { getMainWindow } from './window'

const isFolder = (p: string | undefined): p is string => {
  try {
    return !!p && existsSync(p) && statSync(p).isDirectory()
  } catch {
    return false
  }
}
/** The first folder that exists: what was asked for, the default working folder, then the home folder. */
export function startFolder(...candidates: (string | undefined)[]): string {
  return candidates.find(isFolder) ?? homedir()
}

/** After keys.json changed: use what it holds now, and forget what was fetched with the old keys. */
export function applySavedKeys(store: KeyStore): LoadedKeys {
  const loaded = store.load()
  setSavedKeys(loaded)
  resetCatalogCache()
  resetModelCache()
  return loaded
}

/** Every request/response channel of PLAN §7 that exists so far. A handler that throws sends the renderer a one-line error. */
export function registerIpc(deps: LoopDeps, saved: { store: KeyStore; unreadable: KeyName[] }): void {
  const handle = <A, R>(channel: string, fn: (arg: A) => Promise<R> | R): void => {
    ipcMain.handle(channel, async (_event, arg: A) => {
      try {
        return await fn(arg)
      } catch (e) {
        throw new Error(toOneLine(e))
      }
    })
  }

  handle('chats:list', () => deps.chats.list())
  handle('chats:get', ({ chatId }: { chatId: string }) => deps.chats.get(chatId))
  handle('chats:rename', ({ chatId, title }: { chatId: string; title: string }) => deps.chats.rename(chatId, title))
  handle('chats:pin', ({ chatId, pinned }: { chatId: string; pinned: boolean }) => deps.chats.pin(chatId, pinned))
  handle('chats:search', ({ query }: { query: string }) => deps.chats.search(query))
  handle('chats:export', async ({ chatId, targetFile }: { chatId: string; targetFile?: string }) =>
    exportChatMarkdown(await deps.chats.get(chatId), targetFile))
  handle('chats:delete', async ({ chatId }: { chatId: string }) => {
    if (registry.byChat(chatId)) throw new Error('Stop the reply before deleting this chat.')
    await deps.chats.remove(chatId)
    return { ok: true as const }
  })
  handle('chats:create', ({ projectId }: { projectId: string | null }) => deps.chats.create(projectId))
  handle('chats:setOptions', ({ chatId, ...o }: { chatId: string; model?: string; thinking?: ThinkingLevel; projectId?: string | null }) =>
    deps.chats.setOptions(chatId, o))

  /** Starts the loop without waiting for it: the reply streams to the window as events. */
  const launch = (run: ActiveRun, chat: Chat): void => {
    void runAgent(deps, run, chat).catch((e) => log.error('Run failed:', toOneLine(e)))
  }
  /** Adds the user's message to the chat and tells the window about it. */
  const appendUser = (run: ActiveRun, chat: Chat, text: string, images: ImageRef[], files: FileRef[]): UserMessage => {
    const user: UserMessage = {
      role: 'user', id: randomUUID(), createdAt: new Date().toISOString(), runId: run.runId, text, images, files, meta: 'normal'
    }
    chat.messages.push(user)
    chat.updatedAt = user.createdAt
    emitRunEvent({ type: 'message_created', runId: run.runId, chatId: chat.id, message: user })
    return user
  }

  handle('run:send', async (req: { chatId: string; text: string; images: ImageRef[]; files: FileRef[]; mode: RunMode }) => {
    const text = req.text.trim()
    if (!text && req.images.length === 0 && req.files.length === 0) throw new Error('Type a message first.')
    const chat = await deps.chats.get(req.chatId)
    if (req.mode === 'control') {
      if (providerOf(chat.model) === 'openrouter') await ensureCatalog()           // real abilities, not the guess made before the list is loaded
      const caps = getModelCaps(chat.model)
      if (!caps.vision) throw new Error('Needs a model that can read images.')
      if (!caps.tools) throw new Error('Needs a model that can use tools.')
    }
    const run = registry.start(chat.id, req.mode)           // throws if a reply is already running in this chat
    try {
      const user = appendUser(run, chat, text, req.images, req.files)
      await deps.chats.save(chat)
      launch(run, chat)
      return { runId: run.runId, userMessageId: user.id }
    } catch (e) {
      registry.end(run.runId)
      throw e
    }
  })

  // Regenerate: drop everything after the last user message and answer it again.
  handle('run:regenerate', async ({ chatId }: { chatId: string }) => {
    const chat = await deps.chats.get(chatId)
    const run = registry.start(chat.id, 'chat')
    try {
      const at = chat.messages.map((m) => m.role === 'user' && m.meta === 'normal').lastIndexOf(true)
      if (at < 0) throw new Error('There is no message to answer yet.')
      truncateChat(chat, at)
      emitRunEvent({ type: 'messages_truncated', chatId: chat.id, keepThroughIndex: at })
      chat.updatedAt = new Date().toISOString()
      await deps.chats.save(chat)
      launch(run, chat)
      return { runId: run.runId }
    } catch (e) {
      registry.end(run.runId)
      throw e
    }
  })

  // Edit and resend: drop that user message and everything after it, then send the new text.
  handle('run:editResend', async (req: { chatId: string; userMessageId: string; text: string; images: ImageRef[]; files: FileRef[] }) => {
    const text = req.text.trim()
    if (!text && req.images.length === 0 && req.files.length === 0) throw new Error('Type a message first.')
    const chat = await deps.chats.get(req.chatId)
    const run = registry.start(chat.id, 'chat')
    try {
      const at = chat.messages.findIndex((m) => m.id === req.userMessageId && m.role === 'user')
      if (at < 0) throw new Error('That message no longer exists.')
      truncateChat(chat, at - 1)
      emitRunEvent({ type: 'messages_truncated', chatId: chat.id, keepThroughIndex: at - 1 })
      const user = appendUser(run, chat, text, req.images, req.files)
      await deps.chats.save(chat)
      launch(run, chat)
      return { runId: run.runId, userMessageId: user.id }
    } catch (e) {
      registry.end(run.runId)
      throw e
    }
  })
  handle('run:stop', ({ runId }: { runId: string }) => {
    registry.stop(runId)
    return { ok: true as const }
  })
  // The answers to an ask_user card and the decision on a plan: both wake up the loop that is waiting for them.
  handle('run:answer', ({ runId, toolCallId, answers }: { runId: string; toolCallId: string; answers: QuestionAnswer[] }) => {
    const valid = Array.isArray(answers) && answers.every((a) =>
      a && typeof a.id === 'string' && typeof a.question === 'string' && Array.isArray(a.selected) && a.selected.every((s) => typeof s === 'string') &&
      (a.other === null || typeof a.other === 'string'))
    if (!valid) throw new Error('The answers are not in the expected form.')
    registry.resolve(runId, toolCallId, answers)
    return { ok: true as const }
  })
  handle('run:reviewPlan', ({ runId, toolCallId, decision }: { runId: string; toolCallId: string; decision: PlanDecision }) => {
    const valid = decision && (decision.approved === true || (decision.approved === false && typeof decision.feedback === 'string'))
    if (!valid) throw new Error('The decision is not in the expected form.')
    registry.resolve(runId, toolCallId, decision)
    return { ok: true as const }
  })

  handle('images:ingest', (req: { ownerId: string; name: string; bytes: Uint8Array }) =>
    ingestImage(req.ownerId, req.name, Buffer.from(req.bytes), deps.settings.get().images))
  // The window hides first so it is not in the picture; it always comes back, also when the capture fails.
  handle('images:captureScreen', async (req: { ownerId: string; displayId: number | null }) => {
    const settings = deps.settings.get()
    const { jpeg } = await captureHidingWindow(req.displayId ?? settings.control.displayId, settings.images.maxLongSide)
    return ingestImage(req.ownerId, 'screenshot.jpg', jpeg, settings.images)
  })
  handle('control:displays', () => listDisplays())
  handle('control:log', ({ runId }: { runId: string }) => readControlLog(runId))

  // A file attached to a project belongs to the project from then on.
  handle('files:ingest', async (req: { owner: Owner; name: string; bytes: Uint8Array }) => {
    if (req.owner.kind === 'project' && !deps.projects.get(req.owner.id)) throw new Error('That project no longer exists.')
    const ref = await ingestFile(req.owner, req.name, Buffer.from(req.bytes))
    if (req.owner.kind === 'project') await deps.projects.addFile(req.owner.id, ref)
    return ref
  })
  handle('files:addPageImages', async (req: { owner: Owner; fileId: string; pages: Uint8Array[] }) => {
    const ref = await addPageImages(req.owner, req.fileId, req.pages.map((p) => Buffer.from(p)), deps.settings.get().images)
    if (req.owner.kind === 'project') await deps.projects.addFile(req.owner.id, ref)
    return ref
  })

  handle('projects:list', () => deps.projects.list())
  handle('projects:create', ({ name }: { name: string }) => deps.projects.create(name))
  handle('projects:update', ({ id, ...patch }: { id: string; name?: string; instructions?: string; workingFolder?: string | null }) => deps.projects.update(id, patch))
  handle('projects:delete', async ({ id }: { id: string }) => {
    await deps.projects.remove(id)
    return { ok: true as const }
  })
  handle('projects:removeFile', ({ id, fileId }: { id: string; fileId: string }) => deps.projects.removeFile(id, fileId))

  handle('app:pickFolder', async () => {
    const win = getMainWindow()
    const options = { properties: ['openDirectory' as const, 'createDirectory' as const] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })
  // Only the data folder and the working folders of projects can be opened from the window.
  handle('app:openPath', async ({ path }: { path: string }) => {
    const abs = resolve(path)
    const within = (root: string): boolean => {
      const a = abs.toLowerCase()
      const r = resolve(root).toLowerCase()
      return a === r || a.startsWith(r + sep)
    }
    const allowed = [DATA_DIR, ...deps.projects.list().flatMap((p) => (p.workingFolder ? [p.workingFolder] : []))]
    if (!allowed.some(within)) throw new Error('That folder cannot be opened from here.')
    const problem = await shell.openPath(abs)
    if (problem) throw new Error(problem)
    return { ok: true as const }
  })

  handle('activity:list', ({ limit }: { limit: number }) => listActivity(limit))

  // Terminals (PLAN §14): the manager's events go to the window as they come; tabs for the AI's commands arrive the same way.
  ptyManager.on('data', (termId: string, data: string) => sendToWindow('term:data', { termId, data }))
  ptyManager.on('exit', (termId: string, exitCode: number | null) => sendToWindow('term:exit', { termId, exitCode }))
  ptyManager.on('created', (info: TermInfo) => sendToWindow('term:created', info))
  handle('term:create', ({ shell, cwd }: { shell?: ShellKind; cwd?: string }) => {
    const s = deps.settings.get()
    return ptyManager.create({
      kind: 'user', shell: shell ?? s.terminal.defaultShell, cwd: startFolder(cwd, s.defaultWorkingFolder),
      shellOptions: { gitBashPath: s.terminal.gitBashPath }
    })
  })
  ipcMain.on('term:input', (_e, termId: string, data: string) => ptyManager.write(termId, data))
  ipcMain.on('term:resize', (_e, termId: string, cols: number, rows: number) => ptyManager.resize(termId, cols, rows))
  handle('term:kill', async ({ termId }: { termId: string }) => {              // the tab was closed: stop it and forget it
    await ptyManager.remove(termId)
    return { ok: true as const }
  })
  handle('term:list', () => ptyManager.list())
  handle('term:snapshot', ({ termId }: { termId: string }) => ptyManager.snapshot(termId))
  handle('term:shells', () => listShells({ gitBashPath: deps.settings.get().terminal.gitBashPath }))

  handle('settings:get', () => deps.settings.get())
  handle('settings:update', async (patch: DeepPartial<Settings>) => {
    const settings = deps.settings.update(patch)
    await deps.settings.flush()           // saved before the renderer hears back
    return settings
  })

  // Preview panel: HTML pages are kept in memory and shown from dsd-preview://; Save… writes the source where the user chooses.
  handle('preview:put', ({ html }: { html: string }) => putPreview(html))
  handle('preview:save', async ({ suggestedName, content }: { suggestedName: string; content: string }) => {
    const win = getMainWindow()
    const clean = Array.from(suggestedName).map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/|?*'.includes(ch) || ch === String.fromCharCode(92) ? '_' : ch)).join('')   // a safe file name
    const options = { defaultPath: join(app.getPath('documents'), clean) }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, content, 'utf8')
    return { file: result.filePath }
  })

  handle('mcp:status', () => mcpManager.status())
  handle('mcp:reload', () => mcpManager.reload())
  handle('mcp:openConfig', async () => {
    const problem = await shell.openPath(await mcpManager.ensureConfig())
    if (problem) throw new Error(problem)
    return { ok: true as const }
  })

  handle('env:status', () => getEnvStatus())
  handle('env:reload', () => {
    loadEnv(APP_ROOT, { readFile: !app.isPackaged })
    resetCatalogCache()
    resetModelCache()
    return getEnvStatus()
  })

  // Keys (OD §5.5). The window only ever learns where a key comes from, never the key itself.
  let unreadable = saved.unreadable
  const keysStatus = (): KeysStatus => ({
    ...getEnvStatus().keySource,
    canSave: saved.store.canSave(),
    unreadable,
    fromSource: !app.isPackaged,
    setupDisabled: process.env.DSD_TEST_NO_SETUP === '1'      // tests only
  })
  const knownName = (name: unknown): KeyName => {
    if (name !== 'openrouter' && name !== 'deepseek') throw new Error('Unknown key.')
    return name
  }
  const inUse = (name: KeyName): string | null => (name === 'openrouter' ? getOpenRouterKey() : getDeepSeekKey())
  handle('keys:status', () => keysStatus())
  handle('keys:set', async (req: { name: KeyName; key: string }) => {
    const name = knownName(req.name)
    const key = String(req.key ?? '').trim()
    const check = await checkKey(name, key, getEnvConfig())
    if (!check.ok) return check
    retireKey(inUse(name))
    await saved.store.set(name, key)
    unreadable = applySavedKeys(saved.store).unreadable
    return { ok: true as const, status: keysStatus() }
  })
  handle('keys:remove', async (which: KeyName) => {
    const name = knownName(which)
    retireKey(inUse(name))
    await saved.store.remove(name)
    unreadable = applySavedKeys(saved.store).unreadable
    return keysStatus()
  })

  handle('models:list', () => {
    const s = deps.settings.get()
    const yours = (id: string): { tokPerSec: number; ttftMs: number | null } | null => {
      const m = deps.stats.summary(id)
      return m && m.medianTokPerSec ? { tokPerSec: m.medianTokPerSec, ttftMs: m.medianTtftMs } : null
    }
    return listModels({ modelCaps: s.modelCaps, modelFavorites: s.modelFavorites, pricing: s.pricing, yours }, (caps) => { deps.settings.update({ modelCaps: caps }) })
  })
  handle('models:stats', () => deps.stats.result())
  handle('models:catalog', ({ force }: { force?: boolean }) => getCatalog(!!force))
  handle('models:endpoints', ({ id }: { id: string }) => getEndpoints(id))
  handle('models:ranking', ({ kind }: { kind: 'speed' | 'delay' }) => getRanking(kind))
  handle('account:credits', () => getCredits())
}
