import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Chat, ChatIndex, ChatIndexEntry, SearchHit, ThinkingLevel, Usage } from '@shared/types'
import { dataPath } from '../paths'
import { readJson, writeJsonAtomic } from './json'

export function zeroUsage(): Usage {
  return { promptTokens: 0, completionTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, reasoningTokens: 0, costUsd: 0, requests: 0, webSearches: 0 }
}

export function toIndexEntry(c: Chat): ChatIndexEntry {
  return {
    id: c.id, title: c.title, projectId: c.projectId, pinned: c.pinned, createdAt: c.createdAt,
    updatedAt: c.updatedAt, model: c.model, messageCount: c.messages.length, usage: { ...c.usage }
  }
}

/**
 * Keeps messages 0..keepThroughIndex and drops the rest (regenerate and edit-and-resend). Summaries that cover a
 * removed message and run records whose last message is gone are dropped too. The chat's cost so far is kept.
 */
export function truncateChat(chat: Chat, keepThroughIndex: number): void {
  const keep = Math.max(0, keepThroughIndex + 1)
  if (keep < chat.messages.length) chat.messages.length = keep
  const kept = new Set(chat.messages.map((m) => m.id))
  chat.summaries = chat.summaries.filter((s) => kept.has(s.coversThroughMessageId))
  chat.runs = chat.runs.filter((r) => r.lastMessageId === null || kept.has(r.lastMessageId))
}

/** Pinned first, then the most recently updated. */
export function sortEntries(entries: ChatIndexEntry[]): ChatIndexEntry[] {
  return [...entries].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
}

export interface ChatStore {
  init(): Promise<void>
  list(): Promise<ChatIndexEntry[]>
  get(id: string): Promise<Chat>
  create(projectId: string | null): Promise<Chat>
  save(chat: Chat): Promise<void>
  rename(id: string, title: string): Promise<ChatIndexEntry>
  pin(id: string, pinned: boolean): Promise<ChatIndexEntry>
  remove(id: string): Promise<void>
  search(query: string): Promise<SearchHit[]>
  setOptions(id: string, o: { model?: string; thinking?: ThinkingLevel; projectId?: string | null }): Promise<Chat>
}

const EMPTY_CHAT_MAX_AGE_MS = 60_000
const chatFile = (id: string): string => dataPath('chats', `${id}.json`)
const indexFile = (): string => dataPath('chats-index.json')

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** 40 characters before and after the match, whitespace collapsed. */
function snippet(text: string, at: number, length: number): string {
  return text.slice(Math.max(0, at - 40), at + length + 40).replace(/\s+/g, ' ').trim()
}

/**
 * Chats as JSON files (PLAN §6): data/chats/<id>.json plus data/chats-index.json for the sidebar.
 * Opened chats stay in memory, so `get` returns the live object that a running reply updates.
 */
export class JsonChatStore implements ChatStore {
  private cache = new Map<string, Chat>()
  private index = new Map<string, ChatIndexEntry>()
  /** Called when an index entry is created or changes; the main process turns it into a chat_updated event. */
  onChange: ((entry: ChatIndexEntry) => void) | null = null

  constructor(private defaults: () => { model: string; thinking: ThinkingLevel }) {}

