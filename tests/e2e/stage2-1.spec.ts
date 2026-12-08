import { expect, test } from '@playwright/test'
import { launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

test.describe('Stage 2.1: JSON storage', () => {
  test('1. a chat survives a restart', async () => {
    const dataDir = tempDir()
    const first = await launchApp({ dataDir })
    try {
      await first.win.selectOption('[data-testid="thinking-picker"]', 'off')
      await sendPrompt(first.win, 'Reply with the word apple.')
      await waitForRunEnd(first.win)
    } finally {
      await first.app.close()
    }

    const second = await launchApp({ dataDir })
    try {
      const list = await second.win.evaluate(() => window.api.chats.list())
      expect(list).toHaveLength(1)
      await expect(second.win.locator('[data-testid="message-user"]')).toHaveCount(1)
      await expect(second.win.locator('[data-testid="message-assistant"]').last()).toContainText(/apple/i)
    } finally {
      await second.app.close()
    }
  })

  test('2. settings survive a restart', async () => {
    const dataDir = tempDir()
    const first = await launchApp({ dataDir })
    try {
      await setSettings(first.win, { systemPrompt: 'Answer briefly.' })
    } finally {
      await first.app.close()
    }

    const second = await launchApp({ dataDir })
    try {
      const settings = await second.win.evaluate(() => window.api.settings.get())
      expect(settings.systemPrompt).toBe('Answer briefly.')
    } finally {
      await second.app.close()
    }
  })
})
