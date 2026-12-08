import { describe, expect, it } from 'vitest'
import type { CatalogModel, CreditsInfo, EndpointInfo, ModelStatsSummary, StatsResult } from '@shared/types'
import {
  bestCells, fastestEndpoint, filterModels, formatContext, formatCreditsLine, formatDelay, formatPrice, formatSpeed, modelLabel, NO_FILTERS,
  numbersFor, sortModels, typicalLabel, typicalReplyCost, type SortKey
} from '../../src/renderer/src/lib/modelFormat'

const price = (over: Partial<CatalogModel['price']> = {}): CatalogModel['price'] =>
  ({ in: 1, out: 2, cacheRead: null, cacheWrite: null, reasoning: null, request: 0, image: 0, webSearch: 0, varies: false, ...over })
const model = (id: string, over: Partial<CatalogModel> = {}): CatalogModel => ({
  id, name: id, provider: 'openrouter', author: id.split('/')[0], description: '', created: null, contextWindow: 100_000, maxOutput: null,
  inputs: ['text'], outputs: ['text'], vision: false, tools: true, toolChoice: true, temperature: true,
  thinking: { supported: false, mandatory: false, efforts: [] }, price: price(), priceAbove: null, priceNote: null,
  openWeights: null, knowledgeCutoff: null, expires: null, moderated: false, ...over
})
const endpoint = (over: Partial<EndpointInfo> = {}): EndpointInfo => ({
  provider: 'P', tag: 'p', quantization: null, status: 0, up: true, uptime30m: 99, uptime1d: 98, ttftMs: { p50: 800, p90: 1200 }, tokPerSec: { p50: 90, p90: 120 },
  price: { in: 0.02, out: 0.2, cacheRead: null, discount: 0 }, contextWindow: 100_000, maxOutput: null, tools: true, caching: false, ...over
})
const summary = (id: string, over: Partial<ModelStatsSummary> = {}): ModelStatsSummary => ({
  modelId: id, replies: 5, runs: 2, costUsd: 0.05, medianTtftMs: 700, medianTokPerSec: 60, avgCostPerReply: 0.01, avgCostPerRun: 0.025, lastUsed: '2026-12-07T10:00:00Z', providers: {}, ...over
})

describe('formatPrice', () => {
  it('shows the examples of the plan', () => {
    expect(formatPrice(0.02)).toBe('$0.02')
    expect(formatPrice(0.0035)).toBe('$0.0035')
    expect(formatPrice(12.5)).toBe('$12.50')
    expect(formatPrice(0)).toBe('Free')
    expect(formatPrice(null)).toBe('—')
  })
  it('keeps the digits that matter and at least two decimals', () => {
    expect(formatPrice(0.075)).toBe('$0.075')
    expect(formatPrice(0.3)).toBe('$0.30')
    expect(formatPrice(0.004)).toBe('$0.004')
    expect(formatPrice(1)).toBe('$1.00')
    expect(formatPrice(180)).toBe('$180.00')
    expect(formatPrice(0.00004)).toBe('<$0.0001')
    expect(formatPrice(undefined)).toBe('—')
    expect(formatPrice(Number.NaN)).toBe('—')
  })
})

describe('the small formats', () => {
  it('context windows', () => {
    expect([128_000, 131_072, 1_048_576, 2_000_000, 1_500_000, 8_192, 0].map(formatContext)).toEqual(['128K', '131K', '1M', '2M', '1.5M', '8K', '—'])
  })
  it('speed and delay', () => {
    expect([formatSpeed(92.4), formatSpeed(null), formatSpeed(undefined)]).toEqual(['92', '—', '—'])
    expect([formatDelay(812), formatDelay(1500), formatDelay(null)]).toEqual(['0.8', '1.5', '—'])
  })
})

