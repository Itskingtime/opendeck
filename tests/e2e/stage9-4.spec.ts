import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test } from '@playwright/test'
import { launchApp, sendPrompt, waitForRunEnd } from './helpers'

// Only model names are used from .env; a key is never read here.
const envFile = parseEnv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
const DEFAULT_MODEL = envFile.DEFAULT_MODEL?.trim() || envFile.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'

test.describe('Stage 9.4: the app\'s own speed and cost numbers', () => {
  test('two replies are counted with their cost, and the last one shows its speed and delay on hover', async () => {
    const { app, win } = await launchApp()
    try {
      await win.selectOption('[data-testid="thinking-picker"]', 'off')
      await expect(win.locator('[data-testid="model-picker"]')).toHaveValue(DEFAULT_MODEL)
      for (let i = 0; i < 2; i++) {
        await sendPrompt(win, 'Count from 1 to 60 separated by spaces.')
        await waitForRunEnd(win)
      }
      const stats = await win.evaluate(() => window.api.models.stats())
      const mine = stats.perModel[DEFAULT_MODEL]
      expect(mine.replies).toBe(2)
      expect(mine.runs).toBe(2)
      expect(mine.costUsd).toBeGreaterThan(0)
      const hover = await win.locator('[data-testid="message-assistant"]').last().locator('xpath=..').getAttribute('title')
      expect(hover).toContain('tok/s')
      expect(hover).toContain('first word')
    } finally {
      await app.close()
    }
  })
})
