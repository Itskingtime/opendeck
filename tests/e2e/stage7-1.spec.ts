import { expect, test } from '@playwright/test'
import { launchApp } from './helpers'

test.describe('Stage 7.1: displays and screenshots', () => {
  test('1. the displays are listed and a screenshot has the shape of the screen', async () => {
    const { app, win } = await launchApp()
    try {
      const displays = await win.evaluate(() => window.api.control.displays())
      expect(displays.length).toBeGreaterThanOrEqual(1)
      for (const d of displays) expect(d.physical.width).toBeGreaterThanOrEqual(d.dip.width)

      const shot = await win.evaluate(() => window.api.debug.runTool('take_screenshot', {}))
      expect(shot.isError).toBe(false)
      expect(shot.content.startsWith('Screenshot of')).toBe(true)
      expect(shot.images).toHaveLength(1)
      const image = shot.images[0]
      expect(image.width).toBeLessThanOrEqual(1280)

      const primary = displays.find((d) => d.primary)!
      const wanted = primary.physical.width / primary.physical.height
      expect(Math.abs(image.width / image.height - wanted) / wanted).toBeLessThan(0.01)

      // the window was hidden for the capture and is back
      const state = await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0]
        return { visible: w.isVisible(), minimized: w.isMinimized() }
      })
      expect(state).toEqual({ visible: true, minimized: false })
    } finally {
      await app.close()
    }
  })
})
