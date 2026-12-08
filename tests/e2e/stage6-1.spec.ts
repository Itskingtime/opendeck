import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, tempDir, waitForRunEnd } from './helpers'

// One app for the whole file, thinking off; each case works in a chat of its own.
test.describe.configure({ mode: 'serial' })
const fixture = (name: string): string => join(process.cwd(), 'tests', 'fixtures', 'generated', name)
let app: ElectronApplication
let win: Page

async function attachAndAsk(file: string, question: string): Promise<string> {
  await win.keyboard.press('Control+n')
  await win.selectOption('[data-testid="thinking-picker"]', 'off')
  await win.setInputFiles('[data-testid="attach-input"]', [fixture(file)])
  await expect(win.locator('[data-testid="file-chip"]').first()).toContainText(file, { timeout: 30_000 })
  await sendPrompt(win, question)
  await waitForRunEnd(win)
  return (await lastAssistantText(win)).toUpperCase()
}

test.describe('Stage 6.1: file attachments', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir: tempDir() }))
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. a PDF with text', async () => {
    expect(await attachAndAsk('text.pdf', 'What is the secret word in the attached file? One word.')).toContain('PELICAN')
  })

  test('2. a scanned PDF is read from its page pictures', async () => {
    await win.keyboard.press('Control+n')
    await win.selectOption('[data-testid="thinking-picker"]', 'off')
    await win.setInputFiles('[data-testid="attach-input"]', [fixture('scanned.pdf')])
    await expect(win.locator('[data-testid="file-chip"]').first()).toContainText('as images', { timeout: 60_000 })
    await sendPrompt(win, 'What number is written in the attached document? Digits only.')
    await waitForRunEnd(win)
    expect(await lastAssistantText(win)).toContain('7421')
  })

  test('3. a Word document', async () => {
    expect(await attachAndAsk('note.docx', 'What fruit is named in the attached file? One word.')).toContain('MANGO')
  })

  test('4. read_file reads a PDF by itself', async () => {
    const r = await win.evaluate((path) => window.api.debug.runTool('read_file', { path }), fixture('text.pdf'))
    expect(r.isError).toBe(false)
    expect(r.content).toContain('PELICAN')
  })
})
