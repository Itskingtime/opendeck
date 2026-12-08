import { existsSync, statSync } from 'node:fs'
import type { ShellKind, TermInfo } from '@shared/types'
import { abortError } from '../agent/runs'
import { ptyManager } from '../terminal/ptyManager'
import { resolveUserPath } from './fs'
import { toolErr, toolOk, type ToolContext, type ToolResult } from './schemas'

const DEFAULT_TIMEOUT_SECONDS = 120
const BACKGROUND_WAIT_MS = 3000
const OUTPUT_LINES = 200

/** Colors and cursor moves removed, for the live view of a running command only (the AI reads the clean screen text). */
export function stripAnsi(data: string): string {
  return data.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)/g, '')
}

function statusOf(info: TermInfo, stillRunningNote: boolean): string {
  if (info.status === 'exited') return `exited (code ${info.exitCode})`
  if (info.status === 'stopped') return 'stopped'
  return stillRunningNote ? 'running (still running in background)' : 'running'
}

/** The text the AI gets back for run_shell and shell_output (PLAN §11.2). The end of a long output is kept. */
async function report(id: string, lines: number, maxChars: number): Promise<ToolResult> {
  const info = ptyManager.get(id)
  if (!info) return toolErr('NOT_FOUND', `No command with id ${id}.`)
  const raw = await ptyManager.readText(id, lines)
  const text = raw.length > maxChars ? `... (earlier output cut)\n${raw.slice(-maxChars)}` : raw
  const seconds = ((ptyManager.durationMs(id) ?? 0) / 1000).toFixed(1)
  return toolOk([
    `id: ${id}`,
    `status: ${statusOf(info, true)}`,
    `shell: ${info.shell}   cwd: ${info.cwd}   duration: ${seconds}s`,
    `--- output (last ${lines} lines) ---`,
    text || '(no output)'
  ].join('\n'))
}

/** Runs a command in a new visible terminal tab and waits for it (PLAN §14.5). */
export async function runShell(
  args: { command: string; shell?: ShellKind; cwd?: string; timeout_seconds?: number; background?: boolean }, ctx: ToolContext
): Promise<ToolResult> {
  const cwd = args.cwd ? resolveUserPath(args.cwd, ctx.workingFolder) : ctx.workingFolder
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) return toolErr('NOT_FOUND', `The folder ${cwd} does not exist.`)

  let info: TermInfo
  try {
    info = ptyManager.create({
      kind: 'ai', shell: args.shell ?? 'powershell', cwd, command: args.command,
      shellOptions: { gitBashPath: ctx.settings.terminal.gitBashPath }
    })
  } catch (e) {
    return toolErr('FAILED', e instanceof Error ? e.message : String(e))
  }
  const id = info.termId
  const onData = (termId: string, data: string): void => {
    if (termId === id) ctx.emitOutput?.(stripAnsi(data))                       // the live view while it runs
  }
  ptyManager.on('data', onData)
  try {
    let outcome: 'exited' | 'timeout' | 'aborted'
    if (args.background) {
      outcome = await ptyManager.waitForExit(id, BACKGROUND_WAIT_MS, ctx.signal)
    } else {
      ctx.setForeground?.(id)                                                  // Stop kills it, also if this function is not reached
      try {
        outcome = await ptyManager.waitForExit(id, (args.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000, ctx.signal)
      } finally {
        ctx.setForeground?.(null)
      }
    }
    if (outcome === 'aborted') {
      await ptyManager.kill(id)
      throw abortError()
    }
    return await report(id, OUTPUT_LINES, ctx.settings.shellTool.maxOutputChars)
  } finally {
    ptyManager.off('data', onData)
  }
}

export async function shellOutput(args: { id: string; last_lines?: number }, ctx: ToolContext): Promise<ToolResult> {
  const info = ptyManager.get(args.id)
  if (!info || info.kind !== 'ai') return toolErr('NOT_FOUND', `No command with id ${args.id}.`)
  return report(args.id, args.last_lines ?? OUTPUT_LINES, ctx.settings.shellTool.maxOutputChars)
}

export async function shellStop(args: { id: string }): Promise<ToolResult> {
  const info = ptyManager.get(args.id)
  if (!info || info.kind !== 'ai') return toolErr('NOT_FOUND', `No command with id ${args.id}.`)
  if (info.status === 'running') {
    await ptyManager.kill(args.id)
    return toolOk(`Stopped ${args.id}.`)
  }
  return toolOk(info.status === 'exited' ? `${args.id} had already exited (code ${info.exitCode}).` : `${args.id} had already been stopped.`)
}
