import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, sendPrompt, waitForRunEnd } from './helpers'

// The pictures of the README (OD §8), not a test of the app: runs only with OPENDECK_SCREENSHOTS=1. Temp data folders,
// the window's own 1280 x 820. Look at every picture before committing it: no personal data and no key.
const out = join(process.cwd(), 'docs', 'screenshots')
const shot = (win: Page, name: string) => win.screenshot({ path: join(out, name), scale: 'css', animations: 'disabled' })
const id = (win: Page, testId: string) => win.locator(`[data-testid="${testId}"]`)

async function withApp(o: Parameters<typeof launchApp>[0], steps: (win: Page, app: ElectronApplication) => Promise<void>): Promise<void> {
  const { app, win } = await launchApp(o)
  try {
    await steps(win, app)
  } finally {
    await app.close()
  }
}

test.describe('README screenshots', () => {
  test.skip(process.env.OPENDECK_SCREENSHOTS !== '1', 'set OPENDECK_SCREENSHOTS=1 to take the README pictures')
  test.beforeAll(() => { mkdirSync(out, { recursive: true }) })

  test('setup.png', async () => {
    await withApp({ setup: true, env: { DSD_TEST_IGNORE_ENV_FILE: '1' } }, async (win) => {
      await expect(id(win, 'setup-screen')).toBeVisible()
      await win.waitForTimeout(1500)                                  // the dotted wave draws
      await shot(win, 'setup.png')
    })
  })

  test('chat.png', async () => {
    await withApp({}, async (win) => {
      await sendPrompt(win, 'In two short sentences, what is OpenRouter?')
      await waitForRunEnd(win)
      await expect.poll(async () => (await id(win, 'chat-item').first().innerText()).includes('New chat'), { timeout: 45_000 }).toBe(false)
      await win.mouse.move(0, 0)                                       // no hover rows in the picture
      await win.waitForTimeout(500)
      await shot(win, 'chat.png')
    })
  })

  test('models.png', async () => {
    await withApp({}, async (win) => {
      await id(win, 'open-models').click()
      await expect.poll(() => id(win, 'model-row').count(), { timeout: 30_000 }).toBeGreaterThan(0)
      await id(win, 'models-search').fill('flash')
      await id(win, 'model-row').first().locator('td').nth(1).click()
      await expect(id(win, 'model-detail').locator('[data-testid="endpoint-row"]').first()).toBeVisible({ timeout: 30_000 })
      // The line under the heading shows the account's credit balance: private, so it is not in the picture.
      await expect(id(win, 'credits-line')).toContainText('OpenRouter', { timeout: 30_000 })
      await win.addStyleTag({ content: '[data-testid="credits-line"] { visibility: hidden !important }' })
      await win.mouse.move(0, 0)
      await win.waitForTimeout(1000)
      await shot(win, 'models.png')
    })
  })
})
