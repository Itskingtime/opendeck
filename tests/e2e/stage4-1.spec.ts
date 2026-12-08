import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, setSettings, tempDir } from './helpers'

test.describe('Stage 4.1: tool framework, file and web tools, activity log', () => {
  test('runTool writes and lists a file, and both calls are in the activity log', async () => {
    const work = tempDir('dsd-e2e-work-')
    const { app, win } = await launchApp()
    try {
      await setSettings(win, { defaultWorkingFolder: work })
      const written = await win.evaluate(() => window.api.debug.runTool('write_file', { path: 'x.txt', content: 'hi' }))
      expect(written.isError).toBe(false)
      expect(readFileSync(join(work, 'x.txt'), 'utf8')).toBe('hi')

      const listed = await win.evaluate(() => window.api.debug.runTool('list_folder', { path: '.' }))
      expect(listed.isError).toBe(false)
      expect(listed.content).toContain('x.txt')

      const activity = await win.evaluate(() => window.api.activity.list(10))
      expect(activity).toHaveLength(2)
      expect(activity[0].tool).toBe('list_folder')
      expect(activity[1].tool).toBe('write_file')
      expect(activity.every((a) => a.ok)).toBe(true)
    } finally {
      await app.close()
    }
  })
})
