import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { completeChat, setRetryDelaysForTests, streamChat, type StreamCallbacks } from '../../src/main/deepseek/client'
import { DeepSeekError, messageFor } from '../../src/main/deepseek/errors'
import { defaultCaps } from '../../src/main/deepseek/models'
import { buildChatRequest } from '../../src/main/deepseek/request'
import { loadEnv, redact } from '../../src/main/env'
import { connectionFor, hasKeyFor, providerOf } from '../../src/main/providers'
import { webSearch } from '../../src/main/tools/web'

const OR_KEY = 'sk-or-test-111'
const DS_KEY = 'sk-ds-test-222'
const BOTH = `OPENROUTER_API_KEY=${OR_KEY}\nDEEPSEEK_API_KEY=${DS_KEY}\n`
const signal = (): AbortSignal => new AbortController().signal
const noop: StreamCallbacks = { onReasoning() {}, onText() {}, onToolCallStart() {} }
const enc = new TextEncoder()
const fetchMock = vi.fn()

function useEnv(text: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  writeFileSync(join(dir, '.env'), text)
  loadEnv(dir)
}
const okStream = (): Response =>
  new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
      c.close()
    }
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status })
const request = (model: string) =>
  buildChatRequest({ model, thinking: 'off', temperature: 1, maxOutputTokens: 0, messages: [{ role: 'user', content: 'hi' }], tools: [], caps: defaultCaps(model) })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  setRetryDelaysForTests([1, 1, 1])
  useEnv(BOTH)
})
afterEach(() => { vi.unstubAllGlobals() })

describe('providerOf', () => {
  it('a model id with a "/" is OpenRouter, one without is DeepSeek', () => {
    expect(providerOf('deepseek-flash')).toBe('deepseek')
    expect(providerOf('deepseek-v4-pro')).toBe('deepseek')
    expect(providerOf('google/gemma-3-4b-it')).toBe('openrouter')
    expect(providerOf('~anthropic/claude-latest')).toBe('openrouter')
    expect(providerOf('deepseek/deepseek-v4.1-flash-1017')).toBe('openrouter')
  })
})

describe('connectionFor and hasKeyFor', () => {
  it('give each provider its own key, base URL and key name', () => {
    expect(connectionFor('deepseek-flash')).toEqual({
      provider: 'deepseek', label: 'DeepSeek', keyName: 'DEEPSEEK_API_KEY', baseUrl: 'https://api.deepseek.com', key: DS_KEY
    })
    expect(connectionFor('x/y')).toEqual({
      provider: 'openrouter', label: 'OpenRouter', keyName: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1', key: OR_KEY
    })
  })
  it('read the base URLs from .env', () => {
    useEnv(`${BOTH}DEEPSEEK_BASE_URL=https://ds.test/\nOPENROUTER_BASE_URL=https://or.test/v1/\n`)
    expect(connectionFor('deepseek-flash').baseUrl).toBe('https://ds.test')
    expect(connectionFor('x/y').baseUrl).toBe('https://or.test/v1')
  })
  it('hasKeyFor looks only at the key of that model\'s provider', () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\n`)
    expect([hasKeyFor('x/y'), hasKeyFor('deepseek-flash')]).toEqual([true, false])
    useEnv(`DEEPSEEK_API_KEY=${DS_KEY}\n`)
    expect([hasKeyFor('x/y'), hasKeyFor('deepseek-flash')]).toEqual([false, true])
  })
})

describe('where a request goes', () => {
  it('a "/" model goes to OpenRouter with the OpenRouter key, and the DeepSeek key stays out of it', async () => {
    fetchMock.mockResolvedValueOnce(okStream())
    await streamChat(request('google/gemma-3-4b-it'), signal(), noop)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(init.headers.Authorization).toBe(`Bearer ${OR_KEY}`)
    expect(Object.keys(init.headers).sort()).toEqual(['Accept', 'Authorization', 'Content-Type'])   // no HTTP-Referer, no X-Title
    expect(JSON.stringify(init)).not.toContain(DS_KEY)
  })

  it('a deepseek-flash request goes to DeepSeek with the DeepSeek key, and the OpenRouter key stays out of it', async () => {
    fetchMock.mockResolvedValueOnce(okStream())
    await streamChat(request('deepseek-flash'), signal(), noop)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    expect(init.headers.Authorization).toBe(`Bearer ${DS_KEY}`)
    expect(JSON.stringify(init)).not.toContain(OR_KEY)
  })

  it('the non-streaming call (titles, summaries) routes the same way', async () => {
    fetchMock.mockImplementation(async () => json(200, { choices: [{ message: { content: 'ok' } }] }))   // a fresh Response each call: a body can be read once
    await completeChat(request('x/y'), signal())
    await completeChat(request('deepseek-flash'), signal())
    expect(fetchMock.mock.calls.map((c) => [c[0], c[1].headers.Authorization])).toEqual([
      ['https://openrouter.ai/api/v1/chat/completions', `Bearer ${OR_KEY}`],
      ['https://api.deepseek.com/chat/completions', `Bearer ${DS_KEY}`]
    ])
  })

  it('web_search sends only the DeepSeek key, and only to api.deepseek.com', async () => {
    fetchMock.mockImplementation(async () => json(200, { results: [{ title: 'One', url: 'https://one.example', snippet: 'about one' }] }))
    const r = await webSearch({ query: 'electron' }, { ...DEFAULT_SETTINGS.web, searchProvider: 'deepseek' }, signal())
    expect(r.content.startsWith('Source: DeepSeek Search')).toBe(true)
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['https://api.deepseek.com/v1/tools/search'])
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${DS_KEY}`)
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(OR_KEY)
  })
})

