import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, tempDir, waitForRunEnd } from './helpers'

// No key is ever read here: the app reads .env itself when a case asks it to (debug:saveKeysFromEnv).
const noEnvFile = { DSD_TEST_IGNORE_ENV_FILE: '1' }                       // like the installed app
const id = (win: Page, testId: string) => win.locator(`[data-testid="${testId}"]`)
const openKeys = async (win: Page): Promise<void> => {
  await id(win, 'settings-button').click()
  await id(win, 'settings-dialog').getByRole('button', { name: 'Keys', exact: true }).click()
}
/** Starts as a first-time user would, on the given data folder (or a new one). */
const start = (dataDir?: string, env: Record<string, string> = {}) => launchApp({ dataDir, setup: true, env: { ...noEnvFile, ...env } })

test.describe('Stage 10.4: keys in the app', () => {
  test.describe.configure({ mode: 'serial' })
  const dir = tempDir()                                                    // cases 2 and 3 share it

  test('1. a first start shows the setup screen; a wrong key is refused; Skip leads to the chat', async () => {
    const { app, win } = await start()
    try {
      await expect(id(win, 'setup-screen')).toBeVisible()
      await expect(id(win, 'chats-tab')).toBeHidden()
      await id(win, 'setup-continue').click()
      await expect(id(win, 'setup-error')).toHaveText('Paste your OpenRouter key first.')
      await id(win, 'setup-key-input').fill('sk-or-v1-not-a-real-key-for-tests-only-000000')
      await id(win, 'setup-continue').click()
      await expect(id(win, 'setup-error')).toHaveText('OpenRouter says this key is not valid.', { timeout: 30_000 })
      await id(win, 'setup-skip').click()
      await expect(id(win, 'composer-input')).toBeVisible()
      await sendPrompt(win, 'hi')
      await expect(id(win, 'error-bar')).toHaveText(/^No API key\./, { timeout: 30_000 })
    } finally {
      await app.close()
    }
  })

  test('2. saved keys are used at once and are still there after a restart', async () => {
    const first = await start(dir, { DSD_TEST_ENV_FILE: join(process.cwd(), '.env') })
    try {
      await expect(id(first.win, 'setup-screen')).toBeVisible()
      expect((await first.win.evaluate(() => window.api.keys.status())).canSave).toBe(true)
      expect((await first.win.evaluate(() => window.api.debug.saveKeysFromEnv())).saved).toEqual(['openrouter', 'deepseek'])
      expect(existsSync(join(dir, 'keys.json'))).toBe(true)
      await first.win.reload()
      await first.win.waitForSelector('[data-testid="composer-input"]', { timeout: 30_000 })
      await expect(id(first.win, 'setup-screen')).toHaveCount(0)
      await sendPrompt(first.win, 'Say ok.')
      await waitForRunEnd(first.win)
      expect(await lastAssistantText(first.win)).not.toBe('')
    } finally {
      await first.app.close()
    }

    const again = await start(dir)
    try {
      await expect(id(again.win, 'composer-input')).toBeVisible()
      await expect(id(again.win, 'setup-screen')).toHaveCount(0)
      await openKeys(again.win)
      await expect(id(again.win, 'key-status-openrouter')).toHaveText('Set')
      await expect(id(again.win, 'key-source-openrouter')).toHaveText('Saved on this PC')
      await expect(id(again.win, 'env-reload')).toBeVisible()               // still running from source
    } finally {
      await again.app.close()
    }
  })

  test('3. removing both keys brings the setup screen back', async () => {
    const first = await start(dir)
    try {
      await openKeys(first.win)
      for (const [name, label] of [['openrouter', 'OpenRouter'], ['deepseek', 'DeepSeek']]) {
        await id(first.win, `key-remove-${name}`).click()
        await expect(id(first.win, 'confirm-dialog')).toContainText(`Remove the saved ${label} key from this PC?`)
        await id(first.win, 'confirm-ok').click()
        await expect(id(first.win, `key-status-${name}`)).toHaveText('Missing')
        await expect(id(first.win, `key-remove-${name}`)).toHaveCount(0)
      }
    } finally {
      await first.app.close()
    }

    const again = await start(dir)
    try {
      await expect(id(again.win, 'setup-screen')).toBeVisible()
    } finally {
      await again.app.close()
    }
  })

  test('4. a saved key that this PC cannot read is asked for again', async () => {
    const other = tempDir()
    writeFileSync(join(other, 'keys.json'), '{"version":1,"openrouter":"AAAA"}')
    const { app, win } = await start(other)
    try {
      await expect(id(win, 'setup-screen')).toBeVisible()
      await expect(id(win, 'setup-note')).toContainText("can't be read")
    } finally {
      await app.close()
    }
  })

  test('5. a run from source says its keys come from .env and can reload it', async () => {
    const { app, win } = await launchApp()
    try {
      await openKeys(win)
      await expect(id(win, 'key-source-openrouter')).toHaveText('From .env (running from source)')
      await expect(id(win, 'env-reload')).toBeVisible()
    } finally {
      await app.close()
    }
  })
})
