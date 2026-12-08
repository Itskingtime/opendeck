import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { loadEnv } from '../../src/main/env'
import { initPaths } from '../../src/main/paths'
import { executeTool } from '../../src/main/tools/registry'
import type { ToolContext } from '../../src/main/tools/schemas'

const FIXTURES = join(process.cwd(), 'tests', 'fixtures', 'generated')
const KEY = 'sk-test-123'
let work: string
let previousDataDir: string | undefined

beforeEach(() => {
  previousDataDir = process.env.DSD_DATA_DIR
  process.env.DSD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  initPaths(process.cwd())
  work = mkdtempSync(join(tmpdir(), 'dsd-work-'))
  const envDir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  writeFileSync(join(envDir, '.env'), `DEEPSEEK_API_KEY=${KEY}\n`)
  loadEnv(envDir)
})
afterEach(() => {
  if (previousDataDir === undefined) delete process.env.DSD_DATA_DIR
  else process.env.DSD_DATA_DIR = previousDataDir
})

const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  chatId: 'chat', runId: 'run', mode: 'chat', workingFolder: work, signal: new AbortController().signal,
  settings: DEFAULT_SETTINGS, vision: true, ...over
})
const run = (name: string, args: unknown, over: Partial<ToolContext> = {}) => executeTool(name, args, ctx(over))

describe('write_file', () => {
  it('creates missing folders, then overwrites, then appends', async () => {
    const first = await run('write_file', { path: 'a\\b\\c.txt', content: 'one' })
    expect(first).toMatchObject({ isError: false })
    expect(first.content).toBe(`Wrote 3 bytes to ${join(work, 'a', 'b', 'c.txt')} (created).`)
    const second = await run('write_file', { path: 'a\\b\\c.txt', content: 'two' })
    expect(second.content).toContain('(overwritten)')
    const third = await run('write_file', { path: 'a\\b\\c.txt', content: '+three', mode: 'append' })
    expect(third.content).toBe(`Wrote 6 bytes to ${join(work, 'a', 'b', 'c.txt')} (appended).`)
    expect(readFileSync(join(work, 'a', 'b', 'c.txt'), 'utf8')).toBe('two+three')
  })

  it('writes UTF-8 without a BOM and counts bytes, not characters', async () => {
    const r = await run('write_file', { path: 'u.txt', content: 'é€' })
    expect(r.content).toContain('Wrote 5 bytes')
    expect([...readFileSync(join(work, 'u.txt')).subarray(0, 2)]).toEqual([0xc3, 0xa9])
  })

  it('an absolute path is used as it is, and a folder is refused', async () => {
    const abs = join(work, 'abs.txt')
    expect((await run('write_file', { path: abs, content: 'x' })).isError).toBe(false)
    mkdirSync(join(work, 'dir'))
    expect((await run('write_file', { path: 'dir', content: 'x' })).content).toMatch(/^ERROR: BAD_ARGS:/)
  })
})

