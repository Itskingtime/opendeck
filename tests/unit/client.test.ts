import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  completeChat, setRetryDelaysForTests, streamChat, streamChatWithRetry, type StreamCallbacks
} from '../../src/main/deepseek/client'
import { autoTitle, cleanTitle } from '../../src/main/agent/title'
import type { Chat } from '@shared/types'
import type { ChatStore } from '../../src/main/storage/chats'
import { SettingsStore } from '../../src/main/storage/settings'
import { DeepSeekError } from '../../src/main/deepseek/errors'
import { defaultCaps, listModels, resetModelCache, setModelVision, type CapsMap } from '../../src/main/deepseek/models'
import { buildChatRequest } from '../../src/main/deepseek/request'
import { loadEnv } from '../../src/main/env'
import { getEndpoints, initCatalog } from '../../src/main/openrouter/catalog'

const KEY = 'sk-test-123'
const MSG_401 = 'DeepSeek rejected the API key (401). Change it in Settings > Keys.'
const enc = new TextEncoder()
const signal = (): AbortSignal => new AbortController().signal

function useEnv(text: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  writeFileSync(join(dir, '.env'), text)
  loadEnv(dir)
}

type Ev = string | Record<string, unknown>
const frame = (ev: Ev): string => (typeof ev === 'string' ? ev : `data: ${JSON.stringify(ev)}\n\n`)

