import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// One data folder for the whole file; the cases run in order.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
let idA = ''   // the capybara chat
let idB = ''   // the zebra chat

const items = (win: Page) => win.locator('[data-testid="chat-item"]')
const row = (win: Page, id: string) => win.locator(`[data-testid="chat-item"][data-chat-id="${id}"]`)
async function openMenu(win: Page, id: string) {
  await row(win, id).hover()
  await row(win, id).locator('[data-testid="chat-item-menu"]').click()
}

test.describe('Stage 2.2: sidebar, search, rename, delete, pin, auto-title', () => {
  test('1. two chats appear and get titles', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      await setSettings(win, { defaultThinking: 'off' })
      await win.selectOption('[data-testid="thinking-picker"]', 'off')
      await sendPrompt(win, 'My favorite animal is the capybara. Reply with OK.')
      await waitForRunEnd(win)
      await win.keyboard.press('Control+n')
      await expect(win.locator('[data-testid="message-user"]')).toHaveCount(0)
      await expect(win.locator('[data-testid="thinking-picker"]')).toHaveValue('off')
      await sendPrompt(win, 'Reply with the word zebra.')
      await waitForRunEnd(win)
      await expect(items(win)).toHaveCount(2)
      await expect.poll(async () => (await items(win).allInnerTexts()).some((t) => t.includes('New chat')), { timeout: 45_000 }).toBe(false)
      idA = (await win.evaluate(() => window.api.chats.search('capybara')))[0].chatId
      idB = (await win.evaluate(() => window.api.chats.list())).map((e) => e.id).find((id) => id !== idA) ?? ''
      expect(idB).not.toBe('')
    } finally {
      await app.close()
    }
  })

  test('2. rename a chat; it is still renamed after a restart', async () => {
    const first = await launchApp({ dataDir })
    try {
      await openMenu(first.win, idA)
      await first.win.getByRole('menuitem', { name: 'Rename' }).click()
      await first.win.locator('[data-testid="chat-rename-input"]').fill('Renamed chat')
      await first.win.keyboard.press('Enter')
      await expect(row(first.win, idA)).toContainText('Renamed chat')
    } finally {
      await first.app.close()
    }
    const second = await launchApp({ dataDir })
    try {
      await expect(items(second.win).filter({ hasText: 'Renamed chat' })).toHaveCount(1)
    } finally {
      await second.app.close()
    }
  })

  test('3. pin a chat: it moves to the pinned section', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      await openMenu(win, idB)
      await win.locator('[data-testid="chat-pin"]').click()
      await expect(win.locator(`[data-testid="pinned-section"] [data-chat-id="${idB}"]`)).toBeVisible()
    } finally {
      await app.close()
    }
  })

  test('4. Ctrl+K finds a chat by what was said in it', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      await win.keyboard.press('Control+k')
      await win.locator('[data-testid="search-input"]').fill('capybara')
      await expect(win.locator('[data-testid="search-result"]').first()).toBeVisible()
      await win.keyboard.press('Enter')
      await expect(win.locator('[data-testid="search-dialog"]')).toBeHidden()
      await expect(win.locator('[data-testid="message-user"]').first()).toContainText('capybara')
    } finally {
      await app.close()
    }
  })

  test('5. delete a chat: it moves to the trash folder', async () => {
    const { app, win } = await launchApp({ dataDir })
    try {
      await openMenu(win, idB)
      await win.locator('[data-testid="chat-delete"]').click()
      await win.locator('[data-testid="confirm-ok"]').click()
      await expect(items(win)).toHaveCount(1)
      expect(existsSync(join(dataDir, 'trash', idB))).toBe(true)
      expect(existsSync(join(dataDir, 'chats', `${idB}.json`))).toBe(false)
    } finally {
      await app.close()
    }
  })

  test('6. an empty new chat is not listed, also after a restart', async () => {
    const first = await launchApp({ dataDir })
    try {
      await first.win.keyboard.press('Control+n')
      await expect(first.win.locator('[data-testid="message-user"]')).toHaveCount(0)
      await expect(items(first.win)).toHaveCount(1)
    } finally {
      await first.app.close()
    }
    const second = await launchApp({ dataDir })
    try {
      await expect(items(second.win)).toHaveCount(1)
    } finally {
      await second.app.close()
    }
  })
})
