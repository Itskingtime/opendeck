import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test } from '@playwright/test'
import { launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

const fixture = (name: string): string => join(process.cwd(), 'tests', 'fixtures', 'generated', name)
// Only the two model names are used from .env; the key is never read here.
const envFile = parseEnv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
const attach = '[data-testid="attach-input"]'
const thumbs = '[data-testid="image-thumb"]'

// One data folder for the whole file; case 4 looks at the chat that case 1 made.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
let firstChatId = ''

test.describe('Stage 3.2: images in the composer and in requests', () => {
  test('1. attach, remove, send, read the image, enlarge it', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      await setSettings(win, { defaultThinking: 'off' })
      await win.selectOption('[data-testid="thinking-picker"]', 'off')
      firstChatId = (await win.evaluate(() => window.api.chats.list()))[0].id

      await win.setInputFiles(attach, [fixture('red.png'), fixture('blue.jpg')])
      await expect(win.locator(thumbs)).toHaveCount(2)
      await win.locator('[data-testid="image-thumb-remove"]').nth(1).click()
      await expect(win.locator(thumbs)).toHaveCount(1)

      await sendPrompt(win, 'What color is the attached image? Answer with one word.')
      await waitForRunEnd(win)
      await expect(win.locator('[data-testid="message-assistant"]').last()).toContainText(/red/i)

      const inMessage = win.locator('[data-testid="message-user"] [data-testid="image-thumb"]')
      await expect(inMessage).toHaveCount(1)
      await inMessage.click()
      await expect(win.locator('[data-testid="lightbox"]')).toBeVisible()
      await win.keyboard.press('Escape')
      await expect(win.locator('[data-testid="lightbox"]')).toBeHidden()
    } finally {
      await app.close()
    }
  })

  test('2. the limit of images per message is enforced with a toast', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      await win.keyboard.press('Control+n')
      await setSettings(win, { images: { maxPerMessage: 1 } })
      await win.setInputFiles(attach, [fixture('red.png'), fixture('blue.jpg')])
      await expect(win.locator(thumbs)).toHaveCount(1)
      await expect(win.locator('[data-testid="toast"]')).toContainText('at most 1')
      await setSettings(win, { images: { maxPerMessage: 10 } })
    } finally {
      await app.close()
    }
  })

  test('3. a model that cannot read images gets a warning, and the message still works', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      const reasoner = (await win.evaluate(() => window.api.models.list())).find((m) => m.id === envFile.DEEPSEEK_REASONER_MODEL)
      test.skip(!reasoner || reasoner.vision, 'the reasoner model can read images (U1), so there is no warning to test')
      await win.keyboard.press('Control+n')
      await win.selectOption('[data-testid="model-picker"]', envFile.DEEPSEEK_REASONER_MODEL ?? '')
      await win.setInputFiles(attach, [fixture('red.png')])
      await expect(win.getByText("can't read images. Images will be saved but not sent.")).toBeVisible()
      await sendPrompt(win, 'Describe the attached image, or reply NO IMAGE if you cannot see one.')
      await waitForRunEnd(win)
      await expect(win.locator('[data-testid="error-bar"]')).toHaveCount(0)
      await expect(win.locator('[data-testid="message-assistant"]').last()).toHaveAttribute('data-status', 'done')
      await expect(win.locator('[data-testid="message-user"] [data-testid="image-thumb"]')).toHaveCount(1)
    } finally {
      await app.close()
    }
  })

  test('4. after a restart the picture is still in the chat', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      await win.locator(`[data-testid="chat-item"][data-chat-id="${firstChatId}"] button`).first().click()
      const thumb = win.locator('[data-testid="message-user"] [data-testid="image-thumb"]')
      await expect(thumb).toHaveCount(1)
      await expect.poll(() => thumb.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    } finally {
      await app.close()
    }
  })
})
