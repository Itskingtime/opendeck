import { expect, test } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, setSettings, waitForRunEnd } from './helpers'

test.describe('Stage 4.4: auto-summarize', () => {
  test('1. older messages are summarized and the AI still knows the first topic', async () => {
    test.setTimeout(420_000)
    const { app, win } = await launchApp()
    try {
      await win.selectOption('[data-testid="thinking-picker"]', 'off')
      await setSettings(win, { context: { maxContextTokens: 6000 } })
      for (const topic of ['tea', 'coffee', 'bread', 'rice']) {
        await sendPrompt(win, `Write about 500 words about the history of ${topic}. Plain text.`)
        await waitForRunEnd(win)
      }
      await sendPrompt(win, 'What was the first topic I asked about? One word.')
      await waitForRunEnd(win)

      await expect(win.locator('[data-testid="summary-divider"]').first()).toBeVisible()
      await expect(win.locator('[data-testid="notice"]').filter({ hasText: /summarized/ }).first()).toBeVisible()
      expect((await lastAssistantText(win)).toLowerCase()).toContain('tea')
    } finally {
      await app.close()
    }
  })
})
