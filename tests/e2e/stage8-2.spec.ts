import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// One app, thinking off; a page and a picture from the AI, the sandbox, and a file the AI writes.
test.describe.configure({ mode: 'serial' })
let app: ElectronApplication
let win: Page

const panel = () => win.locator('[data-testid="preview-panel"]')
const frame = () => win.locator('[data-testid="preview-frame"]')

test.describe('Stage 8.2: preview panel', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir: tempDir() }))
    await setSettings(win, { defaultWorkingFolder: tempDir('dsd-e2e-work-'), defaultThinking: 'off', agent: { askBeforeBigTasks: false } })
    await win.selectOption('[data-testid="thinking-picker"]', 'off')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. a page from the AI opens by itself in a sandboxed frame, with its code and a Copy button', async () => {
    await sendPrompt(win, 'Give me a complete HTML page whose body has one h1 with the text Hello Preview. Use one html code block and nothing else.')
    await waitForRunEnd(win)
    await expect(panel()).toBeVisible()
    await expect(frame()).toHaveAttribute('sandbox', 'allow-scripts')
    expect(await frame().getAttribute('src')).toMatch(/^dsd-preview:\/\/doc\//)
    await expect(win.frameLocator('[data-testid="preview-frame"]').locator('h1')).toHaveText('Hello Preview')
    await win.click('[data-testid="preview-tab-code"]')
    await expect(win.locator('[data-testid="preview-code"]')).toContainText('<h1')
    await win.click('[data-testid="preview-copy"]')
    expect(await win.evaluate(() => navigator.clipboard.readText())).toContain('<h1')
  })

  test('2. a page cannot reach the app that shows it', async () => {
    await win.evaluate(() => window.api.debug.openPreview('<script>try{parent.document.title="HACKED"}catch(e){document.body.setAttribute("data-blocked","1")}</script><p>x</p>'))
    await expect(win.frameLocator('[data-testid="preview-frame"]').locator('body')).toHaveAttribute('data-blocked', '1')
    expect(await win.title()).toBe('OpenDeck')
  })

  test('3. an SVG from the AI is shown as a picture', async () => {
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Give me an SVG of a red circle. Use one svg code block and nothing else.')
    await waitForRunEnd(win)
    // A short picture (under 5 lines) does not open the panel by itself: its Preview button does.
    if (!(await win.locator('[data-testid="preview-panel"] img[alt="SVG preview"]').isVisible())) await win.locator('[data-testid="code-preview"]').first().click()
    const img = win.locator('[data-testid="preview-panel"] img[alt="SVG preview"]')
    await expect(img).toBeVisible()
    expect(await img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
  })

  test('4. a page the AI writes to a file can be opened in the panel', async () => {
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Use write_file to create page.html with a minimal HTML page that says Hi.')
    await waitForRunEnd(win)
    await win.locator('[data-testid="open-preview"]').first().click()
    await expect(win.frameLocator('[data-testid="preview-frame"]').locator('body')).toContainText('Hi')
  })
})
