import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// One data folder and one working folder W for the whole file; each case works in a chat of its own.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
const W = tempDir('dsd-e2e-work-')
let app: ElectronApplication
let win: Page

const block = (tool: string, state: string) => win.locator(`[data-testid="tool-block"][data-tool="${tool}"][data-state="${state}"]`)

test.describe('Stage 4.2: multi-step loop, tool blocks, step cap, Stop', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir }))
    await setSettings(win, { defaultWorkingFolder: W, defaultThinking: 'low', agent: { askBeforeBigTasks: false } })
    await win.keyboard.press('Control+n')                 // the first chat was made before the settings changed; it stays empty
    await win.selectOption('[data-testid="thinking-picker"]', 'low')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. the AI writes a file, reads it back and reports', async () => {
    await sendPrompt(win, 'Create a file named hello.txt containing exactly the word banana. Then read the file back and tell me what it contains.')
    await waitForRunEnd(win)
    await expect(block('write_file', 'ok').first()).toBeVisible()
    await expect(block('read_file', 'ok').first()).toBeVisible()
    expect(readFileSync(join(W, 'hello.txt'), 'utf8')).toContain('banana')
    expect((await lastAssistantText(win)).toLowerCase()).toContain('banana')
    await expect(win.locator('[data-testid="run-summary"][data-status="done"]')).toHaveText(/\$\d/)
  })

  test('2. the step limit stops the tool calls and the AI summarizes', async () => {
    for (const [name, text] of [['a.txt', 'one'], ['b.txt', 'two'], ['c.txt', 'three']]) writeFileSync(join(W, name), text)
    await setSettings(win, { agent: { maxSteps: 2 } })
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Read a.txt, then b.txt, then c.txt, one tool call per reply, then tell me all three contents.')
    await waitForRunEnd(win)
    await expect(win.locator('[data-testid="run-summary"]')).toHaveAttribute('data-status', 'capped')
    await expect(win.getByText(/Step limit of 2 reached/)).toBeVisible()
    expect((await lastAssistantText(win)).length).toBeGreaterThan(0)
  })

  test('3. Stop during a long task ends it and leaves nothing running', async () => {
    await setSettings(win, { agent: { maxSteps: 50 } })
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'One tool call per reply: list the folder, then read a.txt, then b.txt, then c.txt, then summarize.')
    await win.locator('[data-testid="tool-block"]').first().waitFor({ timeout: 120_000 })
    await win.click('[data-testid="stop-button"]')
    await expect(win.locator('[data-testid="run-summary"]')).toHaveAttribute('data-status', 'stopped', { timeout: 5_000 })
    await expect(win.locator('[data-testid="tool-block"][data-state="running"]')).toHaveCount(0)
  })

  test('4. the activity log lists the tool calls', async () => {
    await win.click('[data-testid="activity-button"]')
    const dialog = win.locator('[data-testid="activity-dialog"]')
    await expect(dialog).toBeVisible()
    await expect.poll(() => dialog.locator('tr', { hasText: 'read_file' }).count()).toBeGreaterThanOrEqual(2)
    await win.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('5. web_search finds the official Electron website', async () => {
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Use web_search to find the official Electron website and reply with its URL only.')
    await waitForRunEnd(win)
    const search = block('web_search', 'ok')
    await expect(search.first()).toBeVisible()
    await search.first().locator('button').first().click()
    const result = (await search.first().locator('pre').last().innerText()).trim()
    expect(result.startsWith('Source:')).toBe(true)
    expect((await lastAssistantText(win)).toLowerCase()).toContain('electronjs.org')
    if (result.startsWith('Source: DeepSeek Search')) {
      const chatId = (await win.evaluate(() => window.api.chats.list()))[0].id
      expect((await win.evaluate((id) => window.api.chats.get(id), chatId)).usage.webSearches).toBeGreaterThanOrEqual(1)
    }
  })
})
