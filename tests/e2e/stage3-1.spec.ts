import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './helpers'

const RED = join(process.cwd(), 'tests', 'fixtures', 'generated', 'red.png')

test.describe('Stage 3.1: image pipeline and the dsd:// protocol', () => {
  test('1. a saved image can be fetched from dsd://data', async () => {
    const { app, win } = await launchApp()
    try {
      const chatId = (await win.evaluate(() => window.api.chats.list()))[0].id
      const bytes = Array.from(readFileSync(RED))
      const result = await win.evaluate(
        async ({ chatId, bytes }) => {
          const ref = await window.api.images.ingest(chatId, 'red.png', new Uint8Array(bytes))
          const res = await fetch('dsd://data/' + ref.thumbPath)
          return { status: res.status, type: res.headers.get('content-type'), size: (await res.arrayBuffer()).byteLength, width: ref.width }
        },
        { chatId, bytes }
      )
      expect(result.status).toBe(200)
      expect(result.type).toContain('image/jpeg')
      expect(result.size).toBeGreaterThan(100)
      expect(result.width).toBe(64)
    } finally {
      await app.close()
    }
  })

  test('2. a path that leaves the data folder is refused with 403', async () => {
    const { app, win } = await launchApp()
    try {
      const statuses = await win.evaluate(async () => {
        const get = async (url: string) => (await fetch(url)).status
        return [await get('dsd://data/..%5cpackage.json'), await get('dsd://data/..%2f..%2fpackage.json'), await get('dsd://nowhere/x.png')]
      })
      expect(statuses[0]).toBe(403)
      expect(statuses[1]).toBe(403)
      expect(statuses[2]).toBe(404)
    } finally {
      await app.close()
    }
  })

  test('3. a screenshot is saved small enough, and the window comes back', async () => {
    const { app, win } = await launchApp()
    try {
      const chatId = (await win.evaluate(() => window.api.chats.list()))[0].id
      const ref = await win.evaluate((id) => window.api.images.captureScreen(id, null), chatId)
      expect(ref.width).toBeLessThanOrEqual(1280)
      expect(ref.height).toBeGreaterThan(0)
      expect(ref.mime).toBe('image/jpeg')
      const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
      expect(visible).toBe(true)
    } finally {
      await app.close()
    }
  })
})
