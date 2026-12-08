import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogModel, EndpointInfo, ModelCaps } from '@shared/types'
import { loadEnv } from '../../src/main/env'
import {
  bestSpeed, cachedEndpoints, ensureCatalog, getCatalog, getCatalogModel, getCredits, getEndpoints, getRanking, initCatalog,
  parseEndpoint, parseModel, sortEndpoints
} from '../../src/main/openrouter/catalog'

const OR_KEY = 'sk-or-test-111'
const DS_KEY = 'sk-ds-test-222'
const fixture = (name: string) => JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'openrouter', name), 'utf8'))
const MODELS = fixture('models.json') as { data: { id: string }[] }
const ENDPOINTS = fixture('endpoints.json') as { data: { endpoints: Parameters<typeof parseEndpoint>[0][] } }
const raw = (id: string) => MODELS.data.find((m) => m.id === id) as Parameters<typeof parseModel>[0]
const parsed = (id: string): CatalogModel => parseModel(raw(id)) as CatalogModel
const USABLE = ['deepseek/deepseek-v4.1-flash-1017', 'google/gemini-3.5-flash-lite', 'meta-llama/llama-3.1-8b-instruct', 'google/gemma-3-4b-it', 'openrouter/auto', 'anthropic/claude-sonnet-5.5']

const fetchMock = vi.fn()
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status })
const urls = (): string[] => fetchMock.mock.calls.map((c) => String(c[0]))
function useEnv(text: string): void {
  const d = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  writeFileSync(join(d, '.env'), text)
  loadEnv(d)
}

let dir: string
beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => json(200, MODELS))
  vi.stubGlobal('fetch', fetchMock)
  dir = mkdtempSync(join(tmpdir(), 'dsd-catalog-'))
  initCatalog(dir)
  useEnv(`OPENROUTER_API_KEY=${OR_KEY}\n`)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('parseModel', () => {
  it('drops the batch model and keeps the six others', () => {
    expect(parseModel(raw('google/gemini-3.5-flash-lite:batch'))).toBeNull()
    expect(MODELS.data.map((m) => parseModel(m as Parameters<typeof parseModel>[0])?.id).filter(Boolean)).toEqual(USABLE)
  })

  it('a router has varies: true and no prices', () => {
    const auto = parsed('openrouter/auto')
    expect(auto.price).toMatchObject({ varies: true, in: null, out: null })
    expect(auto.author).toBe('openrouter')
    expect(auto.contextWindow).toBe(2_000_000)                 // top_provider has none, so context_length counts
  })

  it('turns USD per token into USD per 1M tokens', () => {
    const m = parsed('deepseek/deepseek-v4.1-flash-1017')
    expect(m.price).toMatchObject({ in: 0.02, out: 0.2, cacheRead: 0.004, cacheWrite: null, reasoning: null, varies: false })
    const g = parsed('google/gemini-3.5-flash-lite').price
    expect(g).toMatchObject({ in: 0.3, out: 2.5, cacheRead: 0.03, cacheWrite: 0.083, reasoning: 2.5, image: 0.0003, webSearch: 0.014, request: 0 })
  })

  it('reads pictures, tools and thinking right for each model', () => {
    const flash = parsed('deepseek/deepseek-v4.1-flash-1017')
    expect([flash.vision, flash.tools, flash.toolChoice, flash.temperature]).toEqual([true, true, true, true])
    expect(flash.thinking).toEqual({ supported: true, mandatory: false, efforts: ['max', 'high', 'low', 'none'] })
    expect(flash.maxOutput).toBeNull()

    const lite = parsed('google/gemini-3.5-flash-lite')
    expect(lite.thinking).toEqual({ supported: true, mandatory: true, efforts: ['high', 'medium', 'low', 'minimal'] })
    expect(lite.inputs).toEqual(['text', 'image', 'audio'])
    expect(lite.maxOutput).toBe(65536)

    const llama = parsed('meta-llama/llama-3.1-8b-instruct')
    expect([llama.vision, llama.tools]).toEqual([false, true])
    expect(llama.thinking).toEqual({ supported: false, mandatory: false, efforts: [] })
    expect([llama.contextWindow, llama.maxOutput]).toEqual([131072, 16384])

    const gemma = parsed('google/gemma-3-4b-it')
    expect([gemma.vision, gemma.tools, gemma.toolChoice]).toEqual([true, false, false])
    expect(gemma.thinking.supported).toBe(false)
    expect(gemma.expires).toBe('2027-03-01')

    const sonnet = parsed('anthropic/claude-sonnet-5.5')
    expect(sonnet.thinking.efforts).toContain('xhigh')
    expect([sonnet.moderated, sonnet.openWeights, sonnet.knowledgeCutoff]).toEqual([true, false, '2026-03'])
  })

  it('strips "DeepSeek: " from the name and takes the author from the id', () => {
    const flash = parsed('deepseek/deepseek-v4.1-flash-1017')
    expect([flash.name, flash.author, flash.provider]).toEqual(['DeepSeek V4.1 Flash 1017', 'deepseek', 'openrouter'])
    expect(parsed('openrouter/auto').name).toBe('Auto Router')
    expect(parseModel({ id: '~anthropic/claude-latest' })?.author).toBe('anthropic')
  })

  it('fills priceAbove from pricing.overrides', () => {
    expect(parsed('anthropic/claude-sonnet-5.5').priceAbove).toEqual({ minPromptTokens: 200_000, in: 6, out: 22.5 })
    expect(parsed('deepseek/deepseek-v4.1-flash-1017').priceAbove).toBeNull()
  })
})

