import { mkdir, readFile } from 'node:fs/promises'
import type { ControlStatus } from '@shared/events'
import type { Settings } from '@shared/settings'
import type { ControlLogEntry } from '@shared/types'
import { registry, type ActiveRun } from '../agent/runs'
import { emitRunEvent, sendToWindow } from '../events'
import { dataPath } from '../paths'
import { getMainWindow } from '../window'
import { closeBanner, sendBannerStatus, showBanner } from './banner'
import { registerStopHotkey, unregisterStopHotkey, type StopHotkey } from './hotkey'
import { input } from './input'

const SETTLE_MS = 300

/** What the log of a control run says, oldest step first. A run id that could point outside the data folder gives nothing. */
export async function readControlLog(runId: string): Promise<ControlLogEntry[]> {
  if (!/^[\w-]+$/.test(runId)) return []
  try {
    const text = await readFile(dataPath('control', runId, 'log.jsonl'), 'utf8')
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as ControlLogEntry)
  } catch {
    return []
  }
}

/**
 * One Take control run at a time (PLAN §15.1): the folder for its log, the stop key, the red bar, and the app window out of the way
 * while it works. `end` always puts everything back.
 */
class ControlSession {
  private current: { runId: string; hotkey: StopHotkey | null } | null = null

  private publish(status: ControlStatus): void {
    sendToWindow('control:status', status)
    sendBannerStatus(status)
  }

  private status(step: number, text: string, active: boolean): ControlStatus {
    return { runId: this.current?.runId ?? '', step, text, hotkey: this.current?.hotkey?.label ?? '', active }
  }

  async start(run: ActiveRun, settings: Settings): Promise<void> {
    await mkdir(dataPath('control', run.runId), { recursive: true })
    const hotkey = registerStopHotkey(() => registry.stop(run.runId))
    this.current = { runId: run.runId, hotkey }
    if (!hotkey) emitRunEvent({ type: 'notice', runId: run.runId, chatId: run.chatId, level: 'warn', text: 'Stop hotkey unavailable; use the STOP button.' })
    await showBanner(settings.control.displayId, this.status(0, 'Starting…', true))
    if (settings.control.minimizeMainWindow) getMainWindow()?.minimize()
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
    this.publish(this.status(0, 'Starting…', true))
  }

  reportStep(runId: string, step: number, text: string): void {
    if (this.current?.runId === runId) this.publish(this.status(step, text, true))
  }

  /** The AI needs an answer from the user: the app window comes back so that the question can be seen. */
  showAppForQuestion(): void {
    const win = getMainWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  }

  async end(run: ActiveRun): Promise<void> {
    if (!this.current || this.current.runId !== run.runId) return
    const { hotkey } = this.current
    input.releaseAll()
    unregisterStopHotkey(hotkey)
    closeBanner()
    const win = getMainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
    this.publish(this.status(0, 'Done', false))
    this.current = null
  }
}

export const controlSession = new ControlSession()
