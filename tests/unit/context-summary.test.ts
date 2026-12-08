import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { AssistantMessage, Chat, Message, RunRecord, ToolMessage, UserMessage } from '@shared/types'
import { buildApiMessages, chooseSummaryCut, estimateMessageTokens, estimateTokens, summaryStart } from '../../src/main/agent/context'
import type { ActiveRun } from '../../src/main/agent/runs'
import { contextLimit, summarizeIfNeeded, transcriptOf } from '../../src/main/agent/summarize'
import { defaultCaps, type ModelCaps } from '../../src/main/deepseek/models'
import type { ApiMessage } from '../../src/main/deepseek/request'
import { zeroUsage, type ChatStore } from '../../src/main/storage/chats'
import { SettingsStore } from '../../src/main/storage/settings'

const now = '2026-12-07T10:00:00.000Z'
const caps: ModelCaps = { ...defaultCaps('deepseek-v4-pro'), vision: false }
/** Text that the estimate counts as `tokens` tokens (3 characters each). */
const words = (tokens: number): string => 'x'.repeat(tokens * 3)

const user = (tokens: number, text = words(tokens)): UserMessage =>
  ({ role: 'user', id: randomUUID(), createdAt: now, runId: null, text, images: [], files: [], meta: 'normal' })
const assistant = (tokens: number, calls: string[] = [], reasoning = ''): AssistantMessage => ({
  role: 'assistant', id: randomUUID(), createdAt: now, runId: null, text: words(tokens), reasoning, model: 'm', thinking: 'off', status: 'done',
  finishReason: 'stop', error: null, usage: null, toolCalls: calls.map((id) => ({ id, name: 'read_file', argumentsJson: '{}' }))
})
const tool = (id: string, tokens: number): ToolMessage =>
  ({ role: 'tool', id: randomUUID(), createdAt: now, runId: null, toolCallId: id, name: 'read_file', content: words(tokens), images: [], isError: false, durationMs: 1 })
const chatOf = (messages: Message[]): Chat => ({
  version: 1, id: 'chat', title: 't', titleSource: 'auto', projectId: null, pinned: false, createdAt: now, updatedAt: now,
  model: 'm', thinking: 'off', messages, summaries: [], runs: [], usage: zeroUsage()
})
const withSummaryThrough = (chat: Chat, index: number, text = 'The user asked about tea.'): Chat => {
  chat.summaries = [{ id: randomUUID(), createdAt: now, coversThroughMessageId: chat.messages[index].id, text }]
  return chat
}
const kept = (chat: Chat, cut: number): number => chat.messages.slice(cut).reduce((n, m) => n + estimateMessageTokens(m), 0)

describe('estimateTokens', () => {
  it('counts characters / 3 for all text, 1100 per picture and 4 per message, rounded up', () => {
    const msgs: ApiMessage[] = [
      { role: 'system', content: 'x'.repeat(300) },
      { role: 'user', content: [{ type: 'text', text: 'y'.repeat(30) }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }] },
      { role: 'assistant', content: 'z'.repeat(60), reasoning_content: 'r'.repeat(30), tool_calls: [{ id: '1', type: 'function', function: { name: 'read_file', arguments: 'a'.repeat(30) } }] },
      { role: 'tool', tool_call_id: '1', content: 'w'.repeat(3) }
    ]
    // (300 + 30 + 60 + 30 + 30 + 3) / 3 = 151 (rounded up), plus 4 * 4 and one picture
    expect(estimateTokens(msgs)).toBe(151 + 16 + 1100)
  })

  it('an assistant message with no content (only tool calls) still counts its arguments', () => {
    const msgs: ApiMessage[] = [{ role: 'assistant', content: null, reasoning_content: '', tool_calls: [{ id: '1', type: 'function', function: { name: 'x', arguments: 'a'.repeat(90) } }] }]
    expect(estimateTokens(msgs)).toBe(30 + 4)
  })
})

