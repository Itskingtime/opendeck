import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, waitForRunEnd } from './helpers'

// Only model names are used from .env; a key is never read here.
const envFile = parseEnv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
// A new chat uses DEFAULT_MODEL, and a model id with a "/" goes to OpenRouter: that provider's 401 text is what a wrong key shows.
const defaultModel = envFile.DEFAULT_MODEL?.trim() || envFile.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'
const MSG_401 = defaultModel.includes('/')
  ? 'OpenRouter rejected the API key (401). Change it in Settings > Keys.'
  : 'DeepSeek rejected the API key (401). Change it in Settings > Keys.'

// Added to prompts that must be answered as text: the model has tools since Stage 4 and may otherwise run PowerShell instead (NOTES.md).
const NO_TOOLS = ' Do not use any tools; answer in the chat.'
const thinkingPicker = '[data-testid="thinking-picker"]'
const lastReply = (win: Page) => win.locator('[data-testid="message-assistant"]').last()

async function chooseThinking(win: Page, level: 'off' | 'low' | 'high' | 'max') {
  await win.selectOption(thinkingPicker, level)
  await expect(win.locator(thinkingPicker)).toHaveValue(level)
}

test.describe('Stage 1.3: streaming chat UI', () => {
  test('1. the reply streams in pieces', async () => {
    const { app, win } = await launchApp()
    try {
      await chooseThinking(win, 'off')
      await sendPrompt(win, 'Count from 1 to 150, one number per line.' + NO_TOOLS)   // 150, not 40: a short reply arrives in only 2 to 4 bursts (NOTES.md, Stage 1.3)
      const reply = lastReply(win)
      await expect(reply).toBeAttached({ timeout: 30_000 })
      const lengths = new Set<number>()
      const started = Date.now()
      let status: string | null = 'streaming'
      while (status === 'streaming') {
        if (Date.now() - started > 120_000) throw new Error('The reply did not finish in 2 minutes.')
        status = await reply.getAttribute('data-status')
        const length = (await reply.innerText()).trim().length
        if (status === 'streaming' && length > 0) lengths.add(length)
        await win.waitForTimeout(20)   // not 100: this provider streams a short reply in about 0.3 s (NOTES.md, Stage 1.3)
      }
      expect(status).toBe('done')
      expect(lengths.size).toBeGreaterThanOrEqual(3)
      expect(await lastAssistantText(win)).toContain('40')
    } finally {
      await app.close()
    }
  })

  test('2. Markdown: table, colored code, copy button', async () => {
    const { app, win } = await launchApp()
    try {
      await chooseThinking(win, 'off')
      await sendPrompt(win, 'Reply with only: a markdown table with columns Name and Age and two rows, then a python code block that prints hi.')
      await waitForRunEnd(win)
      const reply = lastReply(win)
      await expect(reply.locator('table')).toBeVisible()
      await expect(reply.locator('pre code.hljs')).toBeVisible()
      const copy = reply.locator('[data-testid="code-copy"]')
      await expect(copy).toBeVisible()
      await copy.click()
      const copied = await win.evaluate(() => navigator.clipboard.readText())
      expect(copied).toContain('print')
    } finally {
      await app.close()
    }
  })

  test('3. thinking: block, answer, and the thinking text on click', async () => {
    const { app, win } = await launchApp()
    try {
      await chooseThinking(win, 'high')
      // A puzzle, not 12*13: with tools offered the model does not think about a trivial sum at all (NOTES.md).
      await sendPrompt(win, 'A shop sells pens in packs of 7 and packs of 12. What is the largest number of pens you cannot buy exactly? Answer with the number only.')
      await waitForRunEnd(win)
      const block = win.locator('[data-testid="thinking-block"]').last()
      await expect(block).toBeVisible()
      expect(await lastAssistantText(win)).toContain('65')
      await block.click()
      await expect(block.locator('div.whitespace-pre-wrap')).toHaveText(/\S/)
    } finally {
      await app.close()
    }
  })

  test('4. Stop ends the reply within 3 seconds', async () => {
    const { app, win } = await launchApp()
    try {
      await chooseThinking(win, 'off')
      await sendPrompt(win, 'Write the numbers from 1 to 400, one per line.' + NO_TOOLS)
      const reply = lastReply(win)
      await expect.poll(async () => (await reply.innerText()).trim().length, { timeout: 60_000 }).toBeGreaterThan(20)
      await win.click('[data-testid="stop-button"]')
      await expect(reply).toHaveAttribute('data-status', 'stopped', { timeout: 3_000 })
      await expect(win.locator('[data-testid="send-button"]')).toBeVisible({ timeout: 3_000 })
      await expect(win.locator('[data-testid="composer-input"]')).toBeEnabled()
    } finally {
      await app.close()
    }
  })

  test('5. a wrong key shows the 401 message', async () => {
    const { app, win } = await launchApp({ env: { DSD_TEST_FAKE_KEY: '1' } })
    try {
      await sendPrompt(win, 'hi')
      await expect(win.locator('[data-testid="error-bar"]')).toHaveText(MSG_401, { timeout: 60_000 })
    } finally {
      await app.close()
    }
  })

  test('6. no key shows "No API key."', async () => {
    const { app, win } = await launchApp({ env: { DSD_TEST_NO_KEY: '1' } })
    try {
      await sendPrompt(win, 'hi')
      await expect(win.locator('[data-testid="error-bar"]')).toHaveText(/^No API key\./, { timeout: 30_000 })
    } finally {
      await app.close()
    }
  })

  test('7. the window is dark only', async () => {
    const { app, win } = await launchApp()
    try {
      await expect(win.locator('html')).toHaveClass(/\bdark\b/)
      await expect(win.locator('[data-testid="theme-toggle"]')).toHaveCount(0)
      const body = await win.evaluate(() => ({
        background: getComputedStyle(document.body).backgroundColor,
        font: getComputedStyle(document.body).fontFamily
      }))
      expect(body.background).toBe('rgb(0, 0, 0)')
      expect(body.font.startsWith('"Geist Variable"')).toBe(true)
    } finally {
      await app.close()
    }
  })

  test('8. the model picker lists the two models from .env', async () => {
    expect(envFile.DEEPSEEK_MODEL).toBeTruthy()
    expect(envFile.DEEPSEEK_REASONER_MODEL).toBeTruthy()
    const { app, win } = await launchApp()
    try {
      const values = () => win.locator('[data-testid="model-picker"] option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value))
      await expect.poll(values, { timeout: 30_000 }).toEqual(expect.arrayContaining([envFile.DEEPSEEK_MODEL, envFile.DEEPSEEK_REASONER_MODEL]))
    } finally {
      await app.close()
    }
  })
})
