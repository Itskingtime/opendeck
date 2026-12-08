import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import type { AssistantMessage, Chat, ImageRef, Message, ToolMessage, UserMessage } from '@shared/types'
import { isImageRejection } from '../../src/main/agent/loop'
import { buildApiMessages } from '../../src/main/agent/context'
import { DeepSeekError } from '../../src/main/deepseek/errors'
import { defaultCaps, getModelCaps, setModelVision, type ModelCaps } from '../../src/main/deepseek/models'
import type { ApiContentPart, ApiMessage, ChatRequest } from '../../src/main/deepseek/request'
import { ingestImage } from '../../src/main/images/process'
import { initPaths } from '../../src/main/paths'
import { zeroUsage } from '../../src/main/storage/chats'

const FIXTURES = join(process.cwd(), 'tests', 'fixtures', 'generated')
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

const caps = (vision: boolean): ModelCaps => ({ ...defaultCaps('deepseek-flash'), vision })
const picture = (name = 'red.png'): Promise<ImageRef> => ingestImage('chat', name, readFileSync(join(FIXTURES, name)), DEFAULT_SETTINGS.images)
const now = '2026-12-07T10:00:00.000Z'

const user = (text: string, images: ImageRef[] = [], meta: UserMessage['meta'] = 'normal'): UserMessage =>
  ({ role: 'user', id: randomUUID(), createdAt: now, runId: null, text, images, files: [], meta })
const assistantCalling = (...ids: string[]): AssistantMessage => ({
  role: 'assistant', id: randomUUID(), createdAt: now, runId: null, text: '', reasoning: 'thinking', model: 'm', thinking: 'low', status: 'done',
  finishReason: 'tool_calls', error: null, usage: null, toolCalls: ids.map((id) => ({ id, name: 'take_screenshot', argumentsJson: '{}' }))
})
const toolResult = (id: string, content: string, images: ImageRef[] = []): ToolMessage =>
  ({ role: 'tool', id: randomUUID(), createdAt: now, runId: null, toolCallId: id, name: 'take_screenshot', content, images, isError: false, durationMs: 1 })
const chatOf = (messages: Message[]): Chat => ({
  version: 1, id: 'chat', title: 't', titleSource: 'auto', projectId: null, pinned: false, createdAt: now, updatedAt: now,
  model: 'm', thinking: 'low', messages, summaries: [], runs: [], usage: zeroUsage()
})
const build = (chat: Chat, c: ModelCaps, settings: Settings = DEFAULT_SETTINGS) =>
  buildApiMessages(chat, settings, c, null, { mode: 'chat', offeredTools: [] })
const parts = (m: ApiMessage): ApiContentPart[] => (typeof m.content === 'string' || m.content === null ? [] : m.content)

describe('user messages with images', () => {
  it('with vision the content is one text part and one image_url part per image', async () => {
    const msgs = await build(chatOf([user('What are these?', [await picture('red.png'), await picture('blue.jpg')])]), caps(true))
    const content = parts(msgs[1])
    expect(content.map((p) => p.type)).toEqual(['text', 'image_url', 'image_url'])
    for (const p of content.slice(1)) expect(p.type === 'image_url' && p.image_url.url.startsWith('data:image/')).toBe(true)
    expect(content[0]).toEqual({ type: 'text', text: 'What are these?' })
  })

  it('without vision the content is a string with a note about the images', async () => {
    const msgs = await build(chatOf([user('What are these?', [await picture('red.png'), await picture('blue.jpg')])]), caps(false))
    expect(typeof msgs[1].content).toBe('string')
    expect(msgs[1].content as string).toMatch(/^What are these\?\n\n\[2 image\(s\) attached, but the current model cannot read images\.\]$/)
  })

  it('a message with only a picture has no empty text part', async () => {
    const msgs = await build(chatOf([user('', [await picture()])]), caps(true))
    expect(parts(msgs[1]).map((p) => p.type)).toEqual(['image_url'])
  })

  it('consecutive user messages are merged: text with text, and text with pictures', async () => {
    const msgs = await build(chatOf([user('one'), user('Step limit reached.', [], 'system_note')]), caps(true))
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user'])
    expect(msgs[1].content).toBe('one\n\nStep limit reached.')
    const withPicture = await build(chatOf([user('look', [await picture()]), user('and this')]), caps(true))
    expect(withPicture.map((m) => m.role)).toEqual(['system', 'user'])
    expect(parts(withPicture[1]).map((p) => p.type)).toEqual(['text', 'image_url', 'text'])
  })
})

