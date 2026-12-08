import { execFileSync } from 'node:child_process'
import { afterAll, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { ptyManager } from '../../src/main/terminal/ptyManager'
import type { ToolContext } from '../../src/main/tools/schemas'
import { runShell, shellOutput, shellStop, stripAnsi } from '../../src/main/tools/shell'

// The AI's shell tools with real shells (the end-to-end test adds the model on top of this).
afterAll(async () => {
  await ptyManager.killAll()
})

function ctx(signal: AbortSignal = new AbortController().signal) {
  const live: string[] = []
  const foreground: (string | null)[] = []
  const context: ToolContext = {
    chatId: 'c', runId: 'r', mode: 'chat', workingFolder: process.cwd(), signal, settings: DEFAULT_SETTINGS, vision: false,
    emitOutput: (chunk) => live.push(chunk), setForeground: (id) => foreground.push(id)
  }
  return { context, live, foreground }
}
const idOf = (content: string): string => /^id: (t\d+)$/m.exec(content)![1]
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const alive = (pid: number): boolean => execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).includes(String(pid))

describe('stripAnsi', () => {
  it('removes colors, cursor moves and window titles', () => {
    expect(stripAnsi('\x1b[32mgreen\x1b[0m \x1b[2J\x1b[1;1Hhome \x1b]0;title\x07done')).toBe('green home done')
  })
})

describe('run_shell', () => {
  it('runs a command in its own tab, shows it live and reports the result', async () => {
    const { context, live, foreground } = ctx()
    const r = await runShell({ command: 'Write-Output dsd-ai-test-42' }, context)
    expect(r.isError).toBe(false)
    expect(r.content).toMatch(/^id: t\d+\nstatus: exited \(code 0\)\nshell: powershell {3}cwd: .+ {3}duration: \d+\.\ds\n--- output \(last 200 lines\) ---\n/)
    expect(r.content).toContain('dsd-ai-test-42')
    expect(live.join('')).toContain('dsd-ai-test-42')
    expect(foreground).toHaveLength(2)                                    // set while waiting, cleared afterwards
    expect(foreground[0]).toBe(idOf(r.content))
    expect(foreground[1]).toBeNull()
    expect(ptyManager.get(idOf(r.content))).toMatchObject({ kind: 'ai', status: 'exited', exitCode: 0 })
  }, 40_000)

  it('a command that fails reports its exit code', async () => {
    const r = await runShell({ command: 'exit 7', shell: 'cmd' }, ctx().context)
    expect(r.content).toContain('status: exited (code 7)')
    expect(r.content).toContain('shell: cmd')
  }, 40_000)

  it('background=true returns after 3 seconds with the command still running; shell_output and shell_stop follow it', async () => {
    const { context } = ctx()
    const started = Date.now()
    const r = await runShell({ command: 'ping -n 60 127.0.0.1', background: true }, context)
    expect(Date.now() - started).toBeLessThan(8000)
    expect(r.content).toContain('status: running (still running in background)')
    const id = idOf(r.content)
    const pid = ptyManager.get(id)!.pid
    await sleep(2500)
    const out = await shellOutput({ id }, context)
    expect(out.content).toMatch(/TTL=/i)
    expect(out.content).toContain('status: running')
    const stopped = await shellStop({ id })
    expect(stopped.content).toBe(`Stopped ${id}.`)
    expect(ptyManager.get(id)?.status).toBe('stopped')
    await sleep(1000)
    expect(alive(pid)).toBe(false)
    expect((await shellStop({ id })).content).toBe(`${id} had already been stopped.`)
  }, 60_000)

  it('a timeout leaves the command running in the background; its result can be read later', async () => {
    const { context } = ctx()
    const r = await runShell({ command: 'Start-Sleep 6; Write-Output done-late', timeout_seconds: 2 }, context)
    expect(r.content).toContain('status: running (still running in background)')
    await sleep(8000)
    const later = await shellOutput({ id: idOf(r.content) }, context)
    expect(later.content).toContain('done-late')
    expect(later.content).toContain('exited (code 0)')
    expect((await shellStop({ id: idOf(r.content) })).content).toBe(`${idOf(r.content)} had already exited (code 0).`)
  }, 60_000)

  it('Stop (abort) kills the command and throws an AbortError', async () => {
    const stop = new AbortController()
    const { context, foreground } = ctx(stop.signal)
    setTimeout(() => stop.abort(), 1500)
    await expect(runShell({ command: 'Start-Sleep -Seconds 120' }, context)).rejects.toMatchObject({ name: 'AbortError' })
    const id = foreground[0]!
    expect(ptyManager.get(id)?.status).toBe('stopped')
    expect(foreground.at(-1)).toBeNull()
  }, 40_000)

  it('a long output keeps its end', async () => {
    const settings = { ...DEFAULT_SETTINGS, shellTool: { ...DEFAULT_SETTINGS.shellTool, maxOutputChars: 300 } }
    const { context } = ctx()
    const r = await runShell({ command: '1..100 | ForEach-Object { "line-$_" }' }, { ...context, settings })
    expect(r.content).toContain('... (earlier output cut)')
    expect(r.content).toContain('line-100')
    expect(r.content).not.toContain('line-1\n')
  }, 40_000)

  it('errors come back as results: unknown id, missing folder', async () => {
    const { context } = ctx()
    expect((await shellOutput({ id: 't999' }, context)).content).toMatch(/^ERROR: NOT_FOUND:/)
    expect((await shellStop({ id: 't999' })).content).toMatch(/^ERROR: NOT_FOUND:/)
    const r = await runShell({ command: 'echo hi', cwd: 'C:\\no\\such\\folder\\dsd' }, context)
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/^ERROR: NOT_FOUND:/)
  }, 40_000)
})