/** A streaming Response. With `failAfter` the stream errors once all events have been read. */
function sse(events: Ev[], opts: { failAfter?: Error } = {}): Response {
  let sent = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!sent) {
        sent = true
        for (const ev of events) controller.enqueue(enc.encode(frame(ev)))
        if (!opts.failAfter) controller.close()
        return
      }
      controller.error(opts.failAfter)
    }
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status })
const okStream = (): Response =>
  sse([
    { choices: [{ delta: { role: 'assistant', content: 'OK' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
    'data: [DONE]\n\n'
  ])

const fetchMock = vi.fn()
const request = buildChatRequest({
  model: 'm', thinking: 'off', temperature: 1, maxOutputTokens: 0, messages: [{ role: 'user', content: 'hi' }], tools: [], caps: defaultCaps('m')
})
const noop: StreamCallbacks = { onReasoning() {}, onText() {}, onToolCallStart() {} }

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  useEnv(`DEEPSEEK_API_KEY=${KEY}\n`)
  setRetryDelaysForTests([1, 1, 1])
  resetModelCache()
  initCatalog(mkdtempSync(join(tmpdir(), 'dsd-catalog-')))     // nothing from an earlier test stays in memory
})
afterEach(() => { vi.unstubAllGlobals() })

describe('streamChat', () => {
  it('(a) streams thinking, text and a tool call, skips keep-alive, reads usage', async () => {
    fetchMock.mockResolvedValueOnce(sse([
      { choices: [{ delta: { role: 'assistant', reasoning_content: 'Let me' } }] },
      { choices: [{ delta: { reasoning_content: ' think' } }] },
      { choices: [{ delta: { content: 'Hel' } }] },
      { choices: [{ delta: { content: 'lo' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'get_time', arguments: '' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"tz":' } }] } }] },
      ': keep-alive\n\n',
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"UTC"}' } }] } }] },
      {
        choices: [{ delta: {}, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_cache_hit_tokens: 4, prompt_cache_miss_tokens: 6 }
      },
      'data: [DONE]\n\n'
    ]))
    const seen = { reasoning: [] as string[], text: [] as string[], starts: [] as string[] }
    const res = await streamChat(request, signal(), {
      onReasoning: (d) => seen.reasoning.push(d),
      onText: (d) => seen.text.push(d),
      onToolCallStart: (i, id, name) => seen.starts.push(`${i}:${id}:${name}`)
    })
    expect(res.text).toBe('Hello')
    expect(res.reasoning).toBe('Let me think')
    expect(res.toolCalls[0]).toEqual({ id: 'call_1', name: 'get_time', argumentsJson: '{"tz":"UTC"}' })
    expect(res.toolCalls).toHaveLength(1)
    expect(res.finishReason).toBe('tool_calls')
    expect(res.usage).toMatchObject({ prompt_tokens: 10, completion_tokens: 5, prompt_cache_hit_tokens: 4, prompt_cache_miss_tokens: 6 })
    expect(seen.reasoning).toEqual(['Let me', ' think'])
    expect(seen.text).toEqual(['Hel', 'lo'])
    expect(seen.starts).toEqual(['0:call_1:get_time'])

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    const sent = JSON.parse(init.body as string)
    expect(sent.stream).toBe(true)
    expect(sent.stream_options).toEqual({ include_usage: true })
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`)
  })

  it('(b) a 401 throws a DeepSeekError with the exact 401 text', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: { message: 'Authentication Fails' } }))
    const e = await streamChat(request, signal(), noop).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(DeepSeekError)
    expect((e as DeepSeekError).message).toBe(MSG_401)
  })

  it('(c) two 503 answers are retried, then it works', async () => {
    let calls = 0
    fetchMock.mockImplementation(async () => (++calls <= 2 ? json(503, { error: { message: 'busy' } }) : okStream()))
    const onRetry = vi.fn()
    const res = await streamChatWithRetry(request, signal(), noop, onRetry)
    expect(res.text).toBe('OK')
    expect(onRetry).toHaveBeenCalledTimes(2)
    expect(onRetry.mock.calls[0][0]).toBe(1)
    expect(onRetry.mock.calls[1][0]).toBe(2)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('(d) a stream that fails after sending content throws and is not retried', async () => {
    fetchMock.mockResolvedValueOnce(sse([{ choices: [{ delta: { content: 'Hi' } }] }], { failAfter: new Error('boom') }))
    const onRetry = vi.fn()
    await expect(streamChatWithRetry(request, signal(), noop, onRetry)).rejects.toMatchObject({ kind: 'network' })
    expect(onRetry).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('(e) without a key it throws "No API key." and does not call the network', async () => {
    useEnv('DEEPSEEK_MODEL=x\n')
    await expect(streamChat(request, signal(), noop)).rejects.toThrow(/^No API key\./)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('(f) a stream that ends without [DONE] and without finish_reason is a stream_cut that gets retried', async () => {
    let calls = 0
    fetchMock.mockImplementation(async () => (++calls === 1 ? sse([': keep-alive\n\n']) : okStream()))
    const onRetry = vi.fn()
    const res = await streamChatWithRetry(request, signal(), noop, onRetry)
    expect(res.text).toBe('OK')
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onRetry.mock.calls[0][2]).toBe('Connection closed before the reply finished.')

    fetchMock.mockResolvedValueOnce(sse([]))
    await expect(streamChat(request, signal(), noop)).rejects.toMatchObject({ kind: 'stream_cut' })
  })

  it('a Stop (abort) while waiting is not retried and is an AbortError', async () => {
    const stop = new AbortController()
    fetchMock.mockImplementation(async (_url: string, init: { signal: AbortSignal }) => {
      stop.abort()
      throw Object.assign(new Error('aborted'), { name: 'AbortError', signal: init.signal })
    })
    const onRetry = vi.fn()
    await expect(streamChatWithRetry(request, stop.signal, noop, onRetry)).rejects.toMatchObject({ name: 'AbortError' })
    expect(onRetry).not.toHaveBeenCalled()
  })
})

describe('streamChat on OpenRouter', () => {
  it('reads "reasoning" deltas and maps cached_tokens and cost', async () => {
    fetchMock.mockResolvedValueOnce(sse([
      { choices: [{ delta: { role: 'assistant', reasoning: 'Hmm', reasoning_details: [{ type: 'reasoning.text' }] } }] },
      { choices: [{ delta: { content: '391' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 100, completion_tokens: 5, total_tokens: 105, cost: 0.00012,
          prompt_tokens_details: { cached_tokens: 40 }, completion_tokens_details: { reasoning_tokens: 3 }
        }
      },
      'data: [DONE]\n\n'
    ]))
    const res = await streamChat(request, signal(), noop)
    expect(res.reasoning).toBe('Hmm')
    expect(res.text).toBe('391')
    expect(res.usage).toMatchObject({
      prompt_cache_hit_tokens: 40, prompt_cache_miss_tokens: 60, cost: 0.00012, completion_tokens_details: { reasoning_tokens: 3 }
    })
  })

  it('collects the thinking pieces (merged per type and index, and as they arrived) and the provider that answered', async () => {
    fetchMock.mockResolvedValueOnce(sse([
      { provider: 'DeepInfra', choices: [{ delta: { role: 'assistant', reasoning: 'Let me', reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Let me' }] } }] },
      { choices: [{ delta: { reasoning: ' think', reasoning_details: [{ type: 'reasoning.text', index: 0, text: ' think', signature: 'sig' }] } }] },
      { choices: [{ delta: { content: 'OK' } }] },
      { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.encrypted', index: 1, id: 'e', data: 'ENC' }] } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      'data: [DONE]\n\n'
    ]))
    const res = await streamChat(request, signal(), noop)
    expect(res.reasoning).toBe('Let me think')
    expect(res.reasoningDetails).toEqual([
      { type: 'reasoning.text', index: 0, text: 'Let me think', signature: 'sig' },
      { type: 'reasoning.encrypted', index: 1, id: 'e', data: 'ENC' }
    ])
    expect(res.reasoningPieces.map((p) => p.text ?? p.data)).toEqual(['Let me', ' think', 'ENC'])
    expect(res.servedBy).toBe('DeepInfra')
  })

  it('the provider is also read from a chunk without choices, and without any it stays null (OR-U3)', async () => {
    fetchMock.mockResolvedValueOnce(sse([
      { choices: [{ delta: { content: 'OK' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      { provider: 'Novita', choices: [], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
      'data: [DONE]\n\n'
    ]))
    const first = await streamChat(request, signal(), noop)
    expect(first.servedBy).toBe('Novita')
    expect([first.reasoningDetails, first.reasoningPieces]).toEqual([[], []])
    fetchMock.mockResolvedValueOnce(okStream())
    expect((await streamChat(request, signal(), noop)).servedBy).toBeNull()
  })

  it('a failure reported inside the stream becomes the one-line error for that status', async () => {
    fetchMock.mockResolvedValueOnce(sse([
      { error: { code: 429, message: 'slow down' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] },
      'data: [DONE]\n\n'
    ]))
    await expect(streamChat(request, signal(), noop)).rejects.toMatchObject({
      kind: 'http', status: 429, message: 'DeepSeek rate limit hit (429). Try again in a moment.'
    })
  })

  it('a tool call chunk without an index is still kept', async () => {
    fetchMock.mockResolvedValueOnce(sse([
      { choices: [{ delta: { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{"a":1}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      'data: [DONE]\n\n'
    ]))
    const res = await streamChat(request, signal(), noop)
    expect(res.toolCalls).toEqual([{ id: 'c1', name: 'f', argumentsJson: '{"a":1}' }])
  })

  it('sends a model id with a "/" to the OpenRouter base URL with the OpenRouter key', async () => {
    useEnv(`OPENROUTER_API_KEY=${KEY}\n`)
    fetchMock.mockResolvedValueOnce(okStream())
    await streamChat({ ...request, model: 'deepseek/some-model' }, signal(), noop)
    expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${KEY}`)
  })

  it('a failure reported inside the stream of a "/" model uses the OpenRouter text', async () => {
    useEnv(`OPENROUTER_API_KEY=${KEY}\n`)
    fetchMock.mockResolvedValueOnce(sse([
      { error: { code: 429, message: 'slow down' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] },
      'data: [DONE]\n\n'
    ]))
    await expect(streamChat({ ...request, model: 'x/m' }, signal(), noop)).rejects.toMatchObject({
      kind: 'http', status: 429, message: 'OpenRouter rate limit hit (429). Try again in a moment.'
    })
  })
})

describe('streamChat timing (OR §7.1)', () => {
  /** A streaming Response that sends each event `at` milliseconds after the request. */
  function timedSse(events: [number, Ev][]): Response {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const [at, ev] of events) setTimeout(() => controller.enqueue(enc.encode(frame(ev))), at)
        setTimeout(() => controller.close(), Math.max(...events.map(([at]) => at)) + 5)
      }
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  const finish = (completion: number): Ev => ({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: completion, total_tokens: 10 + completion } })

  it('the first text piece after 300 ms and the end 1000 ms later: delay about 300 ms, speed about 50 tok/s', async () => {
    fetchMock.mockImplementationOnce(async () => timedSse([[300, { choices: [{ delta: { content: 'Hi' } }] }], [1300, finish(50)], [1300, 'data: [DONE]\n\n']]))
    const res = await streamChat(request, signal(), noop)
    expect(Math.abs(res.timing.ttftMs - 300)).toBeLessThan(100)
    expect(Math.abs((res.timing.tokPerSec ?? 0) - 50)).toBeLessThan(15)
    expect(Math.abs(res.timing.totalMs - 1300)).toBeLessThan(150)
  })

  it('a reply of fewer than 20 tokens, or one that came in under 200 ms, has no speed', async () => {
    fetchMock.mockImplementationOnce(async () => timedSse([[100, { choices: [{ delta: { content: 'Hi' } }] }], [1100, finish(10)], [1100, 'data: [DONE]\n\n']]))
    expect((await streamChat(request, signal(), noop)).timing.tokPerSec).toBeNull()
    fetchMock.mockImplementationOnce(async () => timedSse([[50, { choices: [{ delta: { content: 'Hi' } }] }], [120, finish(500)], [120, 'data: [DONE]\n\n']]))
    expect((await streamChat(request, signal(), noop)).timing.tokPerSec).toBeNull()
  })

  it('the delay counts from the first piece of thinking or of tool call, and from a chunk with only thinking details', async () => {
    fetchMock.mockImplementationOnce(async () => timedSse([
      [200, { choices: [{ delta: { reasoning: 'hmm' } }] }], [600, { choices: [{ delta: { content: 'x' } }] }], [700, finish(30)], [700, 'data: [DONE]\n\n']
    ]))
    expect(Math.abs((await streamChat(request, signal(), noop)).timing.ttftMs - 200)).toBeLessThan(100)
    fetchMock.mockImplementationOnce(async () => timedSse([
      [150, { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'x' }] } }] }], [500, { choices: [{ delta: { content: 'x' } }] }], [600, finish(30)], [600, 'data: [DONE]\n\n']
    ]))
    expect(Math.abs((await streamChat(request, signal(), noop)).timing.ttftMs - 150)).toBeLessThan(100)
    fetchMock.mockImplementationOnce(async () => timedSse([
      [250, { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'f', arguments: '{}' } }] } }] }], [300, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }], [300, 'data: [DONE]\n\n']
    ]))
    expect(Math.abs((await streamChat(request, signal(), noop)).timing.ttftMs - 250)).toBeLessThan(100)
  })

  it('a retried request measures only the attempt that worked', async () => {
    let calls = 0
    fetchMock.mockImplementation(async () => (++calls === 1 ? json(503, { error: { message: 'busy' } }) : timedSse([[100, { choices: [{ delta: { content: 'Hi' } }] }], [200, finish(5)], [200, 'data: [DONE]\n\n']])))
    const res = await streamChatWithRetry(request, signal(), noop, () => {})
    expect(calls).toBe(2)
    expect(res.timing.ttftMs).toBeLessThan(200)
  })
})

