import { afterAll, describe, expect, it } from 'vitest'
import { PtyManager } from '../../src/main/terminal/ptyManager'
import { resolveShell } from '../../src/main/terminal/shells'

// Real shells, real ConPTY. Every command here is harmless and short.
const mgr = new PtyManager()
const forever = new AbortController().signal
const cwd = process.cwd()
const gitBash = (() => {
  try {
    resolveShell('gitbash')
    return true
  } catch {
    return false
  }
})()

afterAll(async () => {
  await mgr.killAll()
})

describe('PtyManager with real shells', () => {
  it('a PowerShell command: exit code, status and clean output', async () => {
    const info = mgr.create({ kind: 'ai', shell: 'powershell', cwd, command: 'Write-Output dsd-pty-ok; exit 3' })
    expect(info.status).toBe('running')
    expect(info.title.startsWith('AI: Write-Output dsd-pty-ok')).toBe(true)      // the tab title shows the first 30 characters
    expect(await mgr.waitForExit(info.termId, 25_000, forever)).toBe('exited')
    expect(mgr.get(info.termId)).toMatchObject({ status: 'exited', exitCode: 3 })
    expect(await mgr.readText(info.termId, 200)).toContain('dsd-pty-ok')
  }, 40_000)

  it('a cmd command keeps the quotes inside it', async () => {
    const info = mgr.create({ kind: 'ai', shell: 'cmd', cwd, command: 'echo "a b"' })
    expect(await mgr.waitForExit(info.termId, 25_000, forever)).toBe('exited')
    expect(await mgr.readText(info.termId, 200)).toContain('"a b"')
  }, 40_000)

  it.skipIf(!gitBash)('a Git Bash command', async () => {
    const info = mgr.create({ kind: 'ai', shell: 'gitbash', cwd, command: 'echo bash-ok' })
    expect(await mgr.waitForExit(info.termId, 25_000, forever)).toBe('exited')
    expect(await mgr.readText(info.termId, 200)).toContain('bash-ok')
  }, 40_000)

  it('kill() stops a running command and everything it started within 3 seconds', async () => {
    const info = mgr.create({ kind: 'ai', shell: 'powershell', cwd, command: 'ping -n 30 127.0.0.1' })
    expect(await mgr.waitForExit(info.termId, 1500, forever)).toBe('timeout')   // still pinging
    const started = Date.now()
    await mgr.kill(info.termId)
    expect(mgr.get(info.termId)?.status).toBe('stopped')
    expect(await mgr.waitForExit(info.termId, 3000, forever)).toBe('exited')
    expect(Date.now() - started).toBeLessThan(3000)
  }, 40_000)

  it('waitForExit gives up when the signal aborts', async () => {
    const info = mgr.create({ kind: 'ai', shell: 'powershell', cwd, command: 'Start-Sleep 20' })
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 300)
    expect(await mgr.waitForExit(info.termId, 15_000, stop.signal)).toBe('aborted')
    await mgr.kill(info.termId)
  }, 40_000)

  it('an interactive tab gets input, keeps a snapshot, and is forgotten when removed', async () => {
    const info = mgr.create({ kind: 'user', shell: 'cmd', cwd })
    const seen: string[] = []
    mgr.on('data', (id: string, d: string) => { if (id === info.termId) seen.push(d) })
    await new Promise((r) => setTimeout(r, 1500))
    mgr.write(info.termId, 'echo dsd-typed-ok\r')
    await new Promise((r) => setTimeout(r, 1500))
    expect(seen.join('')).toContain('dsd-typed-ok')
    expect(mgr.snapshot(info.termId)).toContain('dsd-typed-ok')
    expect(await mgr.readText(info.termId, 50)).toBe('')                    // user tabs keep no plain-text capture
    expect(mgr.list().map((t) => t.termId)).toContain(info.termId)
    await mgr.remove(info.termId)
    expect(mgr.list().map((t) => t.termId)).not.toContain(info.termId)
  }, 40_000)

  it('Git Bash that is missing gives a clear error', () => {
    expect(() => mgr.create({ kind: 'user', shell: 'gitbash', cwd, shellOptions: { exists: () => false } })).toThrow('Git Bash not found.')
  })
})
