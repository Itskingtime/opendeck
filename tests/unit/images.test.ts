import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { imageToDataUrl, ingestImage } from '../../src/main/images/process'
import { fromRel, initPaths } from '../../src/main/paths'
import { shotGeometry } from '../../src/main/control/mapping'

const FIXTURES = join(process.cwd(), 'tests', 'fixtures', 'generated')
const fixture = (name: string): Buffer => readFileSync(join(FIXTURES, name))
const settings = DEFAULT_SETTINGS.images

let previousDataDir: string | undefined
beforeEach(() => {
  previousDataDir = process.env.DSD_DATA_DIR
  process.env.DSD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  initPaths(process.cwd())
})
afterEach(() => {
  if (previousDataDir === undefined) delete process.env.DSD_DATA_DIR
  else process.env.DSD_DATA_DIR = previousDataDir
})

describe('ingestImage', () => {
  it('keeps a PNG with transparency as PNG', async () => {
    const ref = await ingestImage('chat1', 'red.png', fixture('red.png'), settings)
    expect(ref.mime).toBe('image/png')
    expect(ref.sendPath.endsWith('.send.png')).toBe(true)
    expect(ref.width).toBe(64)
    expect(existsSync(fromRel(ref.thumbPath))).toBe(true)
    expect(existsSync(fromRel(ref.origPath))).toBe(true)
    expect(ref).toMatchObject({ ownerId: 'chat1', origName: 'red.png', bytes: fixture('red.png').length })
  })

  it('scales a large JPEG so its long side is 1280', async () => {
    const ref = await ingestImage('chat1', 'blue.jpg', fixture('blue.jpg'), settings)
    expect([ref.mime, ref.width, ref.height]).toEqual(['image/jpeg', 1280, 960])
    expect(ref.sendPath.endsWith('.send.jpg')).toBe(true)
  })

  it('turns WebP and GIF into JPEG', async () => {
    expect((await ingestImage('c', 'green.webp', fixture('green.webp'), settings)).mime).toBe('image/jpeg')
    expect((await ingestImage('c', 'yellow.gif', fixture('yellow.gif'), settings)).mime).toBe('image/jpeg')
  })

  it('refuses a file that is not an image', async () => {
    await expect(ingestImage('c', 'notes.txt', fixture('notes.txt'), settings)).rejects.toThrow('Not a supported image (PNG, JPG, WEBP, GIF).')
  })

  it('refuses an image over the size limit', async () => {
    await expect(ingestImage('c', 'blue.jpg', fixture('blue.jpg'), { ...settings, maxFileMB: 0.001 })).rejects.toThrow(/^Image is larger than/)
  })

  it('makes a thumbnail of at most 160 px and never makes a picture larger', async () => {
    const ref = await ingestImage('c', 'blue.jpg', fixture('blue.jpg'), settings)
    const thumb = await sharp(fromRel(ref.thumbPath)).metadata()
    expect(Math.max(thumb.width ?? 0, thumb.height ?? 0)).toBe(160)
    const small = await ingestImage('c', 'red.png', fixture('red.png'), settings)
    expect(small.width).toBe(64)
  })

  it('turns a picture upright using its EXIF orientation', async () => {
    const sideways = await sharp({ create: { width: 100, height: 50, channels: 3, background: { r: 200, g: 0, b: 0 } } })
      .jpeg().withMetadata({ orientation: 6 }).toBuffer()
    const ref = await ingestImage('c', 'sideways.jpg', sideways, settings)
    expect([ref.width, ref.height]).toEqual([50, 100])
  })

  it('stores relative paths with forward slashes, inside images/<owner>/', async () => {
    const ref = await ingestImage('chat-xyz', 'blue.jpg', fixture('blue.jpg'), settings)
    for (const p of [ref.origPath, ref.sendPath, ref.thumbPath]) {
      expect(p.startsWith('images/chat-xyz/')).toBe(true)
      expect(p).not.toContain('\\')
    }
  })
})

describe('imageToDataUrl', () => {
  it('gives a base64 data URL of the file that is sent to the model', async () => {
    const ref = await ingestImage('c', 'blue.jpg', fixture('blue.jpg'), settings)
    const url = await imageToDataUrl(ref)
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(Buffer.from(url.split(',')[1], 'base64').equals(readFileSync(fromRel(ref.sendPath)))).toBe(true)
    expect(await imageToDataUrl(ref)).toBe(url)
  })

  it('a PNG gives an image/png URL', async () => {
    const ref = await ingestImage('c', 'red.png', fixture('red.png'), settings)
    expect((await imageToDataUrl(ref)).startsWith('data:image/png;base64,')).toBe(true)
  })
})

describe('shotGeometry', () => {
  it('scales the long side down to 1280 and keeps the shape', () => {
    expect(shotGeometry({ x: 0, y: 0, width: 1920, height: 1080 }, 1280)).toMatchObject({ imgW: 1280, imgH: 720 })
    expect(shotGeometry({ x: 0, y: 0, width: 2560, height: 1440 }, 1280)).toMatchObject({ imgW: 1280, imgH: 720 })
  })
  it('never scales a smaller display up', () => {
    expect(shotGeometry({ x: 0, y: 0, width: 1280, height: 720 }, 1280)).toMatchObject({ imgW: 1280, imgH: 720 })
    expect(shotGeometry({ x: 0, y: 0, width: 800, height: 600 }, 1280)).toMatchObject({ imgW: 800, imgH: 600 })
  })
})
