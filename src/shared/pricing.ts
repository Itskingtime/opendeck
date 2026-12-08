import type { Price } from './settings'
import type { Usage } from './types'

export type PriceTable = Record<string, { peak: Price; offPeak: Price }>

export const DEFAULT_PRICING = {
  'deepseek-flash':  { peak: { hit: 0.006, miss: 0.30, out: 1.20 }, offPeak: { hit: 0.003, miss: 0.15, out: 0.60 } },
  'deepseek-v4-pro': { peak: { hit: 0.044, miss: 1.32, out: 3.96 }, offPeak: { hit: 0.022, miss: 0.66, out: 1.98 } }
}
export function isPeak(at: Date): boolean {
  const day = at.getUTCDay(); const h = at.getUTCHours()
  return day >= 1 && day <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10))
}
export function costUsd(u: { hit: number; miss: number; out: number }, model: string, at: Date, table: PriceTable = DEFAULT_PRICING): number {
  const p = (table[model] ?? table['deepseek-flash'])[isPeak(at) ? 'peak' : 'offPeak']
  return (u.hit * p.hit + u.miss * p.miss + u.out * p.out) / 1_000_000
}

/** The usage block of an API reply (DeepSeek's shape; OpenRouter's cache and cost fields are mapped by the client). */
export interface ApiUsageLike {
  prompt_tokens: number; completion_tokens: number
  prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number
  completion_tokens_details?: { reasoning_tokens?: number }
  cost?: number
}

/** The price of an OpenRouter model from the catalog, USD per 1M tokens. */
export interface CatalogPrice { in: number; out: number; cacheRead: number | null }

/**
 * One request's Usage (PLAN §10.5): hit = cache-hit tokens (else 0), miss = cache-miss tokens (else all prompt tokens),
 * out = completion tokens. The cost is the API's own dollar figure when it sends one (OpenRouter); otherwise it is an
 * estimate (`estimated: true`): from the catalog price for an OpenRouter model whose price is known (OR §7.4), else from the
 * DeepSeek price table.
 */
export function usageFromApi(u: ApiUsageLike | null, model: string, at: Date, table: PriceTable = DEFAULT_PRICING, orPrice?: CatalogPrice): Usage {
  const usage: Usage = {
    promptTokens: 0, completionTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, reasoningTokens: 0, costUsd: 0, requests: 1, webSearches: 0
  }
  if (!u) return usage
  const hit = u.prompt_cache_hit_tokens ?? 0
  const miss = u.prompt_cache_miss_tokens ?? u.prompt_tokens
  usage.promptTokens = u.prompt_tokens
  usage.completionTokens = u.completion_tokens
  usage.cacheHitTokens = hit
  usage.cacheMissTokens = miss
  usage.reasoningTokens = u.completion_tokens_details?.reasoning_tokens ?? 0
  if (typeof u.cost === 'number') {
    usage.costUsd = u.cost
  } else {
    usage.estimated = true
    usage.costUsd = model.includes('/') && orPrice
      ? (miss * orPrice.in + hit * (orPrice.cacheRead ?? orPrice.in) + u.completion_tokens * orPrice.out) / 1_000_000
      : costUsd({ hit, miss, out: u.completion_tokens }, model, at, table)
  }
  return usage
}

/** Adds `delta` into `total`. */
export function addUsage(total: Usage, delta: Usage): void {
  total.promptTokens += delta.promptTokens
  total.completionTokens += delta.completionTokens
  total.cacheHitTokens += delta.cacheHitTokens
  total.cacheMissTokens += delta.cacheMissTokens
  total.reasoningTokens += delta.reasoningTokens
  total.costUsd += delta.costUsd
  total.requests += delta.requests
  total.webSearches += delta.webSearches
}