describe('completeChat', () => {
  it('returns the text and usage from a non-streaming call', async () => {
    fetchMock.mockResolvedValueOnce(json(200, {
      choices: [{ message: { content: 'A title' } }],
      usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9, prompt_tokens_details: { cached_tokens: 5 } }
    }))
    const res = await completeChat(request, signal())
    expect(res.text).toBe('A title')
    expect(res.usage).toMatchObject({ prompt_tokens: 7, prompt_cache_hit_tokens: 5, prompt_cache_miss_tokens: 2 })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).stream).toBe(false)
  })

  it('retries a 500 and then succeeds', async () => {
    let calls = 0
    fetchMock.mockImplementation(async () => (++calls === 1 ? json(500, { error: { message: 'oops' } }) : json(200, { choices: [{ message: { content: 'ok' } }] })))
    expect((await completeChat(request, signal())).text).toBe('ok')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry a 401', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: { message: 'no' } }))
    await expect(completeChat(request, signal())).rejects.toMatchObject({ message: MSG_401 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('auto-title', () => {
  const chatWith = (text: string, titleSource: Chat['titleSource'] = 'pending'): Chat => ({
    version: 1, id: 'c1', title: 'New chat', titleSource, projectId: null, pinned: false, createdAt: '', updatedAt: '', model: 'm', thinking: 'off',
    messages: [{ role: 'user', id: 'u1', createdAt: '', runId: null, text, images: [], files: [], meta: 'normal' }],
    summaries: [], runs: [],
    usage: { promptTokens: 0, completionTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, reasoningTokens: 0, costUsd: 0, requests: 0, webSearches: 0 }
  })
  const deps = () => ({ chats: { save: vi.fn(async () => {}) } as unknown as ChatStore, settings: new SettingsStore() })

  it('cleanTitle drops quotes, a closing period and extra lines, and cuts to 60 characters', () => {
    expect(cleanTitle('  "Pasta recipes for two."  ')).toBe('Pasta recipes for two')
    expect(cleanTitle('“Cats and dogs”.\nMore text')).toBe('Cats and dogs')
    expect(cleanTitle('x'.repeat(100))).toHaveLength(60)
    expect(cleanTitle('')).toBe('')
  })

  it('names a pending chat from the reply and adds the usage of the title call', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { choices: [{ message: { content: '"Capybara facts."' } }], usage: { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24, cost: 0.0001 } }))
    const chat = chatWith('Tell me about capybaras')
    const d = deps()
    await autoTitle(d, chat)
    expect([chat.title, chat.titleSource]).toEqual(['Capybara facts', 'auto'])
    expect(chat.usage).toMatchObject({ promptTokens: 20, completionTokens: 4, costUsd: 0.0001, requests: 1 })
    expect(d.chats.save).toHaveBeenCalledTimes(1)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(sent).toMatchObject({ max_tokens: 30, temperature: 0.3, stream: false })
    expect(sent.messages[1].content).toBe('Tell me about capybaras')
  })

  it('falls back to the first 40 characters of the message when the call fails', async () => {
    fetchMock.mockResolvedValue(json(401, { error: { message: 'no' } }))
    const chat = chatWith('  This is a really long first message that will be cut after forty characters  ')
    await autoTitle(deps(), chat)
    expect(chat.title).toBe('This is a really long first message that')
    expect(chat.titleSource).toBe('auto')
  })

  it('names chats with DEFAULT_MODEL, or with the chat model when DEFAULT_MODEL has no key (OR §4.2)', async () => {
    useEnv(`OPENROUTER_API_KEY=${KEY}\nDEFAULT_MODEL=deepseek/title-model\n`)
    fetchMock.mockResolvedValueOnce(json(200, { choices: [{ message: { content: 'A title' } }] }))
    await autoTitle(deps(), chatWith('hello there'))
    expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).model).toBe('deepseek/title-model')

    useEnv(`DEEPSEEK_API_KEY=${KEY}\nDEFAULT_MODEL=deepseek/title-model\n`)          // no OpenRouter key: the chat's own model (m, DeepSeek) is used
    fetchMock.mockResolvedValueOnce(json(200, { choices: [{ message: { content: 'A title' } }] }))
    await autoTitle(deps(), chatWith('hello there'))
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.deepseek.com/chat/completions')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string).model).toBe('m')
  })

  it('leaves a chat alone when the title is not pending', async () => {
    const chat = chatWith('hello', 'user')
    const d = deps()
    await autoTitle(d, chat)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(chat.title).toBe('New chat')
    expect(d.chats.save).not.toHaveBeenCalled()
  })

  it('does not overwrite a title the user typed while the call was running', async () => {
    const chat = chatWith('hello there')
    fetchMock.mockImplementationOnce(async () => {
      chat.title = 'Mine'
      chat.titleSource = 'user'
      return json(200, { choices: [{ message: { content: 'Robot title' } }] })
    })
    await autoTitle(deps(), chat)
    expect([chat.title, chat.titleSource]).toEqual(['Mine', 'user'])
  })
})

