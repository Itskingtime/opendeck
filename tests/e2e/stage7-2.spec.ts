import { expect, test } from '@playwright/test'
import { shotGeometry } from '../../src/main/control/mapping'
import type { DisplayInfo, Rect } from '../../src/shared/types'
import { launchApp } from './helpers'

// This test moves the real mouse and types. It works on a small always-on-top window that it opens itself.
const LONG_SIDE = 1280

/** A point of the screen in DIPs, as a point in the screenshot the AI gets (PLAN §15.2). */
function dipToImage(d: DisplayInfo, dipX: number, dipY: number, longSide: number): { x: number; y: number } {
  const g = shotGeometry(d.physical, longSide)
  const px = d.physical.x + (dipX - d.dip.x) * d.scaleFactor
  const py = d.physical.y + (dipY - d.dip.y) * d.scaleFactor
  return { x: Math.round(((px - d.physical.x) * g.imgW) / d.physical.width), y: Math.round(((py - d.physical.y) * g.imgH) / d.physical.height) }
}

test.describe('Stage 7.2: mouse and keyboard', () => {
  test('1. the computer tool types, clicks, scrolls and drags in a test window', async () => {
    test.setTimeout(180_000)
    const { app, win } = await launchApp()
    try {
      const display = (await win.evaluate(() => window.api.control.displays())).find((d) => d.primary)!
      const bounds: Rect = (await win.evaluate(() => window.api.debug.openInputTarget())).bounds
      // 700 x 500 asked for; Windows rounds it a little at 125% (703 x 503 here). The layout counts from the top-left corner, so that does not matter.
      expect(bounds.width).toBeGreaterThanOrEqual(700)
      expect(bounds.width).toBeLessThanOrEqual(706)
      expect(bounds.height).toBeGreaterThanOrEqual(500)
      expect(bounds.height).toBeLessThanOrEqual(506)
      // no frame around the page, so a point of the page is the window position plus the point
      const content = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Input target')!.getContentBounds())
      expect(content).toEqual(bounds)
      console.log(`display scale ${Math.round(display.scaleFactor * 100)}%, target window at ${bounds.x},${bounds.y}`)

      const at = (cx: number, cy: number): { x: number; y: number } => dipToImage(display, bounds.x + cx, bounds.y + cy, LONG_SIDE)
      const act = async (args: object): Promise<void> => {
        const r = await win.evaluate((a) => window.api.debug.runTool('computer', a), args)
        expect(r.isError, r.content).toBe(false)
        expect(r.images).toHaveLength(1)                                    // every action answers with a new screenshot
      }
      const read = (): Promise<{ value: string; clicks: number; dblclicks: number; rightClicks: number; wheel: number; drag: Rect | null }> =>
        win.evaluate(() => window.api.debug.readInputTarget())

      // 1. click in the text box and type
      await act({ action: 'click', ...at(170, 80) })
      await act({ action: 'type', text: 'Hello DSD 123' })
      expect((await read()).value).toBe('Hello DSD 123')

      // 2. select all and replace
      await act({ action: 'key', text: 'ctrl+a' })
      await act({ action: 'type', text: 'x' })
      expect((await read()).value).toBe('x')

      // 3. double click and right click on the button
      await act({ action: 'double_click', ...at(95, 180) })
      expect((await read()).dblclicks).toBeGreaterThanOrEqual(1)
      await act({ action: 'right_click', ...at(95, 180) })
      expect((await read()).rightClicks).toBeGreaterThanOrEqual(1)

      // 4. scroll down in the scroll box
      await act({ action: 'scroll', direction: 'down', amount: 3, ...at(170, 270) })
      expect((await read()).wheel).toBeGreaterThan(0)

      // 5. drag across the drag area: from (400,60) to (600,260) of the window
      const from = at(400, 60)
      const to = at(600, 260)
      await act({ action: 'drag', x: from.x, y: from.y, to_x: to.x, to_y: to.y })
      const drag = (await read()).drag
      expect(drag).not.toBeNull()
      expect(Math.abs(drag!.x - 40)).toBeLessThanOrEqual(6)
      expect(Math.abs(drag!.y - 40)).toBeLessThanOrEqual(6)
      expect(Math.abs(drag!.width - 200)).toBeLessThanOrEqual(6)
      expect(Math.abs(drag!.height - 200)).toBeLessThanOrEqual(6)

      // the tool refuses what it must not do
      const reserved = await win.evaluate(() => window.api.debug.runTool('computer', { action: 'key', text: 'Ctrl+Alt+Esc' }))
      expect(reserved.content).toBe('ERROR: BAD_ARGS: That key combo is reserved for stopping computer control.')
      const half = await win.evaluate(() => window.api.debug.runTool('computer', { action: 'click', x: 10 }))
      expect(half.content).toBe('ERROR: BAD_ARGS: click needs both x and y.')
    } finally {
      await app.close()
    }
  })
})

