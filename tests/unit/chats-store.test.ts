import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantMessage, ChatIndexEntry, UserMessage } from '@shared/types'
import { initPaths } from '../../src/main/paths'
import { JsonChatStore, truncateChat, zeroUsage } from '../../src/main/storage/chats'

let dir: string
let previousDataDir: string | undefined

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  previousDataDir = process.env.DSD_DATA_DIR
  process.env.DSD_DATA_DIR = dir
  initPaths(process.cwd())
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  if (previousDataDir === undefined) delete process.env.DSD_DATA_DIR
  else process.env.DSD_DATA_DIR = previousDataDir
})

const defaults = () => ({ model: 'test-model', thinking: 'high' as const })
async function newStore(): Promise<JsonChatStore> {
  const store = new JsonChatStore(defaults)
  await store.init()
  return store
}
const user = (text: string): UserMessage => ({
  role: 'user', id: randomUUID(), createdAt: new Date().toISOString(), runId: null, text, images: [], files: [], meta: 'normal'
})
const assistant = (text: string): AssistantMessage => ({
  role: 'assistant', id: randomUUID(), createdAt: new Date().toISOString(), runId: null, text, reasoning: '', toolCalls: [],
  model: 'test-model', thinking: 'off', status: 'done', finishReason: 'stop', error: null, usage: zeroUsage()
})
const indexIds = (): string[] => JSON.parse(readFileSync(join(dir, 'chats-index.json'), 'utf8')).chats.map((e: ChatIndexEntry) => e.id)

describe('truncateChat', () => {
  async function chatWithHistory() {
    const store = await newStore()
    const chat = await store.create(null)
    const [u1, a1, u2, a2] = [user('q1'), assistant('a1'), user('q2'), assistant('a2')]
    chat.messages.push(u1, a1, u2, a2)
    const summary = (id: string, covers: string) => ({ id, createdAt: '', coversThroughMessageId: covers, text: 's' })
    chat.summaries.push(summary('s1', a1.id), summary('s2', a2.id))
    const run = (id: string, last: string | null) => ({
      id, mode: 'chat' as const, status: 'done' as const, startedAt: '', endedAt: '', steps: 1, toolCalls: 0, tasks: [], usage: zeroUsage(), lastMessageId: last, error: null
    })
    chat.runs.push(run('r1', a1.id), run('r2', a2.id), run('r3', null))
    return { chat, u1, a1, u2, a2 }
  }

  it('keeps messages up to the index and drops summaries and runs that point at removed messages', async () => {
    const { chat, u1, a1, u2 } = await chatWithHistory()
    truncateChat(chat, 2)
    expect(chat.messages.map((m) => m.id)).toEqual([u1.id, a1.id, u2.id])
    expect(chat.summaries.map((s) => s.id)).toEqual(['s1'])
    expect(chat.runs.map((r) => r.id)).toEqual(['r1', 'r3'])
  })

  it('an index of -1 empties the chat; an index past the end changes nothing', async () => {
    const { chat } = await chatWithHistory()
    truncateChat(chat, 99)
    expect(chat.messages).toHaveLength(4)
    truncateChat(chat, -1)
    expect(chat.messages).toHaveLength(0)
    expect(chat.summaries).toHaveLength(0)
  })

  it('the cost of the chat so far is kept', async () => {
    const { chat } = await chatWithHistory()
    chat.usage.costUsd = 0.5
    truncateChat(chat, 0)
    expect(chat.usage.costUsd).toBe(0.5)
  })
})