describe('modelLabel (OR §10.1)', () => {
  const base = { name: 'DeepSeek V4.1 Flash 1017', vision: true, priceIn: 0.02, priceOut: 0.2, speed: { tokPerSec: 92.4, ttftMs: 800, source: 'openrouter' as const } }
  it('gives the example text', () => {
    expect(modelLabel(base)).toBe('DeepSeek V4.1 Flash 1017 · $0.02/$0.20 · 92 tok/s · images')
  })
  it('leaves out what is unknown', () => {
    expect(modelLabel({ ...base, speed: null })).toBe('DeepSeek V4.1 Flash 1017 · $0.02/$0.20 · images')
    expect(modelLabel({ ...base, vision: false })).toBe('DeepSeek V4.1 Flash 1017 · $0.02/$0.20 · 92 tok/s')
    expect(modelLabel({ ...base, priceIn: null, priceOut: null, speed: null, vision: false })).toBe('DeepSeek V4.1 Flash 1017')
    expect(modelLabel({ ...base, priceOut: null })).toBe('DeepSeek V4.1 Flash 1017 · 92 tok/s · images')
  })
  it('says Free when both prices are 0 and price varies for a router', () => {
    expect(modelLabel({ ...base, priceIn: 0, priceOut: 0 })).toBe('DeepSeek V4.1 Flash 1017 · Free · 92 tok/s · images')
    expect(modelLabel({ ...base, priceIn: 0, priceOut: 0.5 })).toBe('DeepSeek V4.1 Flash 1017 · $0/$0.50 · 92 tok/s · images')
    expect(modelLabel({ ...base, priceIn: null, priceOut: null, priceVaries: true })).toBe('DeepSeek V4.1 Flash 1017 · price varies · 92 tok/s · images')
  })
})

describe('typicalReplyCost (OR §7.3)', () => {
  it('without stats it is a 10K-in / 500-out reply with no cache', () => {
    expect(typicalReplyCost(price({ in: 1, out: 2 }), null)).toBeCloseTo((10_000 * 1 + 500 * 2) / 1e6, 12)
    expect(typicalLabel(null)).toBe('A 10K-in / 500-out reply')
  })
  it('with stats it uses your average reply and the cache price for the share that came from the cache', () => {
    const o = { avgPromptTokens: 14_200, avgCompletionTokens: 610, cacheHitShare: 0.5 }
    expect(typicalReplyCost(price({ in: 1, out: 2, cacheRead: 0.1 }), o)).toBeCloseTo((7_100 * 1 + 7_100 * 0.1 + 610 * 2) / 1e6, 12)
    expect(typicalReplyCost(price({ in: 1, out: 2, cacheRead: null }), o)).toBeCloseTo((7_100 * 1 + 7_100 * 1 + 610 * 2) / 1e6, 12)
    expect(typicalLabel(o)).toBe('Your typical reply (14.2K in / 610 out)')
  })
  it('is unknown when the price varies or is unknown', () => {
    expect(typicalReplyCost(price({ in: null, out: null, varies: true }), null)).toBeNull()
    expect(typicalReplyCost(price({ out: null }), null)).toBeNull()
  })
})

