import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// One data folder and one working folder W for the whole file; each case works in a chat of its own.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
const W = tempDir('dsd-e2e-work-')
let app: ElectronApplication
let win: Page

const FILES_PROMPT = 'In the working folder create three files a.txt, b.txt and c.txt containing one, two and three. Then list the folder.'
const runSummary = () => win.locator('[data-testid="run-summary"]').last()

test.describe('Stage 4.3: question cards, plan, live task list', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir }))
    await setSettings(win, { defaultWorkingFolder: W, defaultThinking: 'low', agent: { askBeforeBigTasks: true, reviewPlanFirst: false } })
    await win.keyboard.press('Control+n')                 // the first chat was made before the settings changed; it stays empty
    await win.selectOption('[data-testid="thinking-picker"]', 'low')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. a simple question gets no question card', async () => {
    await sendPrompt(win, 'What is 2+2? Answer with the number only.')
    await waitForRunEnd(win)
    await expect(win.locator('[data-testid="question-card"]')).toHaveCount(0)
    expect(await lastAssistantText(win)).toContain('4')
  })

  test('2. a big request gets questions, then a live task list; the answers stay after a restart', async () => {
    test.setTimeout(480_000)
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Build me a personal website.')
    const card = win.locator('[data-testid="question-card"]')
    await expect(card).toBeVisible({ timeout: 120_000 })

    const qids = await card.locator('[data-testid="question-other"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-qid')))
    expect(qids.length).toBeGreaterThanOrEqual(1)
    expect(qids.length).toBeLessThanOrEqual(4)
    for (const qid of qids) {
      const options = await card.locator(`[data-testid="question-option"][data-qid="${qid}"]`).count()
      expect(options).toBeGreaterThanOrEqual(2)
      expect(options).toBeLessThanOrEqual(4)
    }
    await expect(win.locator('[data-testid="composer-input"]')).toBeDisabled()
    await expect(win.locator('[data-testid="composer-input"]')).toHaveAttribute('placeholder', /Answer the questions above/)
    const firstOption = card.locator('[data-testid="question-option"]').first()
    await expect(firstOption).toContainText('Recommended')
    const firstLabel = await firstOption.getAttribute('data-label')

    await win.click('[data-testid="question-submit"]')
    const tasks = win.locator('[data-testid="task-list"] [data-testid="task-item"]')
    await expect.poll(() => tasks.count(), { timeout: 180_000 }).toBeGreaterThanOrEqual(3)
    await win.click('[data-testid="stop-button"]')
    await expect(runSummary()).toHaveAttribute('data-status', 'stopped', { timeout: 10_000 })

    await app.close()                                     // relaunch on the same data folder
    ;({ app, win } = await launchApp({ dataDir }))
    const answered = win.locator('[data-testid="question-card"][data-state="answered"]').first()
    await expect(answered).toBeVisible()
    await expect(answered).toContainText(firstLabel ?? 'Recommended')
    await expect(answered.locator('[data-testid="question-submit"]')).toHaveCount(0)
    await expect(answered.locator('input')).toHaveCount(0)
  })

  test('3. with "review the plan first" the plan waits for Start, then the work gets done', async () => {
    test.setTimeout(360_000)
    await setSettings(win, { agent: { askBeforeBigTasks: false, reviewPlanFirst: true } })
    await win.keyboard.press('Control+n')
    await sendPrompt(win, FILES_PROMPT)
    const plan = win.locator('[data-testid="plan-card"]')
    await expect(plan.or(runSummary())).toBeVisible({ timeout: 120_000 })          // the plan card, or the run ended without planning
    await expect(plan, 'the AI did not call set_plan').toBeVisible({ timeout: 1_000 })
    expect(await plan.locator('li').count()).toBeGreaterThanOrEqual(3)
    await win.click('[data-testid="plan-start"]')
    await waitForRunEnd(win)
    await expect(runSummary()).toHaveAttribute('data-status', 'done')
    for (const [name, text] of [['a.txt', 'one'], ['b.txt', 'two'], ['c.txt', 'three']]) {
      expect(readFileSync(join(W, name), 'utf8')).toContain(text)
    }
    await expect(win.locator('[data-testid="task-item"][data-status="done"]').first()).toBeVisible()
  })

  test('4. "Change…" sends your wish back and a new plan comes', async () => {
    test.setTimeout(360_000)
    for (const name of ['a.txt', 'b.txt', 'c.txt']) rmSync(join(W, name), { force: true })   // a clean folder, as in case 3
    await win.keyboard.press('Control+n')
    await sendPrompt(win, FILES_PROMPT)
    const open = win.locator('[data-testid="plan-card"][data-state="open"]')
    await expect(open.or(runSummary())).toBeVisible({ timeout: 120_000 })          // the plan card, or the run ended without planning
    await expect(open, 'the AI did not call set_plan').toBeVisible({ timeout: 1_000 })
    await win.click('[data-testid="plan-change"]')
    await win.getByLabel('What should change in the plan?').fill('Also create d.txt containing four.')
    await open.getByRole('button', { name: 'Send' }).click()

    // The first card turns read-only ("changes asked for") and a second, open card with the revised plan follows it.
    const cards = win.locator('[data-testid="plan-card"]')
    await expect(cards).toHaveCount(2, { timeout: 120_000 })
    const second = cards.last()
    await expect(second).toHaveAttribute('data-state', 'open')
    await expect(second).toContainText('d.txt')
    await win.click('[data-testid="plan-start"]')
    await waitForRunEnd(win)
    expect(existsSync(join(W, 'd.txt'))).toBe(true)
    expect(readFileSync(join(W, 'd.txt'), 'utf8')).toContain('four')
  })
})
