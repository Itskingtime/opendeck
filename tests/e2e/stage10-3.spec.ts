import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, sendPrompt, waitForRunEnd } from './helpers'

// The four cases share one window of one data folder.
test.describe.configure({ mode: 'serial' })
let app: ElectronApplication
let win: Page
const id = (testId: string) => win.locator(`[data-testid="${testId}"]`)
const styleOf = (selector: string, property: 'backgroundColor' | 'color' | 'boxShadow') =>
  win.locator(selector).first().evaluate((el, p) => getComputedStyle(el)[p], property)

test.describe('Stage 10.3: the other screens in the new style', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp())
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. the Models page has its heading; a filter chip turns white when pressed', async () => {
    await id('open-models').click()
    await expect(id('models-page').locator('h1')).toHaveText('Every model, side by side.')
    await id('filter-tools').click()
    await expect(id('filter-tools')).toHaveAttribute('aria-pressed', 'true')
    expect(await styleOf('[data-testid="filter-tools"]', 'backgroundColor')).toBe('rgb(255, 255, 255)')
  })

  test('2. comparing two models marks the best cells with a white "Best" badge', async () => {
    const rows = id('model-row')
    await expect.poll(() => rows.count(), { timeout: 30_000 }).toBeGreaterThan(1)
    for (let i = 0; i < 2; i++) await rows.nth(i).locator('[data-testid="model-compare-toggle"]').check()
    await id('compare-open').click()
    const best = id('model-compare').locator('[data-best="true"]')
    await expect(best.first()).toBeVisible()
    const cells = await best.all()
    for (const cell of cells) {
      expect(await cell.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)')
      await expect(cell.locator('.badge')).toHaveText('Best')
    }
  })

  test('3. Settings has no Theme row and a Keys tab', async () => {
    await id('settings-button').click()
    const dialog = id('settings-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Theme', { exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Keys', exact: true })).toBeVisible()
    await win.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('4. deleting a chat asks without a shadow, with a red Delete button', async () => {
    await id('chats-tab').click()
    await sendPrompt(win, 'Say ok.')
    await waitForRunEnd(win)
    const row = id('chat-item').first()
    await row.hover()
    await row.locator('[data-testid="chat-item-menu"]').click()
    await id('chat-delete').click()
    await expect(id('confirm-dialog')).toBeVisible()
    expect(await styleOf('[data-testid="confirm-dialog"]', 'boxShadow')).toBe('none')
    await expect(id('confirm-ok')).toHaveClass(/\bbtn-danger\b/)
    await id('confirm-cancel').click()
    await expect(id('confirm-dialog')).toBeHidden()
    await expect(id('chat-item')).toHaveCount(1)
  })
})