describe('read_file', () => {
  const thousandLines = (): void => writeFileSync(join(work, 'big.txt'), Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n') + '\n')

  it('returns numbered lines with a header for the lines shown', async () => {
    thousandLines()
    const r = await run('read_file', { path: 'big.txt', start_line: 401, max_lines: 10 })
    expect(r.isError).toBe(false)
    expect(r.content).toBe(`File: ${join(work, 'big.txt')} (lines 401-410 of 1000)\n` + Array.from({ length: 10 }, (_, i) => `${401 + i}| line ${401 + i}`).join('\n'))
  })

  it('shows 400 lines by default and does not count the final newline as a line', async () => {
    thousandLines()
    expect((await run('read_file', { path: 'big.txt' })).content).toContain('(lines 1-400 of 1000)')
    expect((await run('read_file', { path: 'big.txt', start_line: 990, max_lines: 100 })).content).toContain('(lines 990-1000 of 1000)')
  })

  it('reads files with Windows line endings and a BOM', async () => {
    writeFileSync(join(work, 'win.txt'), '\uFEFFfirst\r\nsecond\r\n')
    expect((await run('read_file', { path: 'win.txt' })).content).toBe(`File: ${join(work, 'win.txt')} (lines 1-2 of 2)\n1| first\n2| second`)
  })

  it('an empty file, a start line past the end, a folder and a missing file give clear answers', async () => {
    writeFileSync(join(work, 'empty.txt'), '')
    expect((await run('read_file', { path: 'empty.txt' })).content).toBe(`File: ${join(work, 'empty.txt')} (empty)`)
    writeFileSync(join(work, 'two.txt'), 'a\nb\n')
    expect((await run('read_file', { path: 'two.txt', start_line: 9 })).content).toMatch(/^ERROR: BAD_ARGS: start_line 9 is past the end/)
    mkdirSync(join(work, 'folder'))
    expect((await run('read_file', { path: 'folder' })).content).toMatch(/^ERROR: BAD_ARGS: .*is a folder/)
    const missing = await run('read_file', { path: 'nope.txt' })
    expect(missing.content.startsWith('ERROR: NOT_FOUND:')).toBe(true)
    expect(missing.isError).toBe(true)
  })

  it('refuses a binary file', async () => {
    copyFileSync(join(FIXTURES, 'binary.dat'), join(work, 'binary.dat'))
    expect((await run('read_file', { path: 'binary.dat' })).content.startsWith('ERROR: BINARY:')).toBe(true)
  })

  it('cuts the output at 50,000 characters and says where to continue', async () => {
    writeFileSync(join(work, 'wide.txt'), Array.from({ length: 400 }, (_, i) => `${'x'.repeat(190)} ${i}`).join('\n'))
    const r = await run('read_file', { path: 'wide.txt' })
    expect(r.content.length).toBeLessThan(50_300)
    const last = Number(/\(lines 1-(\d+) of 400\)/.exec(r.content)?.[1])
    expect(last).toBeLessThan(400)
    expect(r.content.endsWith(`... (truncated; continue with start_line=${last + 1})`)).toBe(true)
  })

  it('returns a picture as an image, with both sizes', async () => {
    copyFileSync(join(FIXTURES, 'red.png'), join(work, 'red.png'))
    const r = await run('read_file', { path: 'red.png' })
    expect(r.images).toHaveLength(1)
    expect(r.content).toBe('Image red.png, 64x64 (sent as 64x64)')
    copyFileSync(join(FIXTURES, 'blue.jpg'), join(work, 'blue.jpg'))
    expect((await run('read_file', { path: 'blue.jpg' })).content).toBe('Image blue.jpg, 4000x3000 (sent as 1280x960)')
  })

  it('refuses a picture when the model cannot read images', async () => {
    copyFileSync(join(FIXTURES, 'red.png'), join(work, 'red.png'))
    const r = await run('read_file', { path: 'red.png' }, { vision: false })
    expect(r.content.startsWith('ERROR: NO_VISION:')).toBe(true)
    expect(r.images).toHaveLength(0)
  })

  it('says PDF and Word files are not available until a reader is plugged in', async () => {
    copyFileSync(join(FIXTURES, 'text.pdf'), join(work, 'text.pdf'))
    expect((await run('read_file', { path: 'text.pdf' })).isError).toBe(true)
    const r = await run('read_file', { path: 'text.pdf' }, { extractText: async () => ({ text: 'PELICAN\nline two', pages: 1, scanned: false }) })
    expect(r.content).toBe(`File: ${join(work, 'text.pdf')} (lines 1-2 of 2)\n1| PELICAN\n2| line two`)
  })

  it('removes the API key from what it returns', async () => {
    writeFileSync(join(work, 'secret.txt'), `the key is ${KEY} ok`)
    const r = await run('read_file', { path: 'secret.txt' })
    expect(r.content).toContain('[REDACTED_KEY]')
    expect(r.content).not.toContain(KEY)
  })
})

describe('list_folder', () => {
  function tree(): void {
    mkdirSync(join(work, 'src', 'deeper'), { recursive: true })
    mkdirSync(join(work, 'Beta'))
    mkdirSync(join(work, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(work, 'z.txt'), 'z')
    writeFileSync(join(work, 'a.txt'), 'a'.repeat(1500))
    writeFileSync(join(work, 'src', 'main.ts'), 'x')
    writeFileSync(join(work, 'src', 'deeper', 'inner.ts'), 'x')
    writeFileSync(join(work, 'node_modules', 'pkg', 'index.js'), 'x')
  }

  it('lists folders first, then files, each in alphabetical order, with size and date', async () => {
    tree()
    const r = await run('list_folder', { path: '.' })
    const lines = r.content.split('\n')
    expect(lines.slice(0, 3)).toEqual(['Beta/', 'node_modules/', 'src/'])
    expect(lines[3]).toMatch(/^a\.txt {2}1\.5 KB {2}\d{4}-\d\d-\d\d \d\d:\d\d$/)
    expect(lines[4]).toMatch(/^z\.txt {2}1 B {2}\d{4}-\d\d-\d\d \d\d:\d\d$/)
    expect(lines[5]).toBe('(5 entries)')
  })

  it('recursive lists nested entries as relative paths with a backslash and skips node_modules', async () => {
    tree()
    const r = await run('list_folder', { path: work, recursive: true })
    expect(r.content).toContain('src/\nsrc\\deeper/\nsrc\\deeper\\inner.ts  1 B')
    expect(r.content).toContain('src\\main.ts')
    expect(r.content).toContain('node_modules/')
    expect(r.content).not.toContain('index.js')
  })

  it('stops at max_entries and says so', async () => {
    for (let i = 0; i < 5; i++) writeFileSync(join(work, `f${i}.txt`), 'x')
    const r = await run('list_folder', { path: '.', max_entries: 3 })
    expect(r.content.split('\n').at(-1)).toBe('(3 entries, truncated)')
  })

  it('an empty folder, a missing folder and a file give clear answers', async () => {
    expect((await run('list_folder', { path: '.' })).content).toContain('is empty.')
    expect((await run('list_folder', { path: 'nowhere' })).content.startsWith('ERROR: NOT_FOUND:')).toBe(true)
    writeFileSync(join(work, 'f.txt'), 'x')
    expect((await run('list_folder', { path: 'f.txt' })).content.startsWith('ERROR: BAD_ARGS:')).toBe(true)
  })

  it('removes the API key from file names', async () => {
    writeFileSync(join(work, `${KEY}.txt`), 'x')
    const r = await run('list_folder', { path: '.' })
    expect(r.content).not.toContain(KEY)
    expect(existsSync(join(work, `${KEY}.txt`))).toBe(true)
  })
})

describe('executeTool', () => {
  it('refuses wrong arguments with BAD_ARGS before running anything', async () => {
    const r = await run('write_file', { path: 'x.txt' })
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/^ERROR: BAD_ARGS: .*content/)
    expect(existsSync(join(work, 'x.txt'))).toBe(false)
  })
  it('an unknown tool is a BAD_ARGS error, not an exception', async () => {
    expect((await run('teleport', {})).content).toMatch(/^ERROR: BAD_ARGS: The tool teleport is not available\./)
  })
})
