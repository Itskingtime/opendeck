import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import sharp from 'sharp'
import { input } from '../../src/main/control/input'
import { shotGeometry } from '../../src/main/control/mapping'
import type { DisplayInfo, Rect } from '../../src/shared/types'
import { launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// Take control. These cases open the red bar and minimize the app; case 4 presses Ctrl+Alt+Esc on the real keyboard.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
const WAIT_PROMPT = 'Take a screenshot, then use the wait action for 5 seconds, and repeat that 10 times.'
let app: ElectronApplication
let win: Page
let controlRunId = ''                                  // the run of case 2, used again by cases 3 and 6
let bannerBounds: Rect | null = null

const runSummary = () => win.locator('[data-testid="run-summary"]').last()
const windowTitles = (): Promise<string[]> => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()))
const bannerPage = (): Page | undefined => app.windows().find((p) => p.url().includes('#banner'))
const mainState = (): Promise<{ minimized: boolean; visible: boolean }> =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() !== 'OpenDeck Control')!
    return { minimized: w.isMinimized(), visible: w.isVisible() }
  })
const lastRunId = async (): Promise<string> => {
  const chat = await win.evaluate(async () => window.api.chats.get((await window.api.chats.list())[0].id))
  return chat.runs[chat.runs.length - 1].id
}

/** Sends the prompt and waits until the red bar is up and the app window is out of the way. */
async function startControlRun(prompt: string): Promise<void> {
  await sendPrompt(win, prompt)
  await expect.poll(async () => (await windowTitles()).includes('OpenDeck Control') && (await mainState()).minimized, { timeout: 30_000 }).toBe(true)
}

test.describe('Stage 7.3: Take control', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir }))
    await setSettings(win, { defaultWorkingFolder: tempDir('dsd-e2e-work-'), defaultThinking: 'low', agent: { askBeforeBigTasks: false } })
    await win.keyboard.press('Control+n')
    await win.selectOption('[data-testid="thinking-picker"]', 'low')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. a model that cannot read images cannot take control', async () => {
    const env = await win.evaluate(() => window.api.env.status())
    const models = await win.evaluate(() => window.api.models.list())
    const reasoner = models.find((m) => m.id === env.reasonerModel)
    await win.selectOption('[data-testid="model-picker"]', env.reasonerModel)
    const toggle = win.locator('[data-testid="take-control-toggle"]')
    if (reasoner && !reasoner.vision) {
      await expect(toggle).toBeDisabled()
      await expect(toggle).toHaveAttribute('title', /Needs a model that can read images/)
    } else {
      await expect(toggle).toBeEnabled()                                    // this reasoner model can see: nothing to refuse
    }
  })

  test('2. a control run shows the red bar, hides the app, and leaves a log', async () => {
    test.setTimeout(180_000)
    const env = await win.evaluate(() => window.api.env.status())
    await win.selectOption('[data-testid="model-picker"]', env.model)
    await win.click('[data-testid="take-control-toggle"]')
    await expect(win.locator('[data-testid="monitor-picker"]')).toBeVisible()
    await expect(win.locator('[data-testid="composer-input"]')).toHaveAttribute('placeholder', 'Tell the AI what to do on your screen…')   // OD §3.1

    await startControlRun('Take one screenshot, then stop and describe what you see in one sentence.')
    expect((await mainState()).minimized).toBe(true)
    bannerBounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'OpenDeck Control')!.getBounds())
    await waitForRunEnd(win)

    expect(await windowTitles()).not.toContain('OpenDeck Control')
    expect((await mainState()).minimized).toBe(false)
    await expect(win.locator('[data-testid="tool-block"][data-tool="computer"]').first()).toBeVisible()
    controlRunId = await lastRunId()
    await win.click('[data-testid="control-log-button"]')
    await expect(win.locator('[data-testid="control-log-dialog"]')).toBeVisible()
    expect(await win.locator('[data-testid="control-log-image"]').count()).toBeGreaterThanOrEqual(1)
    await win.keyboard.press('Escape')
    await expect(win.locator('[data-testid="control-log-dialog"]')).toBeHidden()
  })

  test('3. U8: the red bar is not in the screenshots', async () => {
    expect(bannerBounds).not.toBeNull()
    const display: DisplayInfo = (await win.evaluate(() => window.api.control.displays())).find((d) => d.primary)!
    const g = shotGeometry(display.physical, 1280)
    // the bar in DIPs -> real pixels -> pixels of the screenshot
    const px = (dip: number, origin: number, scale: number): number => (dip - origin) * scale
    const left = Math.max(0, Math.round((px(bannerBounds!.x, display.dip.x, display.scaleFactor) * g.imgW) / display.physical.width))
    const top = Math.max(0, Math.round((px(bannerBounds!.y, display.dip.y, display.scaleFactor) * g.imgH) / display.physical.height))
    const width = Math.min(g.imgW - left, Math.round((bannerBounds!.width * display.scaleFactor * g.imgW) / display.physical.width))
    const height = Math.min(g.imgH - top, Math.round((bannerBounds!.height * display.scaleFactor * g.imgH) / display.physical.height))
    const file = join(dataDir, 'control', controlRunId, 'step-1.jpg')
    expect(existsSync(file)).toBe(true)
    const stats = await sharp(file).extract({ left, top, width, height }).stats()
    const [r, gr, b] = stats.channels.map((c) => c.mean)
    const distance = Math.hypot(r - 0xb4, gr - 0x23, b - 0x18)
    console.log(`mean colour of the bar area: rgb(${Math.round(r)}, ${Math.round(gr)}, ${Math.round(b)}), distance from the bar colour ${Math.round(distance)}`)
    expect(distance).toBeGreaterThan(60)
  })

  test('4. the stop key ends a run', async () => {
    test.setTimeout(180_000)
    await win.keyboard.press('Control+n')                                 // a chat of its own: its first computer block is this run's
    await startControlRun(WAIT_PROMPT)
    await win.locator('[data-testid="tool-block"][data-tool="computer"]').first().waitFor({ timeout: 60_000 })
    const hint = (await bannerPage()?.locator('[data-testid="banner-hotkey"]').innerText().catch(() => '')) ?? ''
    const combo = /F12/i.test(hint) ? 'ctrl+alt+f12' : 'ctrl+alt+esc'
    console.log(`stop key shown in the bar: ${hint || '(not read)'}; pressing ${combo}`)
    input.pressCombo(combo)
    await expect(runSummary()).toHaveAttribute('data-status', 'stopped', { timeout: 3_000 })
    expect(await windowTitles()).not.toContain('OpenDeck Control')
  })

  test('5. the STOP button of the bar ends a run', async () => {
    test.setTimeout(180_000)
    await win.keyboard.press('Control+n')
    await startControlRun(WAIT_PROMPT)
    await win.locator('[data-testid="tool-block"][data-tool="computer"]').first().waitFor({ timeout: 60_000 })
    const banner = bannerPage()
    expect(banner).toBeDefined()
    await banner!.click('[data-testid="banner-stop"]')
    await expect(runSummary()).toHaveAttribute('data-status', 'stopped', { timeout: 3_000 })
  })

  test('6. the control log of a run has its steps and screenshots', async () => {
    const log = await win.evaluate((id) => window.api.control.log(id), controlRunId)
    expect(log.length).toBeGreaterThanOrEqual(1)
    expect(log.some((e) => e.screenshot !== '' && existsSync(join(dataDir, e.screenshot)))).toBe(true)
  })
})
