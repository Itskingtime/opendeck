import { expect, test } from '@playwright/test'
import { launchApp } from './helpers'

test.describe('Stage 1.1: toolchain and an empty window', () => {
  test('opens a dark window titled OpenDeck with the composer', async () => {
    const { app, win } = await launchApp()
    try {
      expect(await win.title()).toBe('OpenDeck')
      await expect(win.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)
      await expect(win.locator('[data-testid="composer-input"]')).toBeVisible()
    } finally {
      await app.close()
    }
  })

  test('native modules (node-pty, koffi, sharp) load inside Electron', async () => {
    const { app, win } = await launchApp()
    try {
      const res = await win.evaluate(() => window.api.debug.nativeCheck())
      expect(res).toEqual({ pty: 'ok', koffi: 'ok', sharp: 'ok' })
    } finally {
      await app.close()
    }
  })
})
