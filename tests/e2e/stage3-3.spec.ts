import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, sendPrompt, tempDir, waitForRunEnd } from './helpers'

const fixture = (name: string): string => join(process.cwd(), 'tests', 'fixtures', 'generated', name)

test.describe('Stage 3.3: export chat to Markdown', () => {
  test('the chat and its picture are written next to each other', async () => {
    const outDir = join(tempDir('dsd-e2e-out-'), 'out')
    const file = join(outDir, 'chat.md')
    const { app, win } = await launchApp()
    try {
      await win.selectOption('[data-testid="thinking-picker"]', 'off')
      await win.setInputFiles('[data-testid="attach-input"]', [fixture('red.png'), fixture('blue.jpg')])
      await expect(win.locator('[data-testid="image-thumb"]')).toHaveCount(2)
      await win.locator('[data-testid="image-thumb-remove"]').nth(1).click()
      await sendPrompt(win, 'What color is the attached image? Answer with one word.')
      await waitForRunEnd(win)
      await expect(win.locator('[data-testid="message-assistant"]').last()).toContainText(/red/i)

      const chatId = (await win.evaluate(() => window.api.chats.list()))[0].id
      const saved = await win.evaluate(({ id, target }) => window.api.chats.exportMarkdown(id, target), { id: chatId, target: file })
      expect(saved).toEqual({ file })

      const md = readFileSync(file, 'utf8')
      expect(md).toContain('## You')
      expect(md).toContain('## Assistant')
      expect(md).toContain('](chat_images/')
      expect(md).toMatch(/^# .+\n\nExported \d{4}-\d\d-\d\d · model .+ · [\d,]+ tokens · \$\d+\.\d{4}\n/)
      expect(md).toContain('![red.png](chat_images/1-red.png)')
      const images = readdirSync(join(outDir, 'chat_images'))
      expect(images).toEqual(['1-red.png'])
      expect(statSync(join(outDir, 'chat_images', images[0])).size).toBeGreaterThan(0)

      // A chat without pictures gets no images folder; the header menu offers the export.
      const plainFile = join(outDir, 'plain', 'notes.md')
      await win.keyboard.press('Control+n')
      await sendPrompt(win, 'Reply with the word kiwi.')
      await waitForRunEnd(win)
      await win.locator('[data-testid="chat-menu"]').click()
      await expect(win.getByRole('menuitem', { name: 'Export to Markdown' })).toBeEnabled()
      await win.keyboard.press('Escape')
      const kiwiId = (await win.evaluate(() => window.api.chats.list()))[0].id
      expect(kiwiId).not.toBe(chatId)
      await win.evaluate(({ id, target }) => window.api.chats.exportMarkdown(id, target), { id: kiwiId, target: plainFile })
      const plain = readFileSync(plainFile, 'utf8')
      expect(plain).toMatch(/## You\n\nReply with the word kiwi\./)
      expect(plain).toMatch(/## Assistant\n\n[\s\S]*kiwi/i)
      expect(existsSync(join(outDir, 'plain', 'notes_images'))).toBe(false)
    } finally {
      await app.close()
    }
  })
})