describe('chooseSummaryCut', () => {
  it('keeps a tail of about 30% of the limit and starts it with a user message', () => {
    const msgs: Message[] = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? user(100) : assistant(100)))
    const chat = chatOf(msgs)
    const limit = 2000
    const cut = chooseSummaryCut(chat, limit)
    expect(cut).not.toBeNull()
    expect(chat.messages[cut!].role).toBe('user')
    expect(kept(chat, cut!)).toBeGreaterThanOrEqual(limit * 0.25)
    expect(kept(chat, cut!)).toBeLessThanOrEqual(limit * 0.45)
  })

  it('prefers a user message: the cut moves forward past tool results and assistant messages', () => {
    const msgs = [user(50), assistant(50, ['c1']), tool('c1', 500), assistant(50), user(50), assistant(50)]
    const cut = chooseSummaryCut(chatOf(msgs), 1000)             // the 30% boundary falls on the tool message at index 2
    expect(cut).toBe(4)
  })

  it('never returns the index of a tool message', () => {
    const shapes: Message[][] = [
      [user(50), assistant(50, ['a', 'b']), tool('a', 400), tool('b', 400), assistant(50)],
      [user(50), assistant(50, ['a']), tool('a', 400), assistant(50, ['b']), tool('b', 400)],
      [user(50), assistant(50, ['a']), tool('a', 50), assistant(50, ['b']), tool('b', 50), assistant(50, ['c']), tool('c', 900)]
    ]
    for (const msgs of shapes) {
      for (const limit of [200, 500, 1000, 3000]) {
        const chat = chatOf(msgs)
        const cut = chooseSummaryCut(chat, limit)
        if (cut !== null) expect(chat.messages[cut].role).not.toBe('tool')
      }
    }
  })

  it('uses an assistant message when no user message follows the boundary', () => {
    const chat = chatOf([user(50), assistant(50, ['a']), tool('a', 500), assistant(50, ['b']), tool('b', 500), assistant(50)])
    const cut = chooseSummaryCut(chat, 1000)
    expect(cut).not.toBeNull()
    expect(chat.messages[cut!].role).toBe('assistant')
  })

  it('has nothing to summarize when the whole chat is the tail', () => {
    expect(chooseSummaryCut(chatOf([user(10), assistant(10), user(10)]), 100_000)).toBeNull()
  })

  it('only looks at messages after the newest summary', () => {
    const msgs: Message[] = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? user(100) : assistant(100)))
    const chat = withSummaryThrough(chatOf(msgs), 7)
    expect(summaryStart(chat)).toBe(8)
    const cut = chooseSummaryCut(chat, 1000)
    expect(cut).not.toBeNull()
    expect(cut!).toBeGreaterThan(8)
    expect(chooseSummaryCut(withSummaryThrough(chatOf(msgs), 14), 1000)).toBeNull()
  })
})

describe('summarizeIfNeeded: the window guard (OR §5.4)', () => {
  const deps = () => ({ chats: { save: vi.fn(async () => {}) } as unknown as ChatStore, settings: new SettingsStore() })
  const run = { runId: 'r1', chatId: 'chat', mode: 'chat', abort: new AbortController() } as unknown as ActiveRun
  const rec = { usage: zeroUsage() } as RunRecord

  it('a window that the system prompt and the tool definitions alone fill ends the run with a plain message', async () => {
    const small: ModelCaps = { ...caps, contextWindow: 8_192 }
    await expect(summarizeIfNeeded(deps(), run, chatOf([user(1)]), rec, small, null, [], 7_000))
      .rejects.toThrow("This model's context window (8K tokens) is too small for this chat.")
  })

  it('the limit is 85% of the window: just under it, the run goes on', async () => {
    const window8k: ModelCaps = { ...caps, contextWindow: 8_192 }
    const { settings } = deps()
    const systemTokens = estimateTokens((await buildApiMessages(chatOf([user(1)]), settings.get(), window8k, null, { mode: 'chat', offeredTools: [] })).slice(0, 1))
    const room = Math.floor(8_192 * 0.85) - systemTokens
    await expect(summarizeIfNeeded(deps(), run, chatOf([user(1)]), rec, window8k, null, [], room - 5)).resolves.toBeUndefined()
    await expect(summarizeIfNeeded(deps(), run, chatOf([user(1)]), rec, window8k, null, [], room + 5)).rejects.toThrow(/too small/)
  })

  it('with room it does nothing and asks for no summary', async () => {
    const d = deps()
    await expect(summarizeIfNeeded(d, run, chatOf([user(1)]), rec, caps, null, [], 7_000)).resolves.toBeUndefined()
    expect(d.chats.save).not.toHaveBeenCalled()
  })
})

