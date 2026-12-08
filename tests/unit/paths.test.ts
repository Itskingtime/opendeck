import { describe, expect, it, vi } from 'vitest'
import { DATA_DIR, initPaths, MODULES_ROOT } from '../../src/main/paths'

// initPaths creates the data folder; here nothing may be made on the real disk (C:\y).
vi.mock('node:fs', () => ({ existsSync: () => true, mkdirSync: vi.fn() }))

describe('initPaths in an installed app (OD §3.2)', () => {
  it('takes the given data folder and finds unpacked packages next to app.asar', () => {
    const previous = process.env.DSD_DATA_DIR
    delete process.env.DSD_DATA_DIR
    try {
      initPaths('C:\\x\\resources\\app.asar', 'C:\\y')
      expect(DATA_DIR).toBe('C:\\y')
      expect(MODULES_ROOT).toBe('C:\\x\\resources\\app.asar.unpacked')
    } finally {
      if (previous !== undefined) process.env.DSD_DATA_DIR = previous
    }
  })
})
