import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Settings } from '@shared/settings'
import type { FileRef, Owner } from '@shared/types'
import { ingestImage } from '../images/process'
import { dataPath, toRel } from '../paths'
import { extractText, kindOfName, MAX_FILE_BYTES } from './extract'

export const MAX_TEXT_CHARS = 200_000
export const MAX_PAGE_IMAGES = 20

/** A name that is safe as a file name on Windows (no folders, no forbidden characters). */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 120)
  return cleaned || 'file'
}

const folderOf = (ownerId: string, fileId: string): string => dataPath('files', ownerId, fileId)

/**
 * Saves an attached file (PLAN §13.1): the original, its text (cut at 200,000 characters) and a small `meta.json` with the FileRef.
 * Throws "This file is not text." for files that cannot be read as text.
 */
export async function ingestFile(owner: Owner, name: string, bytes: Buffer): Promise<FileRef> {
  if (bytes.length > MAX_FILE_BYTES) throw new Error('File is larger than 20 MB.')
  const id = randomUUID()
  const dir = folderOf(owner.id, id)
  const fileName = safeFileName(name)
  await mkdir(dir, { recursive: true })
  const path = join(dir, fileName)
  try {
    await writeFile(path, bytes)
    const extracted = await extractText(path)
    const truncated = extracted.text.length > MAX_TEXT_CHARS
    const text = truncated ? extracted.text.slice(0, MAX_TEXT_CHARS) : extracted.text
    const textPath = join(dir, 'extracted.txt')
    await writeFile(textPath, text, 'utf8')
    const ref: FileRef = {
      id, ownerId: owner.id, name: fileName, kind: kindOfName(fileName), bytes: bytes.length, path: toRel(path), textPath: toRel(textPath),
      chars: text.length, truncated, pages: extracted.pages, scanned: extracted.scanned, pageImages: []
    }
    await writeFile(join(dir, 'meta.json'), JSON.stringify(ref), 'utf8')
    return ref
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
}

/** Adds the page pictures of a scanned PDF (rendered by the window) to its FileRef, at most 20 pages. */
export async function addPageImages(owner: Owner, fileId: string, pages: Buffer[], images: Settings['images']): Promise<FileRef> {
  const metaPath = join(folderOf(owner.id, fileId), 'meta.json')
  let ref: FileRef
  try {
    ref = JSON.parse(await readFile(metaPath, 'utf8')) as FileRef
  } catch {
    throw new Error('That file is no longer there.')
  }
  const stem = ref.name.replace(/\.[^.]+$/, '')
  const made = []
  for (const [i, bytes] of pages.slice(0, MAX_PAGE_IMAGES).entries()) made.push(await ingestImage(owner.id, `${stem}-page-${i + 1}.png`, bytes, images))
  ref.pageImages = made
  await writeFile(metaPath, JSON.stringify(ref), 'utf8')
  return ref
}