describe('sortModels keeps unknown values last (OR §10.3)', () => {
  const a = model('a/cheap', { name: 'Alpha', price: price({ in: 0.1, out: 0.5 }), contextWindow: 8_000, created: 100 })
  const b = model('b/mid', { name: 'bravo', price: price({ in: 1, out: 2 }), contextWindow: 1_000_000, created: 300 })
  const c = model('c/varies', { name: 'Charlie', price: price({ in: null, out: null, varies: true }), contextWindow: 0, created: null })
  const d = model('d/free', { name: 'Delta', price: price({ in: 0, out: 0 }), contextWindow: 128_000, created: 200 })
  const all = [a, b, c, d]
  const stats: StatsResult = { perModel: { 'a/cheap': summary('a/cheap', { medianTokPerSec: 40 }), 'b/mid': summary('b/mid', { medianTokPerSec: 90 }) }, overall: null }
  const info = { ranking: { speed: ['b/mid', 'd/free', 'a/cheap'] as string[] | null, delay: ['a/cheap', 'b/mid'] as string[] | null }, stats }
  const order = (key: SortKey) => sortModels(all, key, info).map((m) => m.id)

  it('price, lowest first', () => {
    expect(order('price-in')).toEqual(['d/free', 'a/cheap', 'b/mid', 'c/varies'])
    expect(order('price-out')).toEqual(['d/free', 'a/cheap', 'b/mid', 'c/varies'])
  })
  it('typical reply cost, lowest first', () => {
    expect(order('typical')).toEqual(['d/free', 'a/cheap', 'b/mid', 'c/varies'])
  })
  it("OpenRouter's speed and delay rankings: the models that are not in them come last", () => {
    expect(order('speed')).toEqual(['b/mid', 'd/free', 'a/cheap', 'c/varies'])
    expect(order('delay')).toEqual(['a/cheap', 'b/mid', 'c/varies', 'd/free'])
  })
  it('your speed, fastest first, and models you never used last', () => {
    expect(order('yours-speed')).toEqual(['b/mid', 'a/cheap', 'c/varies', 'd/free'])
  })
  it('context and newest, highest first', () => {
    expect(order('context')).toEqual(['b/mid', 'd/free', 'a/cheap', 'c/varies'])
    expect(order('newest')).toEqual(['b/mid', 'd/free', 'a/cheap', 'c/varies'])
  })
  it('name, without regard to the case', () => {
    expect(order('name')).toEqual(['a/cheap', 'b/mid', 'c/varies', 'd/free'])
  })
  it('a ranking that is not loaded leaves the order as it is, and the list given is not changed', () => {
    expect(sortModels(all, 'speed', { ranking: { speed: null, delay: null }, stats: null }).map((m) => m.id)).toEqual(['a/cheap', 'b/mid', 'c/varies', 'd/free'])
    expect(all.map((m) => m.id)).toEqual(['a/cheap', 'b/mid', 'c/varies', 'd/free'])
  })
  it('equal values keep the order they came in', () => {
    const x = model('x/one'), y = model('y/two'), z = model('z/three')
    expect(sortModels([x, y, z], 'price-out', info).map((m) => m.id)).toEqual(['x/one', 'y/two', 'z/three'])
  })
})

describe('filterModels', () => {
  const flash = model('deepseek/deepseek-v4.1-flash', { name: 'DeepSeek V4.1 Flash', vision: true, thinking: { supported: true, mandatory: false, efforts: [] } })
  const llama = model('meta-llama/llama-3.1-8b', { name: 'Llama 3.1 8B', price: price({ in: 0, out: 0 }) })
  const direct = model('deepseek-flash', { name: 'deepseek-flash (DeepSeek direct)', provider: 'deepseek', author: 'deepseek', tools: false })
  const all = [flash, llama, direct]
  const ids = (f: Partial<typeof NO_FILTERS>, favorites: string[] = []) => filterModels(all, { ...NO_FILTERS, ...f }, favorites).map((m) => m.id)

  it('searches name, id and maker, in any case', () => {
    expect(ids({ search: 'FLASH' })).toEqual(['deepseek/deepseek-v4.1-flash', 'deepseek-flash'])
    expect(ids({ search: 'llama' })).toEqual(['meta-llama/llama-3.1-8b'])
    expect(ids({ search: 'meta' })).toEqual(['meta-llama/llama-3.1-8b'])
    expect(ids({ search: '  ' })).toHaveLength(3)
    expect(ids({ search: 'no such model' })).toEqual([])
  })
  it('each filter that is on has to hold', () => {
    expect(ids({ tools: true })).toEqual(['deepseek/deepseek-v4.1-flash', 'meta-llama/llama-3.1-8b'])
    expect(ids({ images: true })).toEqual(['deepseek/deepseek-v4.1-flash'])
    expect(ids({ thinking: true })).toEqual(['deepseek/deepseek-v4.1-flash'])
    expect(ids({ free: true })).toEqual(['meta-llama/llama-3.1-8b'])
    expect(ids({ favorites: true }, ['deepseek-flash'])).toEqual(['deepseek-flash'])
    expect(ids({ provider: 'deepseek' })).toEqual(['deepseek-flash'])
    expect(ids({ provider: 'openrouter' })).toEqual(['deepseek/deepseek-v4.1-flash', 'meta-llama/llama-3.1-8b'])
    expect(ids({ tools: true, images: true, search: 'flash' })).toEqual(['deepseek/deepseek-v4.1-flash'])
  })
})