const CATALOG = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'openrouter', 'models.json'), 'utf8'))
const ENDPOINTS = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'openrouter', 'endpoints.json'), 'utf8'))
const OR_KEY = 'sk-or-test-456'
/** OpenRouter's /models/user answers with the catalog fixture, its /endpoints with the endpoints fixture, DeepSeek's /models with `deepseek`. */
function serve(deepseek: unknown = { data: [] }): void {
  fetchMock.mockImplementation(async (url: string) => {
    if (!String(url).startsWith('https://openrouter.ai')) return json(200, deepseek)
    return json(200, String(url).endsWith('/endpoints') ? ENDPOINTS : CATALOG)
  })
}
const authFor = (host: string): string[] =>
  fetchMock.mock.calls.filter((c) => String(c[0]).startsWith(host)).map((c) => c[1].headers.Authorization)

describe('listModels (OR §9)', () => {
  afterEach(() => { vi.useRealTimers() })

  it('with only an OpenRouter key it offers DEFAULT_MODEL, with its name, abilities and price from the catalog', async () => {
    useEnv([`OPENROUTER_API_KEY=${OR_KEY}`, 'DEFAULT_MODEL=deepseek/deepseek-v4.1-flash-1017'].join('\n'))
    serve()
    const saved = vi.fn<(c: CapsMap) => void>()
    const list = await listModels({}, saved)
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['https://openrouter.ai/api/v1/models/user'])
    expect(authFor('https://openrouter.ai')).toEqual([`Bearer ${OR_KEY}`])
    expect(list).toEqual([{
      id: 'deepseek/deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash 1017', provider: 'openrouter', vision: true, tools: true,
      thinking: { supported: true, mandatory: false, efforts: ['max', 'high', 'low', 'none'] }, contextWindow: 1048576, maxOutput: null,
      fromEnv: true, favorite: false, priceIn: 0.02, priceOut: 0.2, speed: null
    }])
    expect(saved).not.toHaveBeenCalled()                       // nothing from DeepSeek to remember
    await listModels({}, saved)                                // the second call comes from the cache
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('with both keys: DEFAULT_MODEL, the two DeepSeek models, then the starred ones; each key goes only to its own server', async () => {
    useEnv([`OPENROUTER_API_KEY=${OR_KEY}`, `DEEPSEEK_API_KEY=${KEY}`, 'DEFAULT_MODEL=deepseek/deepseek-v4.1-flash-1017'].join('\n'))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T12:00:00Z'))         // off-peak for DeepSeek's own prices
    serve({
      data: [
        { id: 'deepseek-flash', input_modalities: ['text', 'image'], context_window: 1048576, max_output_tokens: 393216 },
        { id: 'deepseek-v4-pro', input_modalities: ['text'] }, { id: 'deepseek-v4-flash' }
      ]
    })
    const saved = vi.fn<(c: CapsMap) => void>()
    const favorites = ['google/gemini-3.5-flash-lite', 'deepseek-flash', 'meta-llama/llama-3.1-8b-instruct']
    const list = await listModels({ modelFavorites: favorites }, saved)
    expect(list.map((m) => m.id)).toEqual([
      'deepseek/deepseek-v4.1-flash-1017', 'deepseek-flash', 'deepseek-v4-pro', 'google/gemini-3.5-flash-lite', 'meta-llama/llama-3.1-8b-instruct'
    ])
    expect(list.map((m) => m.provider)).toEqual(['openrouter', 'deepseek', 'deepseek', 'openrouter', 'openrouter'])
    expect(list.map((m) => m.fromEnv)).toEqual([true, true, true, false, false])
    expect(list.map((m) => m.favorite)).toEqual([false, true, false, true, true])
    expect(list.map((m) => m.name)).toEqual(['DeepSeek V4.1 Flash 1017', 'deepseek-flash', 'deepseek-v4-pro', 'Gemini 3.5 Flash Lite', 'Llama 3.1 8B Instruct'])
    expect(list.map((m) => m.vision)).toEqual([true, true, false, true, false])
    expect(list.map((m) => m.thinking.supported)).toEqual([true, true, true, true, false])
    expect(list[3].thinking.mandatory).toBe(true)
    expect(list.map((m) => [m.priceIn, m.priceOut])).toEqual([[0.02, 0.2], [0.15, 0.6], [0.66, 1.98], [0.3, 2.5], [0.05, 0.08]])
    expect(Object.keys(saved.mock.calls[0][0]).sort()).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
    expect(authFor('https://openrouter.ai')).toEqual([`Bearer ${OR_KEY}`])
    expect(authFor('https://api.deepseek.com')).toEqual([`Bearer ${KEY}`])
  })

  it('with only a DeepSeek key it lists the two DeepSeek models and reads what they can do from DeepSeek\'s /models', async () => {
    serve({
      data: [
        { id: 'deepseek-v4-pro', input_modalities: ['text'], context_window: 1048576, max_output_tokens: 393216 },
        { id: 'deepseek-v4-flash' },
        { id: 'deepseek-flash', input_modalities: ['text', 'image'], context_window: 1048576, max_output_tokens: 393216 }
      ]
    })
    const list = await listModels()
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['https://api.deepseek.com/models'])
    expect(list.map((m) => m.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
    expect(list.map((m) => m.vision)).toEqual([true, false])
    expect(list.map((m) => m.fromEnv)).toEqual([true, true])
    expect(list.map((m) => m.provider)).toEqual(['deepseek', 'deepseek'])
    expect(list[0].thinking).toEqual({ supported: true, mandatory: false, efforts: ['low', 'high', 'max'] })
  })

  it('if DeepSeek\'s /models fails it still lists the two models with default abilities and does not cache', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    const saved = vi.fn<(c: CapsMap) => void>()
    const list = await listModels({}, saved)
    expect(list.map((m) => [m.id, m.vision])).toEqual([['deepseek-flash', true], ['deepseek-v4-pro', false]])
    expect(list[0].contextWindow).toBe(1048576)
    expect(list[0].maxOutput).toBe(393216)
    expect(saved).not.toHaveBeenCalled()
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await listModels()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('if the catalog cannot be loaded an OpenRouter model is still listed, with the guesses made before it loads', async () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\nDEFAULT_MODEL=x/y\n`)
    fetchMock.mockRejectedValue(new Error('offline'))
    const list = await listModels()
    expect(list).toMatchObject([{
      id: 'x/y', name: 'x/y', provider: 'openrouter', vision: false, tools: true, contextWindow: 128000, maxOutput: null,
      priceIn: null, priceOut: null, speed: null
    }])
    await listModels()
    expect(fetchMock).toHaveBeenCalledTimes(2)                 // an answer that failed is not remembered
  })

  it('a starred model the catalog does not know is still listed by its id', async () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\nDEFAULT_MODEL=deepseek/deepseek-v4.1-flash-1017\n`)
    serve()
    const list = await listModels({ modelFavorites: ['no/such-model'] })
    expect(list.map((m) => [m.id, m.name, m.favorite, m.priceOut])).toEqual([
      ['deepseek/deepseek-v4.1-flash-1017', 'DeepSeek V4.1 Flash 1017', false, 0.2], ['no/such-model', 'no/such-model', true, null]
    ])
  })

  it('shows OpenRouter\'s speed for a model once its providers were loaded, also from the cached list', async () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\nDEFAULT_MODEL=deepseek/deepseek-v4.1-flash-1017\n`)
    serve()
    expect((await listModels())[0].speed).toBeNull()
    await getEndpoints('deepseek/deepseek-v4.1-flash-1017')
    expect((await listModels())[0].speed).toEqual({ tokPerSec: 92.5, ttftMs: 810, source: 'openrouter' })
  })

  it('a model that refused a picture is listed as unable to read them', async () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\nDEFAULT_MODEL=deepseek/deepseek-v4.1-flash-1017\n`)
    serve()
    expect((await listModels())[0].vision).toBe(true)
    setModelVision('deepseek/deepseek-v4.1-flash-1017', false)
    expect((await listModels())[0].vision).toBe(false)
    setModelVision('deepseek/deepseek-v4.1-flash-1017', true)
    expect((await listModels())[0].vision).toBe(true)
  })
})
