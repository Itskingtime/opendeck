import { expect, test, type Page } from '@playwright/test'
import { pick, TEST_MODELS } from '../live/openrouterModels'
import { lastAssistantText, launchApp, sendPrompt, useModel, waitForRunEnd } from './helpers'

/** The id of a test model: the preferred one, or the cheapest with the same abilities (R-OR2). */
async function idFor(win: Page, name: keyof typeof TEST_MODELS): Promise<string> {
  const { models, error } = await win.evaluate(() => window.api.models.catalog())
  expect(error, 'the model catalog must load').toBeNull()
  return pick(models, TEST_MODELS[name], name)
}

test.describe('Stage 9.2: catalog, model abilities and the request', () => {
  test('1. a model without tools: thinking is not available, it only chats, and a notice says so', async () => {
    const { app, win } = await launchApp()
    try {
      await useModel(win, await idFor(win, 'noTools'))
      const thinking = win.locator('[data-testid="thinking-picker"]')
      await expect(thinking).toBeDisabled()
      await expect(thinking).toHaveText('Thinking: not available')
      await sendPrompt(win, 'Say hello in one word.')
      await waitForRunEnd(win)
      expect((await lastAssistantText(win)).length).toBeGreaterThan(0)
      await expect(win.locator('[data-testid="notice"]', { hasText: "This model can't use tools, so it can only chat." })).toBeVisible()
    } finally {
      await app.close()
    }
  })

  test('2. a model that always thinks: "off" cannot be chosen, and it answers at low', async () => {
    const { app, win } = await launchApp()
    try {
      await useModel(win, await idFor(win, 'reasoningTools'))
      await expect(win.locator('[data-testid="thinking-picker"] option[value="off"]')).toBeDisabled()
      await win.selectOption('[data-testid="thinking-picker"]', 'low')
      await sendPrompt(win, 'What is 17*23? Answer with the number only.')
      await waitForRunEnd(win)
      expect(await lastAssistantText(win)).toContain('391')
    } finally {
      await app.close()
    }
  })

  test('3. a text-only model cannot take control', async () => {
    const { app, win } = await launchApp()
    try {
      await useModel(win, await idFor(win, 'noReasoning'))
      const toggle = win.locator('[data-testid="take-control-toggle"]')
      await expect(toggle).toBeDisabled()
      expect(await toggle.getAttribute('title')).toMatch(/^Needs a model that can read images/)
    } finally {
      await app.close()
    }
  })
})