describe('pictures in tool results', () => {
  async function fiveShots(): Promise<Chat> {
    const messages: Message[] = [user('go')]
    for (let i = 1; i <= 5; i++) {
      messages.push(assistantCalling(`c${i}`), toolResult(`c${i}`, `Screenshot ${i}`, [await picture('red.png')]))
    }
    return chatOf(messages)
  }
  const tools = (msgs: ApiMessage[]) => msgs.filter((m) => m.role === 'tool')

  it('keeps pictures only for the last 3 tool results; older ones get a note', async () => {
    const t = tools(await build(await fiveShots(), caps(true)))
    expect(t).toHaveLength(5)
    expect(t.map((m) => typeof m.content === 'string')).toEqual([true, true, false, false, false])
    expect(t[0].content).toBe('Screenshot 1\n[screenshot omitted to save context]')
    expect(t[1].content).toBe('Screenshot 2\n[screenshot omitted to save context]')
    expect(parts(t[2]).map((p) => p.type)).toEqual(['text', 'image_url'])
    expect(parts(t[4])[0]).toEqual({ type: 'text', text: 'Screenshot 5' })
  })

  it('keepScreenshots is respected', async () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.control.keepScreenshots = 1
    const t = tools(await build(await fiveShots(), caps(true), settings))
    expect(t.map((m) => typeof m.content === 'string')).toEqual([true, true, true, true, false])
  })

  it('a model that cannot read images gets only the text and the note', async () => {
    const t = tools(await build(await fiveShots(), caps(false)))
    expect(t.every((m) => typeof m.content === 'string' && m.content.endsWith('[screenshot omitted to save context]'))).toBe(true)
  })

  it('with toolImagesAsUserMessage the tool content is a string and a user message with the pictures follows the whole tool group', async () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.images.toolImagesAsUserMessage = true
    const chat = chatOf([user('go'), assistantCalling('a', 'b'), toolResult('a', 'first', [await picture()]), toolResult('b', 'second', [await picture()])])
    const msgs = await build(chat, caps(true), settings)
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'tool', 'user'])
    expect(msgs[3].content).toBe('first')
    expect(msgs[4].content).toBe('second')
    expect(parts(msgs[5]).map((p) => p.type)).toEqual(['text', 'image_url', 'image_url'])
    expect(parts(msgs[5])[0]).toEqual({ type: 'text', text: '[Images from tool results]' })
  })

  it('on OpenRouter the pictures of tools always follow in a user message, also with toolImagesAsUserMessage off (OR §5.5)', async () => {
    const openrouter: ModelCaps = { ...defaultCaps('x/y'), vision: true }
    const chat = chatOf([user('go'), assistantCalling('a'), toolResult('a', 'shot', [await picture()])])
    const msgs = await build(chat, openrouter)
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user'])
    expect(msgs[3].content).toBe('shot')
    expect(parts(msgs[4]).map((p) => p.type)).toEqual(['text', 'image_url'])
    const own = await build(chat, caps(true))                          // DeepSeek's own API keeps them inside the tool message
    expect(own.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool'])
  })

  it('the pictures of a tool group are merged into the next user message', async () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.images.toolImagesAsUserMessage = true
    const chat = chatOf([user('go'), assistantCalling('a'), toolResult('a', 'shot', [await picture()]), user('and now?')])
    const msgs = await build(chat, caps(true), settings)
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user'])
    expect(parts(msgs[4]).map((p) => p.type)).toEqual(['text', 'image_url', 'text'])
  })

  it('the assistant message that called the tools keeps its tool_calls and reasoning_content', async () => {
    const msgs = await build(await fiveShots(), caps(true))
    const a = msgs.find((m) => m.role === 'assistant')
    expect(a).toMatchObject({ role: 'assistant', content: null, reasoning_content: 'thinking' })
    expect(a && 'tool_calls' in a ? a.tool_calls?.[0] : null).toEqual({ id: 'c1', type: 'function', function: { name: 'take_screenshot', arguments: '{}' } })
  })
})

describe('tool calls that never got a result (the app was closed in the middle)', () => {
  it('each one gets a result right after the assistant message, so the API accepts the next request', async () => {
    const msgs = await build(chatOf([user('go'), assistantCalling('c1', 'c2'), toolResult('c1', 'ok'), user('and now?')]), caps(false))
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'tool', 'user'])
    const ids = msgs.flatMap((m) => (m.role === 'tool' ? [m.tool_call_id] : []))
    expect(ids.sort()).toEqual(['c1', 'c2'])
    expect(msgs.find((m) => m.role === 'tool' && m.tool_call_id === 'c2')?.content).toMatch(/^ERROR: INTERRUPTED:/)
    expect(msgs.find((m) => m.role === 'tool' && m.tool_call_id === 'c1')?.content).toBe('ok')
  })
})

describe('isImageRejection', () => {
  const withImage ={ model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }] }] } as ChatRequest
  const textOnly = { model: 'm', messages: [{ role: 'user', content: 'x' }] } as ChatRequest
  const err = (status: number, apiMessage: string) => new DeepSeekError('http', status, 'x', apiMessage)

  it('is true for a 400, 404 or 422 that mentions images when the request had pictures', () => {
    expect(isImageRejection(err(400, 'unknown variant `image_url`, expected `text`'), withImage)).toBe(true)
    expect(isImageRejection(err(404, 'No endpoints found that support image input'), withImage)).toBe(true)
    expect(isImageRejection(err(422, 'this model does not support multimodal input'), withImage)).toBe(true)
  })
  it('is false for other statuses, other messages, other errors, or a request without pictures', () => {
    expect(isImageRejection(err(429, 'image rate limit'), withImage)).toBe(false)
    expect(isImageRejection(err(400, 'bad temperature'), withImage)).toBe(false)
    expect(isImageRejection(err(404, 'No endpoints found that support image input'), textOnly)).toBe(false)
    expect(isImageRejection(new Error('image'), withImage)).toBe(false)
  })
})

describe('setModelVision', () => {
  it('remembers that a model cannot read images', () => {
    expect(getModelCaps('deepseek-flash').vision).toBe(true)
    setModelVision('deepseek-flash', false)
    expect(getModelCaps('deepseek-flash').vision).toBe(false)
    setModelVision('deepseek-flash', true)
    expect(getModelCaps('deepseek-flash').vision).toBe(true)
  })
})
