import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test, type Page } from '@playwright/test'
import { pick, TEST_MODELS } from '../live/openrouterModels'
import { launchApp } from './helpers'

// Only model names are used from .env; a key is never read here.
const envFile = parseEnv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
const DEFAULT_MODEL = envFile.DEFAULT_MODEL?.trim() || envFile.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'

const page = (win: Page) => win.locator('[data-testid="models-page"]')
const rows = (win: Page) => win.locator('[data-testid="model-row"]')
const rowOf = (win: Page, id: string) => win.locator(`[data-testid="model-row"][data-model-id="${id}"]`)

async function openModels(win: Page): Promise<void> {
  await win.click('[data-testid="open-models"]')
  await expect(page(win)).toBeVisible()
  await expect.poll(() => rows(win).count(), { timeout: 30_000 }).toBeGreaterThan(0)       // the catalog is loaded
}

test.describe('Stage 9.5: the Models page, compare and the picker', () => {
  test('1. the page opens with at least 50 models and the credits line', async () => {
    const { app, win } = await launchApp()
    try {
      await openModels(win)
      await expect.poll(() => rows(win).count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(50)
      const credits = win.locator('[data-testid="credits-line"]')
      await expect(credits).toContainText('OpenRouter', { timeout: 30_000 })
      await expect(credits).toContainText('$')
    } finally {
      await app.close()
    }
  })

  test('2. search, filters and the sort by output price', async () => {
    const { app, win } = await launchApp()
    try {
      await openModels(win)
      await win.fill('[data-testid="models-search"]', 'flash')
      await expect.poll(async () => {
        const texts = await rows(win).allInnerTexts()
        return texts.length > 0 && texts.every((t) => /flash/i.test(t))
      }).toBe(true)
      await win.click('[data-testid="filter-tools"]')
      await win.click('[data-testid="filter-images"]')
      await expect.poll(() => rows(win).count()).toBeGreaterThan(0)
      await expect(win.locator('[data-testid="model-row"]:not(:has([data-testid="icon-tools"]))')).toHaveCount(0)
      await expect(win.locator('[data-testid="model-row"]:not(:has([data-testid="icon-images"]))')).toHaveCount(0)
      await win.selectOption('[data-testid="models-sort"]', 'price-out')
      const outs = (await rows(win).evaluateAll((els) => els.slice(0, 10).map((e) => (e as HTMLElement).dataset.out ?? '')))
        .map((s) => (s === '' ? Number.POSITIVE_INFINITY : Number(s)))                  // an unknown price comes last
      expect(outs.length).toBeGreaterThan(0)
      for (let i = 1; i < outs.length; i++) expect(outs[i]).toBeGreaterThanOrEqual(outs[i - 1])
    } finally {
      await app.close()
    }
  })

  test('3. a model opens its details, with the speed of its providers', async () => {
    const { app, win } = await launchApp()
    try {
      await openModels(win)
      await win.fill('[data-testid="models-search"]', DEFAULT_MODEL)
      const row = rowOf(win, DEFAULT_MODEL)
      await expect(row).toBeVisible()
      await row.locator('td').nth(1).click()
      const detail = win.locator('[data-testid="model-detail"]')
      await expect(detail).toBeVisible()
      await expect(detail.locator('[data-testid="endpoint-row"]').filter({ hasText: /\d+(\.\d+)?\s*tok\/s/ }).first()).toBeVisible({ timeout: 20_000 })
      await win.click('[data-testid="model-detail-close"]')
      await expect(detail).toBeHidden()
    } finally {
      await app.close()
    }
  })

  test('4. up to 3 models can be compared, a 4th is refused, and the best cell is marked', async () => {
    const { app, win } = await launchApp()
    try {
      await openModels(win)
      for (let i = 0; i < 3; i++) await rows(win).nth(i).locator('[data-testid="model-compare-toggle"]').check()
      const open = win.locator('[data-testid="compare-open"]')
      await expect(open).toHaveText('Compare (3)')
      await rows(win).nth(3).locator('[data-testid="model-compare-toggle"]').click()
      await expect(win.locator('[data-testid="toast"]')).toHaveText('Compare up to 3 models.')
      await expect(open).toHaveText('Compare (3)')
      await open.click()
      await expect(win.locator('[data-testid="model-compare"]')).toBeVisible()
      await expect(win.locator('[data-testid="compare-col"]')).toHaveCount(3)
      expect(await win.locator('[data-testid="model-compare"] [data-best="true"]').count()).toBeGreaterThanOrEqual(1)
    } finally {
      await app.close()
    }
  })

  test('5. Use switches the chat to the model; an expensive one asks first', async () => {
    const { app, win } = await launchApp()
    try {
      const { models, error } = await win.evaluate(() => window.api.models.catalog())
      expect(error, 'the model catalog must load').toBeNull()
      const cheap = pick(models, TEST_MODELS.noReasoning, 'noReasoning')
      await openModels(win)
      await win.fill('[data-testid="models-search"]', cheap)
      await rowOf(win, cheap).locator('[data-testid="model-use"]').click()
      await expect(page(win)).toBeHidden()                                                   // back in the chat
      const picker = win.locator('[data-testid="model-picker"]')
      await expect(picker).toHaveValue(cheap)
      expect(await picker.locator(`option[value="${cheap}"]`).count()).toBe(1)

      const costly = models.find((m) => m.provider === 'openrouter' && m.price.out !== null && m.price.out >= 10)
      expect(costly, 'the catalog has a model at $10 or more per 1M output tokens').toBeTruthy()
      await openModels(win)
      await win.fill('[data-testid="models-search"]', costly!.id)
      await rowOf(win, costly!.id).locator('[data-testid="model-use"]').click()
      await expect(win.locator('[data-testid="confirm-dialog"]')).toContainText('per 1M output tokens')
      await win.click('[data-testid="confirm-cancel"]')
      await expect(win.locator('[data-testid="confirm-dialog"]')).toBeHidden()
      await win.click('[data-testid="models-back"]')
      await expect(picker).toHaveValue(cheap)                                                // nothing changed
    } finally {
      await app.close()
    }
  })
})