describe('JsonChatStore', () => {
  it('writes the chat file and the index, and a new store instance loads the same messages', async () => {
    const a = await newStore()
    const chat = await a.create(null)
    expect(existsSync(join(dir, 'chats', `${chat.id}.json`))).toBe(true)
    expect(indexIds()).toContain(chat.id)
    expect(JSON.parse(readFileSync(join(dir, 'chats', `${chat.id}.json`), 'utf8')).version).toBe(1)

    chat.messages.push(user('hello there'), assistant('hi!'))
    chat.updatedAt = new Date().toISOString()
    await a.save(chat)

    const b = await newStore()
    const loaded = await b.get(chat.id)
    expect(loaded.messages).toHaveLength(2)
    expect((loaded.messages[0] as UserMessage).text).toBe('hello there')
    expect((await b.list())[0].messageCount).toBe(2)
  })

  it('a new chat gets the model and thinking level from the defaults', async () => {
    const chat = await (await newStore()).create('proj-1')
    expect([chat.model, chat.thinking, chat.projectId, chat.title, chat.titleSource]).toEqual(['test-model', 'high', 'proj-1', 'New chat', 'pending'])
  })

  it('list() puts pinned chats first, then the newest updatedAt', async () => {
    const store = await newStore()
    const a = await store.create(null)
    const b = await store.create(null)
    const c = await store.create(null)
    a.updatedAt = '2026-01-01T00:00:00.000Z'
    b.updatedAt = '2026-03-01T00:00:00.000Z'
    c.updatedAt = '2026-02-01T00:00:00.000Z'
    for (const chat of [a, b, c]) await store.save(chat)
    await store.pin(a.id, true)
    expect((await store.list()).map((e) => e.id)).toEqual([a.id, b.id, c.id])
    await store.pin(a.id, false)
    expect((await store.list()).map((e) => e.id)).toEqual([b.id, c.id, a.id])
  })

  it('rename sets titleSource "user" and pin switches on and off', async () => {
    const store = await newStore()
    const chat = await store.create(null)
    const renamed = await store.rename(chat.id, '  My chat  ')
    expect(renamed.title).toBe('My chat')
    expect((await store.get(chat.id)).titleSource).toBe('user')
    expect((await store.pin(chat.id, true)).pinned).toBe(true)
    expect((await store.pin(chat.id, false)).pinned).toBe(false)
    expect((await (await newStore()).list())[0].title).toBe('My chat')
  })

  it('remove moves the chat to trash and drops it from the index', async () => {
    const store = await newStore()
    const chat = await store.create(null)
    chat.messages.push(user('bye'))
    await store.save(chat)
    await store.remove(chat.id)
    expect(existsSync(join(dir, 'trash', chat.id, `${chat.id}.json`))).toBe(true)
    expect(existsSync(join(dir, 'chats', `${chat.id}.json`))).toBe(false)
    expect(indexIds()).not.toContain(chat.id)
    await expect(store.get(chat.id)).rejects.toThrow('That chat no longer exists.')
  })

  it('remove also moves the images and files folders of the chat', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const store = await newStore()
    const chat = await store.create(null)
    mkdirSync(join(dir, 'images', chat.id), { recursive: true })
    writeFileSync(join(dir, 'images', chat.id, 'a.png'), 'x')
    await store.remove(chat.id)
    expect(existsSync(join(dir, 'trash', chat.id, 'images', 'a.png'))).toBe(true)
    expect(existsSync(join(dir, 'images', chat.id))).toBe(false)
  })

  it('rebuilds the index from the chat files when chats-index.json is gone', async () => {
    const a = await newStore()
    const one = await a.create(null)
    const two = await a.create(null)
    one.messages.push(user('first'))
    two.messages.push(user('second'))
    one.title = 'One'
    await a.save(one)
    await a.save(two)
    const before = await a.list()
    rmSync(join(dir, 'chats-index.json'))
    const b = await newStore()
    expect(await b.list()).toEqual(before)
    expect(existsSync(join(dir, 'chats-index.json'))).toBe(true)
  })

  it('deletes an empty chat older than a minute at start-up, and keeps a fresh one', async () => {
    const a = await newStore()
    const old = await a.create(null)
    const fresh = await a.create(null)
    old.createdAt = new Date(Date.now() - 2 * 60_000).toISOString()
    await a.save(old)
    const b = await newStore()
    const ids = (await b.list()).map((e) => e.id)
    expect(ids).toContain(fresh.id)
    expect(ids).not.toContain(old.id)
    expect(existsSync(join(dir, 'chats', `${old.id}.json`))).toBe(false)
  })

  it('an old chat that has messages is never deleted', async () => {
    const a = await newStore()
    const chat = await a.create(null)
    chat.messages.push(user('keep me'))
    chat.createdAt = new Date(Date.now() - 2 * 60_000).toISOString()
    await a.save(chat)
    expect((await (await newStore()).list()).map((e) => e.id)).toContain(chat.id)
  })

  it('search finds text in assistant messages with a snippet, and title hits come first', async () => {
    const store = await newStore()
    const talk = await store.create(null)
    talk.messages.push(user('Tell me about rodents.'), assistant('The   Capybara is the\nlargest living rodent in the world, found in South America.'))
    await store.save(talk)
    const titled = await store.create(null)
    titled.messages.push(user('nothing relevant'))
    await store.save(titled)
    await store.rename(titled.id, 'Capybara facts')

    const hits = await store.search('capybara')
    expect(hits.map((h) => [h.chatId, h.matchIn])).toEqual([[titled.id, 'title'], [talk.id, 'content']])
    expect(hits[1].snippet).toContain('Capybara is the largest')
    expect(await store.search('   ')).toEqual([])
    expect(await store.search('zzz-not-there')).toEqual([])
  })

  it('search also reads chats that are not in memory', async () => {
    const a = await newStore()
    const chat = await a.create(null)
    chat.messages.push(user('my favorite animal is the capybara'))
    await a.save(chat)
    const b = await newStore()
    expect((await b.search('CAPYBARA')).map((h) => h.chatId)).toEqual([chat.id])
  })

  it('setOptions changes model, thinking and project, and saves', async () => {
    const store = await newStore()
    const chat = await store.create(null)
    await store.setOptions(chat.id, { model: 'other', thinking: 'off', projectId: 'p1' })
    const loaded = await (await newStore()).get(chat.id)
    expect([loaded.model, loaded.thinking, loaded.projectId]).toEqual(['other', 'off', 'p1'])
  })

  it('calls onChange when an index entry changes, but not for a save that changes nothing visible', async () => {
    const store = await newStore()
    const seen: ChatIndexEntry[] = []
    store.onChange = (e) => seen.push(e)
    const chat = await store.create(null)
    expect(seen).toHaveLength(1)
    await store.save(chat)
    expect(seen).toHaveLength(1)
    chat.messages.push(user('x'))
    await store.save(chat)
    expect(seen).toHaveLength(2)
    expect(seen[1].messageCount).toBe(1)
  })

  it('leaves no .tmp file behind after many saves', async () => {
    const store = await newStore()
    const chat = await store.create(null)
    await Promise.all(Array.from({ length: 12 }, (_, i) => { chat.messages.push(user(`m${i}`)); return store.save(chat) }))
    await store.rename(chat.id, 'x')
    const leftovers = [...readdirSync(dir), ...readdirSync(join(dir, 'chats'))].filter((n) => n.endsWith('.tmp'))
    expect(leftovers).toEqual([])
    expect((await (await newStore()).get(chat.id)).messages).toHaveLength(12)
  })

  it('a damaged chat file is not listed after the index is rebuilt', async () => {
    const { writeFileSync } = await import('node:fs')
    const a = await newStore()
    const chat = await a.create(null)
    chat.messages.push(user('ok'))
    await a.save(chat)
    writeFileSync(join(dir, 'chats', 'broken.json'), '{ not json')
    rmSync(join(dir, 'chats-index.json'))
    const b = await newStore()
    expect((await b.list()).map((e) => e.id)).toEqual([chat.id])
  })
})