describe('bestCells', () => {
  it('marks the lowest price and the highest speed, and ties', () => {
    expect(bestCells([0.5, 0.1, 2], 'low')).toEqual([false, true, false])
    expect(bestCells([92, 140, 60], 'high')).toEqual([false, true, false])
    expect(bestCells([1, 1, 3], 'low')).toEqual([true, true, false])
  })
  it('never marks an unknown cell, and marks nothing when nothing is known', () => {
    expect(bestCells([null, 5, 9], 'low')).toEqual([false, true, false])
    expect(bestCells([null, null], 'high')).toEqual([false, false])
    expect(bestCells([], 'low')).toEqual([])
  })
})

describe('numbersFor', () => {
  const m = model('x/y', { price: price({ in: 1, out: 2, cacheRead: 0.5 }) })
  const slow = endpoint({ provider: 'Slow', tokPerSec: { p50: 40, p90: 50 }, ttftMs: { p50: 2000, p90: 3000 }, uptime1d: 90 })
  const fast = endpoint({ provider: 'Fast', tokPerSec: { p50: 120, p90: 150 }, ttftMs: { p50: 500, p90: 700 }, uptime1d: 99.5 })
  const down = endpoint({ provider: 'Down', up: false, status: -5, tokPerSec: { p50: 900, p90: 900 }, uptime1d: 100 })

  it('takes OpenRouter\'s speed from the fastest working provider, and the uptime from the working ones', () => {
    expect(fastestEndpoint([slow, down, fast])?.provider).toBe('Fast')
    expect(fastestEndpoint(undefined)).toBeNull()
    const n = numbersFor(m, [slow, down, fast], null)
    expect(n).toMatchObject({ openrouterSpeed: 120, firstWordMs: 500, uptimeToday: 99.5, yoursSpeed: null })
    expect(n.speed).toEqual({ tokPerSec: 120, ttftMs: 500, source: 'openrouter' })
  })
  it('your own median wins in the speed column, and your costs come from your use', () => {
    const stats: StatsResult = { perModel: { 'x/y': summary('x/y', { medianTokPerSec: 55, medianTtftMs: 650, avgCostPerReply: 0.004, avgCostPerRun: 0.02 }) }, overall: null }
    const n = numbersFor(m, [fast], stats)
    expect(n.speed).toEqual({ tokPerSec: 55, ttftMs: 650, source: 'yours' })
    expect(n).toMatchObject({ yoursSpeed: 55, yoursFirstWordMs: 650, yourCostPerReply: 0.004, yourCostPerRun: 0.02, openrouterSpeed: 120 })
    expect(n.typical).toBeCloseTo((10_000 * 1 + 500 * 2) / 1e6, 12)
  })
  it('knows nothing it was not told', () => {
    expect(numbersFor(m, undefined, null)).toEqual({
      openrouterSpeed: null, firstWordMs: null, uptimeToday: null, yoursSpeed: null, yoursFirstWordMs: null, yourCostPerReply: null, yourCostPerRun: null,
      typical: expect.any(Number), speed: null
    })
  })
})

describe('formatCreditsLine', () => {
  const both: CreditsInfo = {
    openrouter: { usedToday: 0.01, usedMonth: 0.0956, usedTotal: 0.1, limit: 3, remaining: 2.9044 }, deepseek: { amount: 1.99, currency: 'USD' }
  }
  it('says what is used and what is left on both accounts', () => {
    expect(formatCreditsLine(both)).toBe('OpenRouter: $0.10 this month · $2.90 left of $3.00 · DeepSeek balance: $1.99')
  })
  it('says "no limit set", a missing key and an unavailable side', () => {
    expect(formatCreditsLine({ ...both, openrouter: { usedToday: 0, usedMonth: 0.004, usedTotal: 0.004, limit: null, remaining: null } }))
      .toBe('OpenRouter: $0.0040 this month · no limit set · DeepSeek balance: $1.99')
    expect(formatCreditsLine({ openrouter: null, deepseek: null })).toBe('OpenRouter: no key · DeepSeek balance: no key')
    expect(formatCreditsLine({ openrouter: { error: 'x' }, deepseek: { error: 'unavailable' } })).toBe('OpenRouter: unavailable · DeepSeek balance: unavailable')
    expect(formatCreditsLine({ ...both, deepseek: { amount: 5.5, currency: 'CNY' } })).toContain('DeepSeek balance: 5.50 CNY')
  })
})