describe('buildApiMessages with a summary', () => {
  const build = (chat: Chat) => buildApiMessages(chat, DEFAULT_SETTINGS, caps, null, { mode: 'chat', offeredTools: [] })

  it('starts after the covered message, and the system message carries the summary text', async () => {
    const chat = withSummaryThrough(chatOf([user(1, 'first'), assistant(1), user(1, 'second'), assistant(1), user(1, 'third')]), 3)
    const msgs = await build(chat)
    expect(msgs[0].role).toBe('system')
    expect(msgs[0].content).toContain('Summary of the earlier part of this conversation:\nThe user asked about tea.')
    expect(msgs).toHaveLength(2)
    expect(msgs[1]).toEqual({ role: 'user', content: 'third' })
  })

  it('without a summary everything is sent and the system message has no summary section', async () => {
    const msgs = await build(chatOf([user(1, 'first'), assistant(1), user(1, 'second')]))
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(String(msgs[0].content)).not.toContain('Summary of the earlier part')
  })

  it('assistant messages always carry reasoning_content as a string', async () => {
    const msgs = await build(chatOf([user(1, 'q'), assistant(2, [], ''), user(1, 'q2'), assistant(2, [], 'thinking...')]))
    const assistants = msgs.filter((m) => m.role === 'assistant')
    expect(assistants).toHaveLength(2)
    expect(assistants.map((m) => (m.role === 'assistant' ? m.reasoning_content : null))).toEqual(['', 'thinking...'])
  })

  it('an empty assistant message without tool calls is skipped', async () => {
    const empty = { ...assistant(1), text: '' }
    const msgs = await build(chatOf([user(1, 'q'), empty, user(1, 'again')]))
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user'])         // the skipped reply leaves two user messages, which are merged
    expect(msgs[1].content).toBe('q\n\nagain')
  })

  it('two consecutive user messages are merged', async () => {
    const msgs = await build(chatOf([user(1, 'one'), user(1, 'two')]))
    expect(msgs).toHaveLength(2)
    expect(msgs[1]).toEqual({ role: 'user', content: 'one\n\ntwo' })
  })
})

describe('transcriptOf and contextLimit', () => {
  it('writes USER, ASSISTANT and TOOL lines, with tool results cut at 2000 characters', () => {
    const msgs = [user(1, 'Hello'), assistant(0, ['c1']), tool('c1', 1000)]
    msgs[1] = { ...(msgs[1] as AssistantMessage), text: 'Reading.' }
    const t = transcriptOf(msgs)
    expect(t).toContain('USER: Hello')
    expect(t).toContain('ASSISTANT: Reading. [called read_file {}]')
    const toolLine = t.split('\n\n').find((l) => l.startsWith('TOOL read_file: '))!
    expect(toolLine.length).toBe('TOOL read_file: '.length + 2000)
  })

  it('the limit is the smaller of the setting and the model window; 0 means the window', () => {
    expect(contextLimit(6000, caps)).toBe(6000)
    expect(contextLimit(0, caps)).toBe(1_048_576)
    expect(contextLimit(5_000_000, caps)).toBe(1_048_576)
  })
})
