import { describe, expect, it } from 'vitest'
import { addUsage, costUsd, isPeak, usageFromApi } from '@shared/pricing'

const MILLION = { hit: 1e6, miss: 1e6, out: 1e6 }
const OFF_PEAK = new Date('2026-12-06T02:30:00Z') // Sunday
const PEAK = new Date('2026-12-07T02:30:00Z') // Monday

describe('isPeak', () => {
  it('Monday 02:30 UTC is peak', () => {
    expect(isPeak(new Date('2026-12-07T02:30:00Z'))).toBe(true)
  })
  it('Monday 05:00 UTC is off-peak', () => {
    expect(isPeak(new Date('2026-12-07T05:00:00Z'))).toBe(false)
  })
  it('Sunday 02:30 UTC is off-peak', () => {
    expect(isPeak(new Date('2026-12-06T02:30:00Z'))).toBe(false)
  })
  it('the second window is 06:00 to 10:00 UTC', () => {
    expect(isPeak(new Date('2026-12-08T06:00:00Z'))).toBe(true)
    expect(isPeak(new Date('2026-12-08T09:59:00Z'))).toBe(true)
    expect(isPeak(new Date('2026-12-08T10:00:00Z'))).toBe(false)
  })
})

describe('usageFromApi and addUsage', () => {
  const api = { prompt_tokens: 1000, completion_tokens: 500, prompt_cache_hit_tokens: 400, prompt_cache_miss_tokens: 600, completion_tokens_details: { reasoning_tokens: 100 } }

  it('maps the tokens and estimates the cost when the API sends none', () => {
    const u = usageFromApi(api, 'deepseek-flash', OFF_PEAK)
    expect(u).toMatchObject({ promptTokens: 1000, completionTokens: 500, cacheHitTokens: 400, cacheMissTokens: 600, reasoningTokens: 100, requests: 1, webSearches: 0 })
    expect(u.costUsd).toBeCloseTo((400 * 0.003 + 600 * 0.15 + 500 * 0.6) / 1e6, 12)
  })
  it('uses the dollar cost from the API when there is one', () => {
    expect(usageFromApi({ ...api, cost: 0.00042 }, 'deepseek-flash', OFF_PEAK).costUsd).toBe(0.00042)
  })
  it('counts every prompt token as a cache miss when the API reports no cache fields', () => {
    const u = usageFromApi({ prompt_tokens: 100, completion_tokens: 10 }, 'deepseek-flash', OFF_PEAK)
    expect([u.cacheHitTokens, u.cacheMissTokens]).toEqual([0, 100])
  })
  it('says when a cost is an estimate: from the price table, and from the catalog price of an OpenRouter model (OR §7.4)', () => {
    expect(usageFromApi(api, 'deepseek-flash', OFF_PEAK).estimated).toBe(true)
    expect(usageFromApi({ ...api, cost: 0.00042 }, 'deepseek-flash', OFF_PEAK).estimated).toBeUndefined()
    // 400 tokens read from the cache at 0.004, 600 not cached at 0.02, 500 written at 0.2 (USD per 1M)
    const price = { in: 0.02, out: 0.2, cacheRead: 0.004 }
    const est = usageFromApi(api, 'deepseek/some-model', OFF_PEAK, undefined, price)
    expect(est.estimated).toBe(true)
    expect(est.costUsd).toBeCloseTo((400 * 0.004 + 600 * 0.02 + 500 * 0.2) / 1e6, 12)
    expect(usageFromApi(api, 'deepseek/some-model', OFF_PEAK, undefined, { ...price, cacheRead: null }).costUsd).toBeCloseTo((400 * 0.02 + 600 * 0.02 + 500 * 0.2) / 1e6, 12)
    expect(usageFromApi({ ...api, cost: 0.5 }, 'deepseek/some-model', OFF_PEAK, undefined, price)).toMatchObject({ costUsd: 0.5 })   // a reported cost wins
    expect(usageFromApi({ ...api, cost: 0.5 }, 'deepseek/some-model', OFF_PEAK, undefined, price).estimated).toBeUndefined()
    expect(usageFromApi(api, 'deepseek-flash', OFF_PEAK, undefined, price).costUsd).toBeCloseTo((400 * 0.003 + 600 * 0.15 + 500 * 0.6) / 1e6, 12)   // a DeepSeek id never uses it
  })
  it('gives one empty request when the API sent no usage', () => {
    expect(usageFromApi(null, 'deepseek-flash', OFF_PEAK)).toMatchObject({ promptTokens: 0, costUsd: 0, requests: 1 })
  })
  it('addUsage adds every field', () => {
    const total = usageFromApi(api, 'deepseek-flash', OFF_PEAK)
    addUsage(total, usageFromApi({ ...api, cost: 1 }, 'deepseek-flash', OFF_PEAK))
    expect(total).toMatchObject({ promptTokens: 2000, completionTokens: 1000, cacheHitTokens: 800, cacheMissTokens: 1200, reasoningTokens: 200, requests: 2 })
    expect(total.costUsd).toBeGreaterThan(1)
  })
})

describe('costUsd', () => {
  it('deepseek-flash off-peak for 1M of each kind is 0.753', () => {
    expect(costUsd(MILLION, 'deepseek-flash', OFF_PEAK)).toBeCloseTo(0.753, 9)
  })
  it('deepseek-v4-pro at a peak time is 5.324', () => {
    expect(costUsd(MILLION, 'deepseek-v4-pro', PEAK)).toBeCloseTo(5.324, 9)
  })
  it('an unknown model uses the flash prices', () => {
    expect(costUsd(MILLION, 'some-other-model', OFF_PEAK)).toBeCloseTo(0.753, 9)
    expect(costUsd(MILLION, 'some-other-model', PEAK)).toBeCloseTo(1.506, 9)
  })
})
