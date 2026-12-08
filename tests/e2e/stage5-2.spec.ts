import { execFileSync } from 'node:child_process'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// One app and one working folder for the whole file; each AI case works in a chat of its own.
test.describe.configure({ mode: 'serial' })
let app: ElectronApplication
let win: Page

const runTool = (name: string, args: object) => win.evaluate(([n, a]) => window.api.debug.runTool(n as string, a), [name, args] as const)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const idOf = (content: string): string => /^id: (t\d+)$/m.exec(content)![1]
const tasklist = (pid: number): string => execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' })

test.describe('Stage 5.2: the AI runs commands in visible tabs', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir: tempDir() }))
    await setSettings(win, { defaultWorkingFolder: tempDir('dsd-e2e-work-'), defaultThinking: 'low', agent: { askBeforeBigTasks: false } })
    await win.keyboard.press('Control+n')                 // the first chat was made before the settings changed; it stays empty
    await win.selectOption('[data-testid="thinking-picker"]', 'low')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. the AI runs a command; a tab shows it and the answer has its output', async () => {
    await sendPrompt(win, 'Use run_shell to run this PowerShell command and tell me its output: Write-Output dsd-ai-test-42')
    await waitForRunEnd(win)
    await expect(win.locator('[data-testid="terminal-panel"]')).toBeVisible()
    const tab = win.locator('[data-testid="terminal-tab"][data-kind="ai"]').first()
    await expect(tab).toBeVisible()
    await tab.getByRole('button').first().click()
    await expect.poll(async () => (await win.locator('[data-testid="terminal-panel"] .xterm-rows:visible').innerText()).includes('dsd-ai-test-42'), { timeout: 10_000 }).toBe(true)
    await expect(win.locator('[data-testid="tool-block"][data-tool="run_shell"][data-state="ok"]').first()).toBeVisible()
    expect(await lastAssistantText(win)).toContain('dsd-ai-test-42')
  })

  test('2. a command in the background can be read and stopped; nothing is left running', async () => {
    test.setTimeout(60_000)
    const started = await runTool('run_shell', { command: 'ping -n 60 127.0.0.1', background: true })
    expect(started.content).toContain('status: running')
    const id = idOf(started.content)
    await sleep(4000)
    expect((await runTool('shell_output', { id })).content).toMatch(/TTL=/i)
    const pid = (await win.evaluate(() => window.api.term.list())).find((t) => t.termId === id)!.pid
    expect((await runTool('shell_stop', { id })).content).toBe(`Stopped ${id}.`)
    await sleep(1500)
    expect(tasklist(pid)).not.toContain(String(pid))
  })

  test('3. a command that runs past its timeout keeps going and can be read later', async () => {
    test.setTimeout(60_000)
    const r = await runTool('run_shell', { command: 'Start-Sleep 8; Write-Output done-late', timeout_seconds: 2 })
    expect(r.content).toContain('status: running (still running in background)')
    await sleep(10_000)
    const later = await runTool('shell_output', { id: idOf(r.content) })
    expect(later.content).toContain('done-late')
    expect(later.content).toContain('exited (code 0)')
  })

  test('4. Stop ends a long command and its tab', async () => {
    test.setTimeout(120_000)
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Run exactly this with run_shell and wait for it: Start-Sleep -Seconds 120')
    await win.locator('[data-testid="tool-block"][data-tool="run_shell"][data-state="running"]').waitFor({ timeout: 90_000 })
    await win.click('[data-testid="stop-button"]')
    await expect(win.locator('[data-testid="run-summary"]').last()).toHaveAttribute('data-status', 'stopped', { timeout: 5_000 })
    const aiTabs = (await win.evaluate(() => window.api.term.list())).filter((t) => t.kind === 'ai' && t.command?.includes('Start-Sleep -Seconds 120'))
    expect(aiTabs.length).toBeGreaterThan(0)
    expect(aiTabs.every((t) => t.status === 'stopped')).toBe(true)
  })
})
