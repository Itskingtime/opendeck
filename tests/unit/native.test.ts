import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as pty from 'node-pty'
import koffi from 'koffi'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

describe('native modules (plain Node)', () => {
  it('node-pty spawns cmd.exe and returns its output within 10 s', async () => {
    const out = await new Promise<string>((resolve, reject) => {
      const p = pty.spawn('cmd.exe', '/d /s /c "echo native-ok"', {
        name: 'xterm-color',
        cols: 80,
        rows: 24,
        cwd: process.cwd(),
        env: process.env as Record<string, string>
      })
      let buf = ''
      const timer = setTimeout(() => {
        p.kill()
        reject(new Error(`no "native-ok" within 10 s; got: ${JSON.stringify(buf)}`))
      }, 10_000)
      p.onData((d) => {
        buf += d
        if (buf.includes('native-ok')) {
          clearTimeout(timer)
          resolve(buf)
        }
      })
    })
    expect(out).toContain('native-ok')
  })

  it('koffi loads user32.dll', () => {
    expect(() => koffi.load('user32.dll')).not.toThrow()
  })

  it('sharp reports a libvips version', () => {
    expect(typeof sharp.versions.vips).toBe('string')
    expect(sharp.versions.vips?.length ?? 0).toBeGreaterThan(0)
  })

  it('all fixture files exist', () => {
    const dir = join(process.cwd(), 'tests', 'fixtures', 'generated')
    for (const f of ['red.png', 'blue.jpg', 'green.webp', 'yellow.gif', 'notes.txt', 'text.pdf', 'scanned.pdf', 'note.docx', 'binary.dat']) {
      expect(existsSync(join(dir, f)), f).toBe(true)
    }
  })
})
