import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp, { type Metadata } from 'sharp'
import type { Settings } from '@shared/settings'
import type { ImageRef } from '@shared/types'
import { dataPath, fromRel, toRel } from '../paths'

const NOT_AN_IMAGE = 'Not a supported image (PNG, JPG, WEBP, GIF).'

/**
 * Saves an image for a chat or project (PLAN §12.1): the original, a copy that is sent to the model (long side at most
 * `maxLongSide`; PNG when it has transparency, else JPEG) and a small thumbnail. GIF and WebP use their first frame.
 */
export async function ingestImage(ownerId: string, name: string, bytes: Buffer, s: Settings['images']): Promise<ImageRef> {
  if (bytes.length > s.maxFileMB * 1024 * 1024) throw new Error(`Image is larger than ${s.maxFileMB} MB.`)
  let meta: Metadata
  try {
    meta = await sharp(bytes).metadata()
  } catch {
    throw new Error(NOT_AN_IMAGE)
  }
  if (!['png', 'jpeg', 'webp', 'gif'].includes(meta.format ?? '')) throw new Error(NOT_AN_IMAGE)

  const id = randomUUID()
  const dir = dataPath('images', ownerId)
  await mkdir(dir, { recursive: true })
  const ext = meta.format === 'jpeg' ? 'jpg' : meta.format
  const origPath = join(dir, `${id}.orig.${ext}`)
  await writeFile(origPath, bytes)

  const keepPng = meta.format === 'png' && meta.hasAlpha === true
  const base = sharp(bytes, { animated: false })      // GIF/WebP: first frame only
    .rotate()                                          // apply EXIF orientation
    .resize({ width: s.maxLongSide, height: s.maxLongSide, fit: 'inside', withoutEnlargement: true })
  const sendPath = join(dir, `${id}.send.${keepPng ? 'png' : 'jpg'}`)
  const info = keepPng
    ? await base.png({ compressionLevel: 9 }).toFile(sendPath)
    : await base.flatten({ background: '#ffffff' }).jpeg({ quality: s.jpegQuality, mozjpeg: true }).toFile(sendPath)

  const thumbPath = join(dir, `${id}.thumb.jpg`)
  await sharp(bytes, { animated: false }).rotate().resize({ width: 160, height: 160, fit: 'inside' })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 70 }).toFile(thumbPath)

  return {
    id, ownerId, origName: name, mime: keepPng ? 'image/png' : 'image/jpeg', width: info.width, height: info.height,
    bytes: bytes.length, origPath: toRel(origPath), sendPath: toRel(sendPath), thumbPath: toRel(thumbPath)
  }
}

const cache = new Map<string, string>()               // tiny LRU, max 64 entries
export async function imageToDataUrl(ref: ImageRef): Promise<string> {
  const hit = cache.get(ref.sendPath)
  if (hit) return hit
  const b64 = (await readFile(fromRel(ref.sendPath))).toString('base64')
  const url = `data:${ref.mime};base64,${b64}`
  cache.set(ref.sendPath, url)
  if (cache.size > 64) cache.delete(cache.keys().next().value!)
  return url
}
