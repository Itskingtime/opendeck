import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// Only model names are used from .env; a key is never read here.
const envFile = parseEnv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
// A new chat uses DEFAULT_MODEL, and a model id with a "/" goes to OpenRouter: that provider's 401 text is what a wrong key shows.
const defaultModel = envFile.DEFAULT_MODEL?.trim() || envFile.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'
const MSG_401 = defaultModel.includes('/')
  ? 'OpenRouter rejected the API key (401). Change it in Settings > Keys.'
  : 'DeepSeek rejected the API key (401). Change it in Settings > Keys.'

// Added to prompts that must be answered as text: the model has tools since Stage 4 and may otherwise run PowerShell instead (NOTES.md).
const NO_TOOLS = ' Do not use any tools; answer in the chat.'

// Cases 1 to 4 continue in one chat of one data folder.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
let app: ElectronApplication
let win: Page
const assistants = () => win.locator('[data-testid="message-assistant"]')
const users = () => win.locator('[data-testid="message-user"]')

test.describe('Stage 2.3: regenerate, edit and resend, usage', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir }))
    await setSettings(win, { defaultThinking: 'off' })
    await win.selectOption('[data-testid="thinking-picker"]', 'off')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. Regenerate gives a new answer in place of the old one', async () => {
    await sendPrompt(win, 'Pick a random number between 1 and 1000000. Reply with the number only.' + NO_TOOLS)
    await waitForRunEnd(win)
    const before = await assistants().last().getAttribute('data-message-id')
    await assistants().last().hover()
    await win.getByRole('button', { name: 'Regenerate' }).click()
    await waitForRunEnd(win)
    await expect(assistants()).toHaveCount(1)
    expect(await assistants().last().getAttribute('data-message-id')).not.toBe(before)
  })

  test('2. Edit and resend replaces the question and the answer', async () => {
    await users().first().hover()
    await win.getByRole('button', { name: 'Edit', exact: true }).click()
    await win.getByRole('textbox', { name: 'Edit message' }).fill('Reply with the word mango.')
    await win.getByRole('button', { name: 'Save & send' }).click()
    await waitForRunEnd(win)
    await expect(users()).toHaveCount(1)
    await expect(users().first()).toContainText('mango')
    await expect(assistants()).toHaveCount(1)
    await expect(assistants().last()).toContainText(/mango/i)
  })

  test('3. Escape in the composer stops the reply', async () => {
    await sendPrompt(win, 'Write the numbers from 1 to 400, one per line.' + NO_TOOLS)
    await expect.poll(async () => (await assistants().last().innerText()).trim().length, { timeout: 60_000 }).toBeGreaterThan(0)
    await win.locator('[data-testid="composer-input"]').press('Escape')
    await expect(assistants().last()).toHaveAttribute('data-status', 'stopped', { timeout: 3_000 })
  })

  test('4. the usage badge shows tokens and cost, and is the same after a restart', async () => {
    // the title call adds to the cost too, so wait until the chat has its title
    await expect.poll(async () => (await win.locator('[data-testid="chat-item"]').first().innerText()).includes('New chat'), { timeout: 45_000 }).toBe(false)
    const badge = win.locator('[data-testid="usage-badge"]')
    await expect(badge).toHaveText(/tok · \$\d+\.\d{4}/)
    const before = (await badge.innerText()).trim()
    await app.close()
    ;({ app, win } = await launchApp({ dataDir }))
    await expect(win.locator('[data-testid="usage-badge"]')).toHaveText(before)
  })

  test('5. Retry after an error answers again, and gives the same error again', async () => {
    await app.close()
    const r = await launchApp({ env: { DSD_TEST_FAKE_KEY: '1' } })
    try {
      await sendPrompt(r.win, 'hi')
      const bar = r.win.locator('[data-testid="error-bar"]')
      await expect(bar).toHaveText(MSG_401, { timeout: 60_000 })
      const retry = r.win.getByRole('button', { name: 'Retry' })
      await expect(retry).toBeVisible()

      const chatId = (await r.win.evaluate(() => window.api.chats.list()))[0].id
      const replyIds = async () =>
        (await r.win.evaluate((id) => window.api.chats.get(id), chatId)).messages.filter((m) => m.role === 'assistant').map((m) => m.id)
      const first = await replyIds()
      await retry.click()
      await expect.poll(async () => { const now = await replyIds(); return now.length === 1 && now[0] !== first[0] }, { timeout: 30_000 }).toBe(true)
      await expect(bar).toHaveText(MSG_401)
      await expect(r.win.locator('[data-testid="send-button"]')).toBeVisible()
    } finally {
      await r.app.close()
    }
  })
})
