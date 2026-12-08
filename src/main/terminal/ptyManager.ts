import { EventEmitter } from 'node:events'
import * as pty from 'node-pty'
import treeKill from 'tree-kill'
import type { ShellKind, TermInfo } from '@shared/types'
import { HeadlessCapture } from './headless'
import { resolveShell, type ShellOptions } from './shells'

interface Term {
  info: TermInfo
  proc: pty.IPty
  buffer: string                    // the last 256 KB of raw output, for a tab that opens later
  headless: HeadlessCapture | null  // only for the AI's commands: plain text for the model
  exitWaiters: (() => void)[]
  startedAt: number
  endedAt: number | null
}

export interface CreateTermOptions {
  kind: 'user' | 'ai'
  shell: ShellKind
  cwd: string
  /** Run this one command and exit (the AI's tabs). Without it the shell is interactive. */
  command?: string
  cols?: number
  rows?: number
  shellOptions?: ShellOptions
}

const BUFFER_CHARS = 256 * 1024
const EXIT_GRACE_MS = 200

/**
 * Every terminal of the app (PLAN §14.3). Events: 'data' (termId, data), 'exit' (termId, exitCode), 'created' (info).
 * No electron import: the window only hears about it through the IPC layer.
 */
export class PtyManager extends EventEmitter {
  private terms = new Map<string, Term>()
  private seq = 0

  create(o: CreateTermOptions): TermInfo {
    const sh = resolveShell(o.shell, o.shellOptions)                       // throws "Git Bash not found." and the like
    const args = o.command ? sh.commandArgs(o.command) : sh.interactiveArgs
    const cols = o.cols ?? 120
    const rows = o.rows ?? 30
    const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>
    let proc: pty.IPty
    try {
      proc = pty.spawn(sh.file, args, { name: 'xterm-256color', cols, rows, cwd: o.cwd, env: { ...env, TERM_PROGRAM: 'OpenDeck' }, useConpty: true })
    } catch (e) {
      throw new Error(`Could not start ${sh.label}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`)
    }
    const termId = `t${++this.seq}`
    const info: TermInfo = {
      termId, kind: o.kind, shell: o.shell, cwd: o.cwd, pid: proc.pid, status: 'running', exitCode: null,
      createdAt: new Date().toISOString(), command: o.command ?? null,
      title: o.command ? `AI: ${o.command.replace(/\s+/g, ' ').slice(0, 30)}` : sh.label
    }
    const t: Term = {
      info, proc, buffer: '', headless: o.kind === 'ai' ? new HeadlessCapture(cols, rows) : null, exitWaiters: [], startedAt: Date.now(), endedAt: null
    }
    proc.onData((d) => {
      t.buffer = (t.buffer + d).slice(-BUFFER_CHARS)
      t.headless?.write(d)
      this.emit('data', termId, d)
    })
    proc.onExit(({ exitCode }) => {
      setTimeout(() => {                                                    // ConPTY can deliver the last output after the exit
        if (t.info.status === 'running') t.info.status = 'exited'
        t.info.exitCode = exitCode
        t.endedAt ??= Date.now()
        this.emit('exit', termId, exitCode)
        t.exitWaiters.splice(0).forEach((f) => f())
      }, EXIT_GRACE_MS)
    })
    this.terms.set(termId, t)
    this.emit('created', info)
    return info
  }

  write(id: string, data: string): void {
    const t = this.terms.get(id)
    if (!t || t.info.status !== 'running') return
    try {
      t.proc.write(data)
    } catch {
      /* the shell closed in the meantime */
    }
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.terms.get(id)
    if (!t || t.info.status !== 'running') return
    const c = Math.max(Math.floor(cols), 20)
    const r = Math.max(Math.floor(rows), 5)
    try {
      t.proc.resize(c, r)
      t.headless?.resize(c, r)
    } catch {
      /* the shell closed in the meantime */
    }
  }

  /** Stops a terminal and everything it started (the whole process tree). It stays in the list as `stopped`. */
  async kill(id: string): Promise<void> {
    const t = this.terms.get(id)
    if (!t || t.info.status !== 'running') return
    t.info.status = 'stopped'
    t.endedAt ??= Date.now()
    await new Promise<void>((resolve) => treeKill(t.info.pid, 'SIGKILL', () => resolve()))
    try {
      t.proc.kill()
    } catch {
      /* already gone */
    }
  }

  /** The tab was closed: kill it if it still runs, then forget it. */
  async remove(id: string): Promise<void> {
    const t = this.terms.get(id)
    if (!t) return
    await this.kill(id)
    t.headless?.dispose()
    this.terms.delete(id)
  }

  /** Resolves when the shell has exited (also after kill), after `ms`, or when the signal aborts. A finished terminal resolves at once. */
  waitForExit(id: string, ms: number, signal: AbortSignal): Promise<'exited' | 'timeout' | 'aborted'> {
    const t = this.terms.get(id)
    if (!t || t.info.status !== 'running' || t.info.exitCode !== null) return Promise.resolve('exited')
    return new Promise((resolve) => {
      let finished = false
      const finish = (outcome: 'exited' | 'timeout' | 'aborted'): void => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        resolve(outcome)
      }
      const onAbort = (): void => finish('aborted')
      const timer = setTimeout(() => finish('timeout'), ms)
      t.exitWaiters.push(() => finish('exited'))
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** The plain text of an AI command's screen and scroll-back (the last `lastLines` lines). */
  async readText(id: string, lastLines: number): Promise<string> {
    return (await this.terms.get(id)?.headless?.text(lastLines)) ?? ''
  }

  snapshot(id: string): string {
    return this.terms.get(id)?.buffer ?? ''
  }

  get(id: string): TermInfo | undefined {
    return this.terms.get(id)?.info
  }

  /** How long the command ran (until now while it is still running). */
  durationMs(id: string): number | null {
    const t = this.terms.get(id)
    return t ? (t.endedAt ?? Date.now()) - t.startedAt : null
  }

  list(): TermInfo[] {
    return [...this.terms.values()].map((t) => ({ ...t.info }))
  }

  /** On app quit. */
  async killAll(): Promise<void> {
    await Promise.all([...this.terms.keys()].map((id) => this.kill(id)))
  }
}

export const ptyManager = new PtyManager()
