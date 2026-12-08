import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { pick, TEST_MODELS } from '../live/openrouterModels'
import { lastAssistantText, launchApp, sendPrompt, setSettings, tempDir, useModel, waitForRunEnd } from './helpers'

// Only model names are used from .env; a key is never read here.
const envFile = parseEnv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
const DEFAULT_MODEL = envFile.DEFAULT_MODEL?.trim() || envFile.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'

// Both cases are one chat in one data folder, in a working folder with two files.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
const W = tempDir('dsd-e2e-work-')
let app: ElectronApplication
let win: Page
const picker = '[data-testid="model-picker"]'

test.describe('Stage 9.3: thinking passed back across tool steps', () => {
  test.beforeAll(async () => {
    writeFileSync(join(W, 'one.txt'), '1')
    writeFileSync(join(W, 'two.txt'), '2')
    ;({ app, win } = await launchApp({ dataDir }))
    await setSettings(win, { defaultWorkingFolder: W, agent: { askBeforeBigTasks: false } })
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. a model that always thinks uses a tool over a thinking step and reports', async () => {
    const { models, error } = await win.evaluate(() => window.api.models.catalog())
    expect(error, 'the model catalog must load').toBeNull()
    await useModel(win, pick(models, TEST_MODELS.reasoningTools, 'reasoningTools'))
    await win.selectOption('[data-testid="thinking-picker"]', 'low')
    await sendPrompt(win, 'Use list_folder on the working folder, then tell me how many files it has. Answer with the number.')
    await waitForRunEnd(win)
    await expect(win.locator('[data-testid="tool-block"][data-tool="list_folder"]').first()).toBeVisible()
    expect(await lastAssistantText(win)).toContain('2')
    await expect(win.locator('[data-testid="error-bar"]')).toHaveCount(0)
  })

  test('2. the same chat goes on with DEFAULT_MODEL and writes a file', async () => {
    await win.selectOption(picker, DEFAULT_MODEL)
    await expect(win.locator(picker)).toHaveValue(DEFAULT_MODEL)
    await sendPrompt(win, 'Now use write_file to create done.txt containing ok, then say finished.')
    await waitForRunEnd(win)
    expect(existsSync(join(W, 'done.txt'))).toBe(true)
    expect(readFileSync(join(W, 'done.txt'), 'utf8')).toContain('ok')
    expect((await lastAssistantText(win)).toLowerCase()).toContain('finished')
    await expect(win.locator('[data-testid="error-bar"]')).toHaveCount(0)
  })
})