describe('parseEndpoint', () => {
  const [novita, deepinfra, fasthost] = ENDPOINTS.data.endpoints.map(parseEndpoint)

  it('a working provider has its speed and delay', () => {
    expect(deepinfra).toMatchObject({ provider: 'DeepInfra', quantization: 'fp8', up: true, status: 0, caching: true, tools: true, uptime30m: 99.8, uptime1d: 99.5 })
    expect(deepinfra.tokPerSec).toEqual({ p50: 92.5, p90: 130 })
    expect(deepinfra.ttftMs).toEqual({ p50: 810, p90: 1500 })
    expect(deepinfra.price).toEqual({ in: 0.02, out: 0.2, cacheRead: 0.004, discount: 0 })
  })

  it('a provider with status -5 is down and has no numbers', () => {
    expect(fasthost).toMatchObject({ up: false, status: -5, tokPerSec: null, ttftMs: null, uptime30m: null, maxOutput: null, tools: false })
  })

  it('takes the discount off the price and drops an "unknown" version', () => {
    expect(novita.price.discount).toBe(0.51)
    expect(novita.price.in).toBeCloseTo(0.078 * 0.49, 8)
    expect(novita.price.out).toBeCloseTo(0.31 * 0.49, 8)
    expect(novita.quantization).toBeNull()
    expect(novita.caching).toBe(false)
  })

  it('sorts working providers first, fastest first', () => {
    expect(sortEndpoints([fasthost, novita, deepinfra]).map((e) => e.provider)).toEqual(['DeepInfra', 'Novita', 'FastHost'])
  })

  it('bestSpeed is the fastest working provider with its delay', () => {
    expect(bestSpeed([novita, deepinfra, fasthost])).toEqual({ tokPerSec: 92.5, ttftMs: 810 })
    expect(bestSpeed([fasthost])).toBeNull()
    expect(bestSpeed([])).toBeNull()
    const fastButDown: EndpointInfo = { ...deepinfra, up: false }
    expect(bestSpeed([fastButDown, novita])).toEqual({ tokPerSec: 71, ttftMs: 1200 })
  })
})

