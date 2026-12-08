import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, waitForRunEnd } from './helpers'

const MSG_401_OPENROUTER = 'OpenRouter rejected the API key (401). Change it in Settings > Keys.'
const MSG_401_DEEPSEEK = 'DeepSeek rejected the API key (401). Change it in Settings > Keys.'
// Only model names are used from .env; a key is never read here.
const envFile = parseEnv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
const DEFAULT_MODEL = envFile.DEFAULT_MODEL?.trim() || envFile.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'
const DEEPSEEK_MODEL = envFile.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'

const PONG = 'Reply with the single word pong.'
const picker = '[data-testid="model-picker"]'
const errorBar = '[data-testid="error-bar"]'

async function thinkingOff(win: Page): Promise<void> {
  await win.selectOption('[data-testid="thinking-picker"]', 'off')
  await expect(win.locator('[data-testid="thinking-picker"]')).toHaveValue('off')
}

test.describe('Stage 9.1: two keys and routing by model id', () => {
  test('1. Settings > Key shows both keys as Set', async () => {
    const { app, win } = await launchApp()
    try {
      await win.click('[data-testid="settings-button"]')
      await win.locator('[data-testid="settings-dialog"]').getByRole('button', { name: 'Keys', exact: true }).click()
      await expect(win.locator('[data-testid="key-status-openrouter"]')).toHaveText('Set')
      await expect(win.locator('[data-testid="key-status-deepseek"]')).toHaveText('Set')
    } finally {
      await app.close()
    }
  })

  test('2. a new chat uses DEFAULT_MODEL and it answers', async () => {
    const { app, win } = await launchApp()
    try {
      await expect(win.locator(picker)).toHaveValue(DEFAULT_MODEL)
      await thinkingOff(win)
      await sendPrompt(win, PONG)
      await waitForRunEnd(win)
      expect((await lastAssistantText(win)).toLowerCase()).toContain('pong')
    } finally {
      await app.close()
    }
  })

  test('3. deepseek-flash answers through DeepSeek and its cost is counted', async () => {
    const { app, win } = await launchApp()
    try {
      await win.selectOption(picker, DEEPSEEK_MODEL)                     // waits until the picker lists it
      await expect(win.locator(picker)).toHaveValue(DEEPSEEK_MODEL)
      await thinkingOff(win)
      await sendPrompt(win, PONG)
      await waitForRunEnd(win)
      expect((await lastAssistantText(win)).toLowerCase()).toContain('pong')

      const entry = (await win.evaluate(() => window.api.chats.list()))[0]
      expect(entry.usage.costUsd).toBeGreaterThan(0)
      const chat = await win.evaluate((id) => window.api.chats.get(id), entry.id)
      expect(chat.model).toBe(DEEPSEEK_MODEL)
      const replies = chat.messages.flatMap((m) => (m.role === 'assistant' ? [m] : []))
      expect(replies.at(-1)?.usage?.costUsd ?? 0).toBeGreaterThan(0)       // the reply itself, not only the title call
    } finally {
      await app.close()
    }
  })

  test('4. a wrong key: each provider gives its own 401 text', async () => {
    expect(DEFAULT_MODEL, 'DEFAULT_MODEL in .env must be an OpenRouter id (with a "/") for this test').toContain('/')
    const { app, win } = await launchApp({ env: { DSD_TEST_FAKE_KEY: '1' } })
    try {
      await sendPrompt(win, 'hi')
      await expect(win.locator(errorBar)).toHaveText(MSG_401_OPENROUTER, { timeout: 60_000 })
      await win.selectOption(picker, DEEPSEEK_MODEL)
      await expect(win.locator(picker)).toHaveValue(DEEPSEEK_MODEL)
      await sendPrompt(win, 'hi')
      await expect(win.locator(errorBar)).toHaveText(MSG_401_DEEPSEEK, { timeout: 60_000 })
    } finally {
      await app.close()
    }
  })
})
