import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { buildApiMessages, projectPromptParts } from '../../src/main/agent/context'
import { defaultCaps } from '../../src/main/deepseek/models'
import { ingestFile } from '../../src/main/files/ingest'
import { fromRel, initPaths } from '../../src/main/paths'
import { JsonChatStore, zeroUsage } from '../../src/main/storage/chats'
import { ProjectStore } from '../../src/main/storage/projects'
import type { Chat } from '@shared/types'

let chats: JsonChatStore
let projects: ProjectStore

beforeEach(async () => {
  process.env.DSD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dsd-projects-'))
  initPaths(process.cwd())
  chats = new JsonChatStore(() => ({ model: 'm', thinking: 'off' }))
  await chats.init()
  projects = new ProjectStore(chats)
  await projects.load()
})

describe('ProjectStore', () => {
  it('creates, updates and lists projects, newest change first', async () => {
    const a = await projects.create('  Alpha  ')
    const b = await projects.create('')
    expect(a.name).toBe('Alpha')
    expect(b.name).toBe('New project')
    expect(a).toMatchObject({ instructions: '', workingFolder: null, files: [] })

    await new Promise((r) => setTimeout(r, 5))
    const updated = await projects.update(a.id, { name: 'Alpha 2', instructions: 'Be brief.', workingFolder: 'C:\\work' })
    expect(updated).toMatchObject({ name: 'Alpha 2', instructions: 'Be brief.', workingFolder: 'C:\\work' })
    expect(projects.list().map((p) => p.id)).toEqual([a.id, b.id])
    expect((await projects.update(a.id, { workingFolder: null })).workingFolder).toBeNull()
    expect((await projects.update(a.id, { name: '   ' })).name).toBe('Alpha 2')           // an empty name is ignored
  })

  it('is saved and comes back after a restart', async () => {
    const p = await projects.create('Keep me')
    await projects.update(p.id, { instructions: 'Remember this.' })
    const again = new ProjectStore(chats)
    await again.load()
    expect(again.get(p.id)).toMatchObject({ name: 'Keep me', instructions: 'Remember this.' })
    expect(JSON.parse(readFileSync(join(process.env.DSD_DATA_DIR!, 'projects.json'), 'utf8')).version).toBe(1)
  })

  it('deleting a project takes its chats out of it but keeps the chats', async () => {
    const p = await projects.create('Doomed')
    const other = await projects.create('Other')
    const inside = await chats.create(p.id)
    const alsoInside = await chats.create(p.id)
    const elsewhere = await chats.create(other.id)
    await projects.remove(p.id)
    expect(projects.get(p.id)).toBeUndefined()
    expect((await chats.get(inside.id)).projectId).toBeNull()
    expect((await chats.get(alsoInside.id)).projectId).toBeNull()
    expect((await chats.get(elsewhere.id)).projectId).toBe(other.id)
    expect((await chats.list()).find((e) => e.id === inside.id)?.projectId).toBeNull()
    await expect(projects.update(p.id, { name: 'x' })).rejects.toThrow('That project no longer exists.')
    await expect(projects.remove(p.id)).rejects.toThrow('That project no longer exists.')
  })

  it('adds and removes files, and deletes their saved copies', async () => {
    const p = await projects.create('With files')
    const ref = await ingestFile({ kind: 'project', id: p.id }, 'notes.txt', Buffer.from('The password hint is OCTOPUS.'))
    const withFile = await projects.addFile(p.id, ref)
    expect(withFile.files.map((f) => f.name)).toEqual(['notes.txt'])
    await projects.addFile(p.id, { ...ref, chars: 99 })                                  // the same file again replaces it
    expect(projects.get(p.id)!.files).toHaveLength(1)
    expect(existsSync(fromRel(ref.textPath))).toBe(true)

    const without = await projects.removeFile(p.id, ref.id)
    expect(without.files).toEqual([])
    expect(existsSync(fromRel(ref.textPath))).toBe(false)

    const second = await ingestFile({ kind: 'project', id: p.id }, 'b.txt', Buffer.from('b'))
    await projects.addFile(p.id, second)
    await projects.remove(p.id)
    expect(existsSync(fromRel(second.textPath))).toBe(false)                              // the project's folder of copies is gone
  })
})

describe('the project in the system prompt', () => {
  const caps = { ...defaultCaps('deepseek-v4-pro'), vision: false, contextWindow: 1_000_000, maxOutput: 100_000 }
  const chatIn = (projectId: string): Chat => ({
    version: 1, id: 'c', title: 't', titleSource: 'auto', projectId, pinned: false, createdAt: '', updatedAt: '', model: 'm', thinking: 'off',
    messages: [], summaries: [], runs: [], usage: zeroUsage()
  })

  it('short files are written out in <file> blocks after the instructions', async () => {
    const p = await projects.create('Test Proj')
    await projects.update(p.id, { instructions: 'Always end every reply with the word ZEBRA.' })
    await projects.addFile(p.id, await ingestFile({ kind: 'project', id: p.id }, 'notes.txt', Buffer.from('The password hint is OCTOPUS.')))
    const [system] = await buildApiMessages(chatIn(p.id), DEFAULT_SETTINGS, caps, projects.get(p.id)!, { mode: 'chat', offeredTools: [] })
    const text = String(system.content)
    expect(text).toContain('Project "Test Proj" instructions:\nAlways end every reply with the word ZEBRA.\nProject files:\n<file name="notes.txt" kind="text">\nThe password hint is OCTOPUS.\n</file>')
  })

  it('files that are long in total are only listed, with the path of their text', async () => {
    const p = await projects.create('Big')
    const big = await ingestFile({ kind: 'project', id: p.id }, 'big.txt', Buffer.from('word '.repeat(13_000)))   // 65,000 characters
    await projects.addFile(p.id, big)
    const parts = await projectPromptParts(projects.get(p.id)!)
    expect(parts.files).toContain('Read them with read_file')
    expect(parts.files).toContain(`- big.txt (${big.chars} chars): ${fromRel(big.textPath)}`)
    expect(parts.files).not.toContain('<file')
  })

  it('a scanned PDF in a project is not given as pictures', async () => {
    const p = await projects.create('Scans')
    const scan = await ingestFile({ kind: 'project', id: p.id }, 'scan.pdf', readFileSync(join(process.cwd(), 'tests', 'fixtures', 'generated', 'scanned.pdf')))
    await projects.addFile(p.id, scan)
    expect((await projectPromptParts(projects.get(p.id)!)).files).toContain('(scanned PDF: it has no text layer)')
  }, 30_000)

  it('a project with no files has no files section', async () => {
    const p = await projects.create('Empty')
    const parts = await projectPromptParts(projects.get(p.id)!)
    expect(parts.files).toBe('')
    const [system] = await buildApiMessages(chatIn(p.id), DEFAULT_SETTINGS, caps, projects.get(p.id)!, { mode: 'chat', offeredTools: [] })
    expect(String(system.content)).toContain('Project "Empty" instructions:')
    expect(String(system.content)).not.toContain('Project files:')
  })
})
