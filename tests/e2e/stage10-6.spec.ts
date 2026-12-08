import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, tempDir, waitForRunEnd } from './helpers'

// The packaged app made by `npm run dist` (OD §7). One app on a temp data folder; the cases build on each other.
// No key is ever read here: the app reads .env itself when case 2 asks it to (debug:saveKeysFromEnv).
const exe = join(process.cwd(), 'release', 'win-unpacked', 'OpenDeck.exe')
const fixture = join(process.cwd(), 'tests', 'fixtures', 'generated', 'text.pdf')
test.describe.configure({ mode: 'serial' })
let app: ElectronApplication
let win: Page
const id = (testId: string) => win.locator(`[data-testid="${testId}"]`)

test.describe('Stage 10.6: the installed app', () => {
  test.skip(!existsSync(exe), 'release\\win-unpacked\\OpenDeck.exe is missing: run npm run dist first')

  test.beforeAll(async () => {
    if (!existsSync(exe)) return
    ;({ app, win } = await launchApp({ executablePath: exe, setup: true, dataDir: tempDir(), env: { DSD_TEST_ENV_FILE: join(process.cwd(), '.env') } }))
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. it is OpenDeck and asks for a key: the packaged app reads no .env', async () => {
    expect(await win.title()).toBe('OpenDeck')
    expect(await app.evaluate(({ app: a }) => a.isPackaged)).toBe(true)
    await expect(id('setup-screen')).toBeVisible()
  })

  test('2. a saved key is enough to get a reply', async () => {
    expect((await win.evaluate(() => window.api.debug.saveKeysFromEnv())).saved).toContain('openrouter')
    await win.reload()
    await win.waitForSelector('[data-testid="composer-input"]', { timeout: 30_000 })
    await sendPrompt(win, 'Say ok.')
    await waitForRunEnd(win)
    expect(await lastAssistantText(win)).not.toBe('')
    await expect(id('error-bar')).toHaveCount(0)
  })

  test('3. the native parts load and a terminal opens', async () => {
    expect(await win.evaluate(() => window.api.debug.nativeCheck())).toEqual({ pty: 'ok', koffi: 'ok', sharp: 'ok' })
    await id('terminal-button').click()
    await expect(id('terminal-tab').first()).toBeVisible()
  })

  test('4. a PDF is read (pdf.js runs from app.asar.unpacked)', async () => {
    const r = await win.evaluate((path) => window.api.debug.runTool('read_file', { path }), fixture)
    expect(r.content).toContain('PELICAN')
    expect(r.isError).toBe(false)
  })
})
