import { _electron as electron, type ElectronApplication, type Page, expect } from '@playwright/test'
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'
import type { Api } from '@shared/api'

// Typing only: the renderer's own declaration lives in src/renderer/src/env.d.ts (a different tsconfig).
declare global { interface Window { api: Api } }

export function tempDir(prefix = 'dsd-e2e-'): string { return mkdtempSync(join(tmpdir(), prefix)) }

/**
 * Starts the app on a temp data folder. The setup screen is off unless `setup` is true. `executablePath` starts a packaged
 * OpenDeck.exe instead of the project (Stage 10.6).
 */
export async function launchApp(o: { dataDir?: string; env?: Record<string, string>; setup?: boolean; executablePath?: string } = {}) {
  const dataDir = o.dataDir ?? tempDir()
  const app = await electron.launch({ args: o.executablePath ? [] : ['.'], cwd: process.cwd(), executablePath: o.executablePath,
    env: { ...process.env, DSD_DATA_DIR: dataDir, DSD_DEBUG_TOOLS: '1', ...(o.setup ? {} : { DSD_TEST_NO_SETUP: '1' }), ...(o.env ?? {}) } as Record<string, string> })
  const win = await app.firstWindow()
  await win.waitForSelector(o.setup ? '[data-testid="composer-input"], [data-testid="setup-screen"]' : '[data-testid="composer-input"]', { timeout: 30_000 })
  // The AI's tools must not start in the user's home folder. A folder the data folder already has is kept; a test may set its own.
  const { defaultWorkingFolder } = await win.evaluate(() => window.api.settings.get())
  if (!defaultWorkingFolder) await setSettings(win, { defaultWorkingFolder: tempDir('dsd-e2e-work-') })
  return { app, win, dataDir }
}
export async function setSettings(win: Page, patch: object) { await win.evaluate((p) => window.api.settings.update(p), patch) }
export async function sendPrompt(win: Page, text: string) {
  await win.fill('[data-testid="composer-input"]', text); await win.press('[data-testid="composer-input"]', 'Enter')
}
export async function waitForRunEnd(win: Page, timeout = 180_000) {
  await expect(win.locator('[data-testid="stop-button"]')).toBeVisible({ timeout: 15_000 }).catch(() => {})
  await expect(win.locator('[data-testid="stop-button"]')).toBeHidden({ timeout })
}
export async function lastAssistantText(win: Page) { return (await win.locator('[data-testid="message-assistant"]').last().innerText()).trim() }
/** The picker lists only the starred models, and setSettings goes around the renderer's store: star the model, reload, then pick it. */
export async function useModel(win: Page, id: string) {
  const s = await win.evaluate(() => window.api.settings.get())
  if (!s.modelFavorites.includes(id)) await setSettings(win, { modelFavorites: [...s.modelFavorites, id] })
  await win.reload()
  await win.waitForSelector('[data-testid="composer-input"]', { timeout: 30_000 })
  await expect.poll(() => win.locator(`[data-testid="model-picker"] option[value="${id}"]`).count(), { timeout: 30_000 }).toBe(1)
  await win.selectOption('[data-testid="model-picker"]', id)
}
export type { ElectronApplication }
