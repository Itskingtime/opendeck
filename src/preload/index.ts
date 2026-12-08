import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api } from '@shared/api'
import type { ControlStatus, RunEvent } from '@shared/events'
import type { TermInfo } from '@shared/types'

// Never expose ipcRenderer itself; only the named functions below.
const on = <T>(channel: string) => (cb: (payload: T) => void) => {
  const fn = (_e: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, fn)
  return () => { ipcRenderer.removeListener(channel, fn) }
}

const api: Api = {
  chats: {
    list: () => ipcRenderer.invoke('chats:list'),
    get: (chatId) => ipcRenderer.invoke('chats:get', { chatId }),
    create: (projectId) => ipcRenderer.invoke('chats:create', { projectId }),
    rename: (chatId, title) => ipcRenderer.invoke('chats:rename', { chatId, title }),
    remove: (chatId) => ipcRenderer.invoke('chats:delete', { chatId }),
    pin: (chatId, pinned) => ipcRenderer.invoke('chats:pin', { chatId, pinned }),
    setOptions: (chatId, o) => ipcRenderer.invoke('chats:setOptions', { chatId, ...o }),
    search: (query) => ipcRenderer.invoke('chats:search', { query }),
    exportMarkdown: (chatId, targetFile) => ipcRenderer.invoke('chats:export', { chatId, targetFile })
  },
  run: {
    send: (req) => ipcRenderer.invoke('run:send', req),
    regenerate: (chatId) => ipcRenderer.invoke('run:regenerate', { chatId }),
    editResend: (req) => ipcRenderer.invoke('run:editResend', req),
    stop: (runId) => ipcRenderer.invoke('run:stop', { runId }),
    answer: (runId, toolCallId, answers) => ipcRenderer.invoke('run:answer', { runId, toolCallId, answers }),
    reviewPlan: (runId, toolCallId, decision) => ipcRenderer.invoke('run:reviewPlan', { runId, toolCallId, decision }),
    onEvent: on<RunEvent>('run:event')
  },
  images: {
    ingest: (ownerId, name, bytes) => ipcRenderer.invoke('images:ingest', { ownerId, name, bytes }),
    captureScreen: (ownerId, displayId) => ipcRenderer.invoke('images:captureScreen', { ownerId, displayId })
  },
  files: {
    ingest: (owner, name, bytes) => ipcRenderer.invoke('files:ingest', { owner, name, bytes }),
    addPageImages: (owner, fileId, pages) => ipcRenderer.invoke('files:addPageImages', { owner, fileId, pages }),
    getPathForFile: (file: File) => webUtils.getPathForFile(file)
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    create: (name) => ipcRenderer.invoke('projects:create', { name }),
    update: (id, patch) => ipcRenderer.invoke('projects:update', { id, ...patch }),
    remove: (id) => ipcRenderer.invoke('projects:delete', { id }),
    removeFile: (id, fileId) => ipcRenderer.invoke('projects:removeFile', { id, fileId })
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch)
  },
  env: {
    status: () => ipcRenderer.invoke('env:status'),
    reload: () => ipcRenderer.invoke('env:reload')
  },
  keys: {
    status: () => ipcRenderer.invoke('keys:status'),
    set: (req) => ipcRenderer.invoke('keys:set', req),
    remove: (name) => ipcRenderer.invoke('keys:remove', name)
  },
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    catalog: (force) => ipcRenderer.invoke('models:catalog', { force }),
    endpoints: (id) => ipcRenderer.invoke('models:endpoints', { id }),
    ranking: (kind) => ipcRenderer.invoke('models:ranking', { kind }),
    stats: () => ipcRenderer.invoke('models:stats')
  },
  account: { credits: () => ipcRenderer.invoke('account:credits') },
  term: {
    create: (o) => ipcRenderer.invoke('term:create', o),
    input: (termId, data) => ipcRenderer.send('term:input', termId, data),
    resize: (termId, cols, rows) => ipcRenderer.send('term:resize', termId, cols, rows),
    kill: (termId) => ipcRenderer.invoke('term:kill', { termId }),
    list: () => ipcRenderer.invoke('term:list'),
    snapshot: (termId) => ipcRenderer.invoke('term:snapshot', { termId }),
    shells: () => ipcRenderer.invoke('term:shells'),
    onData: on<{ termId: string; data: string }>('term:data'),
    onExit: on<{ termId: string; exitCode: number | null }>('term:exit'),
    onCreated: on<TermInfo>('term:created')
  },
  control: {
    displays: () => ipcRenderer.invoke('control:displays'),
    log: (runId) => ipcRenderer.invoke('control:log', { runId }),
    onStatus: on<ControlStatus>('control:status')
  },
  mcp: {
    status: () => ipcRenderer.invoke('mcp:status'),
    reload: () => ipcRenderer.invoke('mcp:reload'),
    openConfig: () => ipcRenderer.invoke('mcp:openConfig')
  },
  activity: { list: (limit) => ipcRenderer.invoke('activity:list', { limit }) },
  preview: {
    put: (html) => ipcRenderer.invoke('preview:put', { html }),
    save: (suggestedName, content) => ipcRenderer.invoke('preview:save', { suggestedName, content })
  },
  app: {
    pickFolder: () => ipcRenderer.invoke('app:pickFolder'),
    openPath: (path) => ipcRenderer.invoke('app:openPath', { path })
  },
  debug: {
    runTool: (name, args, chatId) => ipcRenderer.invoke('debug:runTool', { name, args, chatId }),
    openInputTarget: () => ipcRenderer.invoke('debug:openInputTarget'),
    readInputTarget: () => ipcRenderer.invoke('debug:readInputTarget'),
    openPreview: (html) => ipcRenderer.invoke('debug:openPreview', { html }),
    nativeCheck: () => ipcRenderer.invoke('debug:nativeCheck'),
    saveKeysFromEnv: () => ipcRenderer.invoke('debug:saveKeysFromEnv')
  }
}

contextBridge.exposeInMainWorld('api', api)
