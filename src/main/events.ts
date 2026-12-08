import type { BrowserWindow } from 'electron'
import type { RunEvent } from '@shared/events'

type Delta = Extract<RunEvent, { type: 'text_delta' | 'reasoning_delta' }>

let mainWindow: BrowserWindow | null = null
const pending = new Map<string, Delta>()
let timer: ReturnType<typeof setTimeout> | null = null

export function setMainWindow(win: BrowserWindow | null): void {
  mainWindow = win
}

/** Sends any message to the window (terminal data and the like); nothing happens when there is no window. */
export function sendToWindow(channel: string, payload: unknown): void {
  const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null
  if (wc && !wc.isDestroyed()) wc.send(channel, payload)
}

function send(ev: RunEvent): void {
  sendToWindow('run:event', ev)
}

function flush(): void {
  if (timer) { clearTimeout(timer); timer = null }
  for (const ev of pending.values()) send(ev)
  pending.clear()
}

/** Sends a run event to the window. Text and reasoning deltas are merged and sent every 33 ms; any other event flushes them first. */
export function emitRunEvent(ev: RunEvent): void {
  if (ev.type === 'text_delta' || ev.type === 'reasoning_delta') {
    const key = `${ev.messageId}:${ev.type}`
    const queued = pending.get(key)
    if (queued) queued.delta += ev.delta
    else pending.set(key, { ...ev })
    if (!timer) timer = setTimeout(flush, 33)
    return
  }
  flush()
  send(ev)
}