describe('getCatalog', () => {
  it('asks /models/user with the OpenRouter key and lists the usable models', async () => {
    const r = await getCatalog()
    expect(urls()).toEqual(['https://openrouter.ai/api/v1/models/user'])
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${OR_KEY}`)
    expect(r.models.map((m) => m.id)).toEqual(USABLE)
    expect(r).toMatchObject({ stale: false, error: null })
    expect(typeof r.fetchedAt).toBe('string')
    expect(getCatalogModel('google/gemma-3-4b-it')?.name).toBe('Gemma 3 4B')
    expect(getCatalogModel('deepseek-flash')).toBeUndefined()
  })

  it('falls back to /models when /models/user is not found', async () => {
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith('/models/user') ? json(404, { error: { message: 'no' } }) : json(200, MODELS)))
    const r = await getCatalog()
    expect(urls()).toEqual(['https://openrouter.ai/api/v1/models/user', 'https://openrouter.ai/api/v1/models'])
    expect(r.models).toHaveLength(6)
  })

  it('keeps the list for an hour, and force asks again; two callers at once share one request', async () => {
    await Promise.all([getCatalog(), getCatalog()])
    await getCatalog()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await getCatalog(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('writes data/openrouter-models.json and reads it back in a later run without asking', async () => {
    await getCatalog()
    const file = join(dir, 'openrouter-models.json')
    expect(existsSync(file)).toBe(true)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect([saved.version, saved.models.length]).toEqual([1, 6])
    fetchMock.mockClear()
    initCatalog(dir)                                           // a new run: nothing is in memory
    const again = await getCatalog()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(again).toMatchObject({ stale: false, error: null, fetchedAt: saved.fetchedAt })
    expect(again.models).toHaveLength(6)
  })

  it('an old file is replaced, and when that fails the old rows come back as stale with a one-line error', async () => {
    await getCatalog()
    const file = join(dir, 'openrouter-models.json')
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    saved.fetchedAt = new Date(Date.now() - 2 * 3_600_000).toISOString()
    writeFileSync(file, JSON.stringify(saved))
    initCatalog(dir)
    fetchMock.mockReset()
    fetchMock.mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))
    const r = await getCatalog()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(r.stale).toBe(true)
    expect(r.error).toBe("Can't reach the OpenRouter API (ENOTFOUND). Check your internet connection.")
    expect(r.fetchedAt).toBe(saved.fetchedAt)
    expect(r.models).toHaveLength(6)
  })

  it('a rejected key gives the 401 line and no OpenRouter rows', async () => {
    fetchMock.mockImplementation(async () => json(401, { error: { message: 'No auth' } }))
    const r = await getCatalog()
    expect(r.error).toBe('OpenRouter rejected the API key (401). Change it in Settings > Keys.')
    expect(r).toMatchObject({ models: [], fetchedAt: null, stale: false })
  })

  it('ensureCatalog never throws', async () => {
    fetchMock.mockImplementation(() => { throw new Error('boom') })
    const r = await ensureCatalog()
    expect(r.error).toMatch(/^Can't reach the OpenRouter API/)
    expect(r.models).toEqual([])
  })

  it('without an OpenRouter key it has only the DeepSeek rows and says how to get the others', async () => {
    useEnv(`DEEPSEEK_API_KEY=${DS_KEY}\n`)
    const r = await getCatalog()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(r.error).toBe('Add your OpenRouter key in Settings > Keys to see OpenRouter models.')
    expect(r).toMatchObject({ fetchedAt: null, stale: false })
    expect(r.models.map((m) => m.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
  })

  it('with neither key the list is empty', async () => {
    useEnv('')
    expect(await getCatalog()).toMatchObject({ models: [], error: 'Add your OpenRouter key in Settings > Keys to see OpenRouter models.' })
  })

  it('with both keys the DeepSeek rows come first, then the OpenRouter ones', async () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\nDEEPSEEK_API_KEY=${DS_KEY}\n`)
    const r = await getCatalog()
    expect(r.models.map((m) => m.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro', ...USABLE])
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(DS_KEY)      // the DeepSeek key is not sent to OpenRouter
  })
})

describe('the DeepSeek rows', () => {
  beforeEach(() => { useEnv(`DEEPSEEK_API_KEY=${DS_KEY}\n`); vi.useFakeTimers({ toFake: ['Date'] }) })

  it('are priced for the period it is now: peak', async () => {
    vi.setSystemTime(new Date('2026-12-07T07:00:00Z'))                      // a Monday, 07:00 UTC
    const [flash] = (await getCatalog()).models
    expect(flash).toMatchObject({ id: 'deepseek-flash', name: 'deepseek-flash (DeepSeek direct)', provider: 'deepseek', author: 'deepseek' })
    expect(flash.price).toMatchObject({ in: 0.3, out: 1.2, cacheRead: 0.006, varies: false })
    expect(flash.priceNote).toBe('Peak price now; half price off-peak')
  })

  it('are priced for the period it is now: off-peak', async () => {
    vi.setSystemTime(new Date('2026-12-07T12:00:00Z'))
    const [flash] = (await getCatalog()).models
    expect(flash.price).toMatchObject({ in: 0.15, out: 0.6, cacheRead: 0.003 })
    expect(flash.priceNote).toBe('Off-peak price now; double at peak')
  })

  it('take their price and abilities from what initCatalog was given', async () => {
    const caps: ModelCaps = {
      provider: 'deepseek', vision: true, tools: true, toolChoice: true, temperature: true,
      thinking: { supported: true, mandatory: false, efforts: ['low', 'high', 'max'] }, contextWindow: 1000, maxOutput: 50
    }
    vi.setSystemTime(new Date('2026-12-07T12:00:00Z'))
    initCatalog(dir, { pricing: () => ({ 'deepseek-flash': { peak: { hit: 1, miss: 2, out: 3 }, offPeak: { hit: 4, miss: 5, out: 6 } } }), deepseekCaps: () => caps })
    const [flash, pro] = (await getCatalog()).models
    expect(flash.price).toMatchObject({ in: 5, out: 6, cacheRead: 4 })
    expect([flash.vision, flash.inputs, flash.contextWindow, flash.maxOutput]).toEqual([true, ['text', 'image'], 1000, 50])
    expect(pro.price).toMatchObject({ in: null, out: null })               // no price in the table: unknown
  })
})

describe('getEndpoints', () => {
  const ID = 'deepseek/deepseek-v4.1-flash-1017'
  beforeEach(() => { fetchMock.mockImplementation(async () => json(200, ENDPOINTS)) })

  it('asks for the providers of the model, working and fastest first, and keeps the answer for 10 minutes', async () => {
    const list = await getEndpoints(ID)
    expect(urls()).toEqual(['https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1017/endpoints'])
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${OR_KEY}`)
    expect(list.map((e) => e.provider)).toEqual(['DeepInfra', 'Novita', 'FastHost'])
    expect(cachedEndpoints(ID)).toBe(list)
    expect(await getEndpoints(ID)).toBe(list)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps a "~" in the id and encodes each part', async () => {
    await getEndpoints('~anthropic/claude latest')
    expect(urls()[0]).toBe('https://openrouter.ai/api/v1/models/~anthropic/claude%20latest/endpoints')
  })

  it('DeepSeek models and a missing key have none, without asking', async () => {
    expect(await getEndpoints('deepseek-flash')).toEqual([])
    useEnv('')
    expect(await getEndpoints('x/y')).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a failed request is a one-line error', async () => {
    fetchMock.mockImplementation(async () => json(429, {}))
    await expect(getEndpoints(ID)).rejects.toMatchObject({ message: 'OpenRouter rate limit hit (429). Try again in a moment.' })
  })
})

describe('getRanking', () => {
  it('lists the ids in the order OpenRouter sorts them, and keeps the answer', async () => {
    fetchMock.mockImplementation(async () => json(200, { data: [{ id: 'a/fast' }, { id: 'b/slower' }, { id: 'c/slowest' }] }))
    expect(await getRanking('speed')).toEqual(['a/fast', 'b/slower', 'c/slowest'])
    expect(urls()).toEqual(['https://openrouter.ai/api/v1/models?sort=throughput-high-to-low'])
    await getRanking('speed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await getRanking('delay')
    expect(urls()[1]).toBe('https://openrouter.ai/api/v1/models?sort=latency-low-to-high')
  })
})

describe('getCredits', () => {
  const orKey = { data: { label: 'k', usage: 0.07355, usage_daily: 0.04539, usage_weekly: 0.07, usage_monthly: 0.07355, limit: 3, limit_remaining: 2.92645 } }
  const balance = {
    is_available: true,
    balance_infos: [
      { currency: 'CNY', total_balance: '10.00', granted_balance: '0.00', topped_up_balance: '10.00' },
      { currency: 'USD', total_balance: '1.99', granted_balance: '0.00', topped_up_balance: '1.99' }
    ]
  }
  const route = (handlers: { key?: () => Response; balance?: () => Response }): void => {
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith('/key') ? handlers.key?.() : handlers.balance?.()) ?? json(500, {}))
  }
  beforeEach(() => useEnv(`OPENROUTER_API_KEY=${OR_KEY}\nDEEPSEEK_API_KEY=${DS_KEY}\n`))

  it('reads both accounts, each key goes only to its own server, and the USD balance is preferred', async () => {
    route({ key: () => json(200, orKey), balance: () => json(200, balance) })
    const c = await getCredits()
    expect(c.openrouter).toEqual({ usedToday: 0.04539, usedMonth: 0.07355, usedTotal: 0.07355, limit: 3, remaining: 2.92645 })
    expect(c.deepseek).toEqual({ amount: 1.99, currency: 'USD' })
    const sent = (host: string): string[] => fetchMock.mock.calls.filter((x) => String(x[0]).startsWith(host)).map((x) => x[1].headers.Authorization)
    expect(urls().sort()).toEqual(['https://api.deepseek.com/user/balance', 'https://openrouter.ai/api/v1/key'])
    expect(sent('https://openrouter.ai')).toEqual([`Bearer ${OR_KEY}`])
    expect(sent('https://api.deepseek.com')).toEqual([`Bearer ${DS_KEY}`])
    await getCredits()                                                     // cached for a minute
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a key without a limit gives null, a balance without USD takes the first entry', async () => {
    route({
      key: () => json(200, { data: { usage: 1, usage_daily: 0, usage_monthly: 1, limit: null, limit_remaining: null } }),
      balance: () => json(200, { balance_infos: [{ currency: 'CNY', total_balance: '5.5' }] })
    })
    const c = await getCredits()
    expect(c.openrouter).toEqual({ usedToday: 0, usedMonth: 1, usedTotal: 1, limit: null, remaining: null })
    expect(c.deepseek).toEqual({ amount: 5.5, currency: 'CNY' })
  })

  it('a side without a key is null, and nothing is asked for it', async () => {
    useEnv(`DEEPSEEK_API_KEY=${DS_KEY}\n`)
    route({ balance: () => json(200, balance) })
    const c = await getCredits()
    expect(c.openrouter).toBeNull()
    expect(c.deepseek).toMatchObject({ currency: 'USD' })
    expect(urls()).toEqual(['https://api.deepseek.com/user/balance'])
  })

  it('a failed side is an { error } line and the other side still answers; a strange balance is "unavailable" (OR-U6)', async () => {
    route({ key: () => json(401, {}), balance: () => json(200, { balance: 'a different shape' }) })
    const c = await getCredits()
    expect(c.openrouter).toEqual({ error: 'OpenRouter rejected the API key (401). Change it in Settings > Keys.' })
    expect(c.deepseek).toEqual({ error: 'unavailable' })
  })
})
