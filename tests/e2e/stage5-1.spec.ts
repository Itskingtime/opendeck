import { expect, test, type Page } from '@playwright/test'
import { launchApp } from './helpers'

const rows = (win: Page) => win.locator('[data-testid="terminal-panel"] .xterm-rows:visible')
const count = async (win: Page, word: string): Promise<number> => ((await rows(win).innerText()).match(new RegExp(word, 'g')) ?? []).length

async function type(win: Page, text: string): Promise<void> {
  await win.locator('[data-testid="terminal-panel"] .xterm-screen:visible').click()
  await win.keyboard.type(text)
  await win.keyboard.press('Enter')
}

test.describe('Stage 5.1: terminal panel', () => {
  test('1. tabs, typing, a second shell, closing and hiding', async () => {
    test.setTimeout(120_000)
    const { app, win } = await launchApp()
    try {
      const tabs = win.locator('[data-testid="terminal-tab"]')
      await expect(win.locator('[data-testid="terminal-panel"]')).toBeHidden()
      await win.keyboard.press('Control+Backquote')
      await expect(win.locator('[data-testid="terminal-panel"]')).toBeVisible()
      await expect(win.locator('[data-testid="terminal-tab"][data-kind="user"]')).toHaveCount(1)

      // the typed command and its output: the word shows up twice
      await type(win, 'echo dsd-term-test')
      await expect.poll(() => count(win, 'dsd-term-test'), { timeout: 10_000 }).toBeGreaterThanOrEqual(2)

      // a Command Prompt tab next to it
      await win.click('[data-testid="terminal-new"]')
      await win.click('[data-testid="terminal-new-cmd"]')
      await expect(tabs).toHaveCount(2)
      await type(win, 'echo %OS%')
      await expect.poll(async () => (await rows(win).innerText()).includes('Windows_NT'), { timeout: 10_000 }).toBe(true)

      // closing it leaves the first tab
      await win.locator('[data-testid="terminal-tab"][aria-selected="true"] [data-testid="terminal-close"]').click()
      await expect(tabs).toHaveCount(1)

      // Git Bash is installed on this PC, so its entry in the menu is enabled
      await win.click('[data-testid="terminal-new"]')
      await expect(win.locator('[data-testid="terminal-new-gitbash"]')).toBeEnabled()
      await win.click('[data-testid="terminal-new"]')                               // closes the menu again

      await win.keyboard.press('Control+Backquote')
      await expect(win.locator('[data-testid="terminal-panel"]')).toBeHidden()
    } finally {
      await app.close()
    }
  })
})