describe('error texts', () => {
  const OPENROUTER: [number, string][] = [
    [401, 'OpenRouter rejected the API key (401). Change it in Settings > Keys.'],
    [402, 'Your OpenRouter credits or key spend limit are used up (402). Check openrouter.ai/settings/keys.'],
    [400, 'OpenRouter rejected the request (400): why'],
    [404, 'OpenRouter has no provider for this request (404): why'],
    [422, 'OpenRouter rejected a parameter (422): why'],
    [429, 'OpenRouter rate limit hit (429). Try again in a moment.'],
    [500, 'OpenRouter server error (500). Try again in a moment.'],
    [502, 'OpenRouter server error (502). Try again in a moment.'],
    [504, 'OpenRouter server error (504). Try again in a moment.'],
    [503, 'OpenRouter has no provider available right now (503). Try again in a moment.'],
    [418, 'OpenRouter error (418): why']
  ]
  it.each(OPENROUTER)('OpenRouter %i', (status, text) => {
    expect(messageFor(status, 'why', 'openrouter')).toBe(text)
  })

  it('without a provider the DeepSeek texts are used', () => {
    expect(messageFor(404, 'why')).toBe('DeepSeek error (404): why')
    expect(messageFor(402, 'why', 'deepseek')).toBe('Your DeepSeek balance is empty (402). Top up at platform.deepseek.com.')
  })

  it('an HTTP error of a "/" model reads as an OpenRouter error, one of a DeepSeek model as a DeepSeek error', async () => {
    fetchMock.mockImplementation(async () => json(401, { error: { message: 'no' } }))
    await expect(streamChat(request('x/y'), signal(), noop)).rejects.toMatchObject({ message: OPENROUTER[0][1] })
    await expect(streamChat(request('deepseek-flash'), signal(), noop)).rejects.toMatchObject({
      message: 'DeepSeek rejected the API key (401). Change it in Settings > Keys.'
    })
  })

  it('the "No API key" text names the key of that model\'s provider and nothing is sent', async () => {
    useEnv('')
    const orError = await streamChat(request('x/y'), signal(), noop).catch((e: unknown) => e)
    expect(orError).toBeInstanceOf(DeepSeekError)
    expect((orError as DeepSeekError).message).toBe('No API key. Add your OpenRouter key in Settings > Keys.')
    const dsError = await streamChat(request('deepseek-flash'), signal(), noop).catch((e: unknown) => e)
    expect((dsError as DeepSeekError).message).toBe('No API key. Add your DeepSeek key in Settings > Keys.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the key of the other provider is never used as a stand-in', async () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\n`)
    await expect(streamChat(request('deepseek-flash'), signal(), noop)).rejects.toMatchObject({ kind: 'no_key' })
    useEnv(`DEEPSEEK_API_KEY=${DS_KEY}\n`)
    await expect(streamChat(request('x/y'), signal(), noop)).rejects.toMatchObject({ kind: 'no_key' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('redact', () => {
  it('hides both keys', () => {
    expect(redact(`a ${OR_KEY} b ${DS_KEY} c`)).toBe('a [REDACTED_KEY] b [REDACTED_KEY] c')
  })
})