  async init(): Promise<void> {
    await mkdir(dataPath('chats'), { recursive: true })
    const onDisk = (await readdir(dataPath('chats'))).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5))
    const saved = await readJson<ChatIndex | null>(indexFile(), null)
    let dirty = false
    const sameChats = saved && saved.version === 1 && Array.isArray(saved.chats) &&
      saved.chats.length === onDisk.length && saved.chats.every((e) => onDisk.includes(e.id))
    if (sameChats) {
      this.index = new Map(saved.chats.map((e) => [e.id, e]))
    } else {
      this.index = await this.rebuildIndex(onDisk)      // the index is missing, damaged or out of date
      dirty = true
    }
    for (const e of [...this.index.values()]) {          // "New chat" that was never used
      if (e.messageCount === 0 && Date.now() - Date.parse(e.createdAt) > EMPTY_CHAT_MAX_AGE_MS) {
        await rm(chatFile(e.id), { force: true })
        this.index.delete(e.id)
        dirty = true
      }
    }
    if (dirty) await this.writeIndex()
  }

  private async rebuildIndex(ids: string[]): Promise<Map<string, ChatIndexEntry>> {
    const index = new Map<string, ChatIndexEntry>()
    for (const id of ids) {
      const chat = await readJson<Chat | null>(chatFile(id), null)
      if (chat && chat.id === id && Array.isArray(chat.messages)) index.set(id, toIndexEntry(chat))
    }
    return index
  }

  private writeIndex(): Promise<void> {
    const file: ChatIndex = { version: 1, chats: [...this.index.values()] }
    return writeJsonAtomic(indexFile(), file)
  }

  private async touchIndex(chat: Chat): Promise<ChatIndexEntry> {
    const next = toIndexEntry(chat)
    const previous = this.index.get(chat.id)
    if (!previous || JSON.stringify(previous) !== JSON.stringify(next)) {
      this.index.set(chat.id, next)
      await this.writeIndex()
      this.onChange?.(next)
    }
    return next
  }

  async list(): Promise<ChatIndexEntry[]> {
    return sortEntries([...this.index.values()])
  }

  async get(id: string): Promise<Chat> {
    const cached = this.cache.get(id)
    if (cached) return cached
    const chat = await readJson<Chat | null>(chatFile(id), null)
    if (!chat || chat.id !== id) throw new Error('That chat no longer exists.')
    this.cache.set(id, chat)
    return chat
  }

  async create(projectId: string | null): Promise<Chat> {
    const now = new Date().toISOString()
    const { model, thinking } = this.defaults()
    const chat: Chat = {
      version: 1, id: randomUUID(), title: 'New chat', titleSource: 'pending', projectId, pinned: false,
      createdAt: now, updatedAt: now, model, thinking, messages: [], summaries: [], runs: [], usage: zeroUsage()
    }
    await this.save(chat)
    return chat
  }

  async save(chat: Chat): Promise<void> {
    chat.version = 1
    this.cache.set(chat.id, chat)
    await writeJsonAtomic(chatFile(chat.id), chat)
    await this.touchIndex(chat)
  }

  async rename(id: string, title: string): Promise<ChatIndexEntry> {
    const chat = await this.get(id)
    chat.title = title.trim().slice(0, 100) || chat.title
    chat.titleSource = 'user'
    await this.save(chat)
    return toIndexEntry(chat)
  }

  async pin(id: string, pinned: boolean): Promise<ChatIndexEntry> {
    const chat = await this.get(id)
    chat.pinned = pinned
    await this.save(chat)
    return toIndexEntry(chat)
  }

  /** Moves the chat file and its images and files folders to data/trash/<id>/. */
  async remove(id: string): Promise<void> {
    await this.get(id)
    const trash = dataPath('trash', id)
    await mkdir(trash, { recursive: true })
    await rename(chatFile(id), join(trash, `${id}.json`))
    for (const folder of ['images', 'files']) {
      const from = dataPath(folder, id)
      if (await exists(from)) await rename(from, join(trash, folder))
    }
    this.cache.delete(id)
    this.index.delete(id)
    await this.writeIndex()
  }

  /** Title hits first, then content hits (user and assistant text), one chat file at a time; at most 50. */
  async search(query: string): Promise<SearchHit[]> {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const entries = sortEntries([...this.index.values()])
    const hits: SearchHit[] = entries
      .filter((e) => e.title.toLowerCase().includes(q))
      .map((e) => ({ chatId: e.id, title: e.title, snippet: e.title, matchIn: 'title' as const }))
    const titled = new Set(hits.map((h) => h.chatId))
    for (const e of entries) {
      if (hits.length >= 50) break
      if (titled.has(e.id)) continue
      const chat = this.cache.get(e.id) ?? (await readJson<Chat | null>(chatFile(e.id), null))
      for (const m of chat?.messages ?? []) {
        if (m.role === 'tool') continue
        const at = m.text.toLowerCase().indexOf(q)
        if (at >= 0) {
          hits.push({ chatId: e.id, title: e.title, snippet: snippet(m.text, at, q.length), matchIn: 'content' })
          break
        }
      }
    }
    return hits.slice(0, 50)
  }

  async setOptions(id: string, o: { model?: string; thinking?: ThinkingLevel; projectId?: string | null }): Promise<Chat> {
    const chat = await this.get(id)
    if (o.model) chat.model = o.model
    if (o.thinking) chat.thinking = o.thinking
    if (o.projectId !== undefined) chat.projectId = o.projectId
    await this.save(chat)
    return chat
  }
}
