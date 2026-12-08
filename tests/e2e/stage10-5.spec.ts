import { expect, test } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, setSettings, waitForRunEnd } from './helpers'

test.describe('Stage 10.5: web search through OpenRouter', () => {
  test('1. web_search uses OpenRouter search and the reply names the site', async () => {
    const { app, win } = await launchApp()
    try {
      await setSettings(win, { web: { searchProvider: 'openrouter' } })
      await sendPrompt(win, 'Use web_search to find the OpenRouter homepage, then reply with its address only.')
      await waitForRunEnd(win)
      await expect(win.locator('[data-testid="tool-block"][data-tool="web_search"]').first()).toBeVisible()
      const chatId = (await win.evaluate(() => window.api.chats.list()))[0].id
      const chat = await win.evaluate((id) => window.api.chats.get(id), chatId)
      expect(chat.messages.some((m) => m.role === 'tool' && m.name === 'web_search' && m.content.includes('Source: OpenRouter search'))).toBe(true)
      expect((await lastAssistantText(win)).toLowerCase()).toContain('openrouter.ai')
    } finally {
      await app.close()
    }
  })
})
