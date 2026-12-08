import { randomUUID } from 'node:crypto'
import type { RunMode } from '@shared/types'
import { ptyManager } from '../terminal/ptyManager'

export const abortError = (): DOMException => new DOMException('Stopped', 'AbortError')
export function isAbort(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError'
}

export interface ActiveRun {
  runId: string
  chatId: string
  mode: RunMode
  abort: AbortController
  waiting: Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>   // toolCallId -> pending answer or plan decision
  foregroundTermId: string | null      // AI shell command being awaited (killed on Stop)
  forceThinkingOff: boolean            // U4 fallback, false at start
}

export class RunRegistry {
  private runs = new Map<string, ActiveRun>()

  start(chatId: string, mode: RunMode): ActiveRun {
    for (const r of this.runs.values()) {
      if (r.chatId === chatId) throw new Error('A reply is already running in this chat.')
      if (mode === 'control' && r.mode === 'control') throw new Error('Computer control is already running.')
    }
    const run: ActiveRun = {
      runId: randomUUID(), chatId, mode, abort: new AbortController(), waiting: new Map(), foregroundTermId: null, forceThinkingOff: false
    }
    this.runs.set(run.runId, run)
    return run
  }

  get(runId: string): ActiveRun | undefined {
    return this.runs.get(runId)
  }

  byChat(chatId: string): ActiveRun | undefined {
    for (const r of this.runs.values()) if (r.chatId === chatId) return r
    return undefined
  }

  /** Waits for run:answer / run:reviewPlan. Rejects with an AbortError when the run is stopped. */
  wait<T>(runId: string, toolCallId: string): Promise<T> {
    const run = this.runs.get(runId)
    if (!run) return Promise.reject(abortError())
    return new Promise<T>((resolve, reject) => {
      run.waiting.set(toolCallId, { resolve: resolve as (v: unknown) => void, reject })
    })
  }

  resolve(runId: string, toolCallId: string, value: unknown): void {
    const run = this.runs.get(runId)
    const waiter = run?.waiting.get(toolCallId)
    if (!run || !waiter) throw new Error('Nothing is waiting for that answer any more.')
    run.waiting.delete(toolCallId)
    waiter.resolve(value)
  }

  stop(runId: string): void {
    const run = this.runs.get(runId)
    if (!run) return
    run.abort.abort()
    for (const w of run.waiting.values()) w.reject(abortError())
    run.waiting.clear()
    if (run.foregroundTermId) void ptyManager.kill(run.foregroundTermId)       // the command the AI is waiting for
  }

  end(runId: string): void {
    this.runs.delete(runId)
  }
}

export const registry = new RunRegistry()
