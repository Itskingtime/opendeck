import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { filesBlock } from '../../src/main/agent/context'
import { extractText } from '../../src/main/files/extract'
import { addPageImages, ingestFile, MAX_TEXT_CHARS } from '../../src/main/files/ingest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { fromRel, initPaths } from '../../src/main/paths'

const FIXTURES = join(process.cwd(), 'tests', 'fixtures', 'generated')
const fixture = (name: string): string => join(FIXTURES, name)
const owner = { kind: 'chat' as const, id: 'chat-1' }

describe('extractText', () => {
  it('reads a text PDF page by page', async () => {
    const r = await extractText(fixture('text.pdf'))
    expect(r.text).toContain('PELICAN')
    expect(r.text).toContain('--- page 1 ---')
    expect(r.pages).toBe(1)
    expect(r.scanned).toBe(false)
  }, 30_000)

  it('sees that a PDF made of a picture has no text layer', async () => {
    const r = await extractText(fixture('scanned.pdf'))
    expect(r.scanned).toBe(true)
    expect(r.pages).toBe(1)
  }, 30_000)

  it('reads a Word document', async () => {
    const r = await extractText(fixture('note.docx'))
    expect(r.text).toContain('MANGO')
    expect(r.pages).toBeNull()
  })

  it('reads a plain text file', async () => {
    expect((await extractText(fixture('notes.txt'))).text).toContain('OCTOPUS')
  })

  it('refuses a file with an unknown extension that has a NUL byte', async () => {
    await expect(extractText(fixture('binary.dat'))).rejects.toThrow('This file is not text.')
  })

  it('accepts an unknown extension when the file is text, and strips a BOM', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsd-extract-'))
    const file = join(dir, 'data.xyz')
    writeFileSync(file, '\uFEFFhello there', 'utf8')
    expect((await extractText(file)).text).toBe('hello there')
  })
})

describe('ingestFile and addPageImages', () => {
  beforeEach(() => {
    process.env.DSD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dsd-files-'))
    initPaths(process.cwd())
  })
  const bytes = (name: string): Buffer => readFileSync(fixture(name))

  it('saves the original, the extracted text and a meta.json, and returns the FileRef', async () => {
    const ref = await ingestFile(owner, 'text.pdf', bytes('text.pdf'))
    expect(ref).toMatchObject({ ownerId: 'chat-1', name: 'text.pdf', kind: 'pdf', pages: 1, scanned: false, truncated: false, pageImages: [] })
    expect(ref.chars).toBeGreaterThan(10)
    expect(readFileSync(fromRel(ref.textPath), 'utf8')).toContain('PELICAN')
    expect(existsSync(fromRel(ref.path))).toBe(true)
    expect(existsSync(join(fromRel(ref.path), '..', 'meta.json'))).toBe(true)
  }, 30_000)

  it('cuts very long text at 200,000 characters and says so', async () => {
    const ref = await ingestFile(owner, 'big.txt', Buffer.from('a'.repeat(MAX_TEXT_CHARS + 500)))
    expect(ref.truncated).toBe(true)
    expect(ref.chars).toBe(MAX_TEXT_CHARS)
    expect(readFileSync(fromRel(ref.textPath), 'utf8')).toHaveLength(MAX_TEXT_CHARS)
  })

  it('a file that is not text leaves nothing behind', async () => {
    await expect(ingestFile(owner, 'binary.dat', bytes('binary.dat'))).rejects.toThrow('This file is not text.')
    const filesDir = join(process.env.DSD_DATA_DIR!, 'files', 'chat-1')
    expect(readdirSync(filesDir)).toHaveLength(0)
  })

  it('refuses files over 20 MB, and strips folders and forbidden characters from the name', async () => {
    await expect(ingestFile(owner, 'huge.txt', Buffer.alloc(21 * 1024 * 1024, 65))).rejects.toThrow('File is larger than 20 MB.')
    const ref = await ingestFile(owner, 'C:\\temp\\a:b?.txt', Buffer.from('x'))
    expect(ref.name).toBe('a_b_.txt')
  })

  it('adds the page pictures of a scanned PDF, at most 20', async () => {
    const ref = await ingestFile(owner, 'scanned.pdf', bytes('scanned.pdf'))
    expect(ref.scanned).toBe(true)
    const page = bytes('red.png')
    const updated = await addPageImages(owner, ref.id, Array.from({ length: 22 }, () => page), DEFAULT_SETTINGS.images)
    expect(updated.pageImages).toHaveLength(20)
    expect(updated.pageImages[0].origName).toBe('scanned-page-1.png')
    const meta = JSON.parse(readFileSync(join(fromRel(ref.path), '..', 'meta.json'), 'utf8'))
    expect(meta.pageImages).toHaveLength(20)
    await expect(addPageImages(owner, 'no-such-file', [page], DEFAULT_SETTINGS.images)).rejects.toThrow('That file is no longer there.')
  }, 60_000)
})

describe('filesBlock', () => {
  beforeEach(() => {
    process.env.DSD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dsd-files-'))
    initPaths(process.cwd())
  })

  it('wraps each file in a <file> block; a scanned PDF only points at its page pictures', async () => {
    const text = await ingestFile(owner, 'notes.txt', readFileSync(fixture('notes.txt')))
    const pdf = await ingestFile(owner, 'text.pdf', readFileSync(fixture('text.pdf')))
    const scanned = await ingestFile(owner, 'scanned.pdf', readFileSync(fixture('scanned.pdf')))
    const block = await filesBlock([text, pdf, scanned])
    expect(block).toContain('<file name="notes.txt" kind="text">\nThe password hint is OCTOPUS.\n</file>\n\n')
    expect(block).toMatch(/<file name="text.pdf" kind="pdf" pages="1">\n--- page 1 ---\n[\s\S]*PELICAN[\s\S]*<\/file>/)
    expect(block).toContain('<file name="scanned.pdf" kind="pdf" pages="1">\n(scanned; see page images)\n</file>')
  }, 60_000)
})
