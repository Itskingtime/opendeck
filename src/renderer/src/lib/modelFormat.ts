import type { CatalogModel, CreditsInfo, EndpointInfo, ModelInfo, StatsResult } from '@shared/types'
import { formatTokens } from './format'

/** Money for the credits line: two decimals, four for an amount under one cent. */
const usd = (n: number): string => `$${n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`

/**
 * A price per 1M tokens: `$0.02`, `$0.0035`, `$12.50`. Zero is `Free`, unknown is `—`. Under $1 the digits that carry
 * information are kept (`$0.075`), over it there are two decimals.
 */
export function formatPrice(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  if (n === 0) return 'Free'
  if (n >= 1) return `$${n.toFixed(2)}`
  if (n < 0.0001) return '<$0.0001'
  const digits = n.toFixed(4).replace(/0+$/, '')
  return `$${digits.padEnd(4, '0')}`                                    // "0.02", "0.075", "0.0035": at least two decimals
}

/** A context window: `128K`, `1M`. */
export function formatContext(n: number): string {
  if (!n) return '—'
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`
  return `${Math.round(n / 1000)}K`
}

/** tokens per second as a whole number, or `—`. */
export const formatSpeed = (tokPerSec: number | null | undefined): string => (tokPerSec == null ? '—' : String(Math.round(tokPerSec)))
/** A delay in seconds with one decimal, or `—`. */
export const formatDelay = (ms: number | null | undefined): string => (ms == null ? '—' : (ms / 1000).toFixed(1))

/** The option text of a model: `DeepSeek V4.1 Flash 1017 · $0.02/$0.20 · 92 tok/s · images` (OR §10.1). Unknown parts are left out. */
export function modelLabel(m: Pick<ModelInfo, 'name' | 'vision' | 'priceIn' | 'priceOut' | 'speed'> & { priceVaries?: boolean }): string {
  const parts = [m.name]
  if (m.priceVaries) parts.push('price varies')
  else if (m.priceIn === 0 && m.priceOut === 0) parts.push('Free')
  else if (m.priceIn !== null && m.priceOut !== null) parts.push(`${m.priceIn === 0 ? '$0' : formatPrice(m.priceIn)}/${m.priceOut === 0 ? '$0' : formatPrice(m.priceOut)}`)
  if (m.speed) parts.push(`${formatSpeed(m.speed.tokPerSec)} tok/s`)
  if (m.vision) parts.push('images')
  return parts.join(' · ')
}

/**
 * What a typical reply costs on a model (OR §7.3): the average reply you got so far (tokens in, tokens out and how much of
 * the input came from the cache), or a 10K-in / 500-out reply with no cache before there are 3 replies. Null when the price varies.
 */
export function typicalReplyCost(price: CatalogModel['price'], o: { avgPromptTokens: number; avgCompletionTokens: number; cacheHitShare: number } | null): number | null {
  if (price.in === null || price.out === null) return null
  const s = o ?? { avgPromptTokens: 10_000, avgCompletionTokens: 500, cacheHitShare: 0 }
  const hit = s.avgPromptTokens * s.cacheHitShare
  const miss = s.avgPromptTokens - hit
  return (miss * price.in + hit * (price.cacheRead ?? price.in) + s.avgCompletionTokens * price.out) / 1_000_000
}

/** The label under a typical-reply cost: with your numbers `Your typical reply (14.2K in / 610 out)`, else `A 10K-in / 500-out reply`. */
export function typicalLabel(o: StatsResult['overall']): string {
  return o ? `Your typical reply (${formatTokens(Math.round(o.avgPromptTokens))} in / ${formatTokens(Math.round(o.avgCompletionTokens))} out)` : 'A 10K-in / 500-out reply'
}

/** The working provider with the highest speed (OpenRouter's speed of a model), or null. */
export function fastestEndpoint(list: EndpointInfo[] | undefined): EndpointInfo | null {
  let best: EndpointInfo | null = null
  for (const e of list ?? []) if (e.up && e.tokPerSec && (!best || e.tokPerSec.p50 > (best.tokPerSec?.p50 ?? 0))) best = e
  return best
}

/** Every number the table, the detail panel and the comparison show for a model. Unknown is null. */
export interface ModelNumbers {
  openrouterSpeed: number | null; firstWordMs: number | null; uptimeToday: number | null
  yoursSpeed: number | null; yoursFirstWordMs: number | null; yourCostPerReply: number | null; yourCostPerRun: number | null
  typical: number | null
  /** What the table's speed column shows: your own median when there is one, else OpenRouter's number. */
  speed: { tokPerSec: number; ttftMs: number | null; source: 'yours' | 'openrouter' } | null
}
export function numbersFor(m: CatalogModel, endpoints: EndpointInfo[] | undefined, stats: StatsResult | null): ModelNumbers {
  const mine = stats?.perModel[m.id]
  const fast = fastestEndpoint(endpoints)
  const up = (endpoints ?? []).filter((e) => e.up && e.uptime1d !== null).map((e) => e.uptime1d as number)
  const yoursSpeed = mine?.medianTokPerSec ?? null
  return {
    openrouterSpeed: fast?.tokPerSec?.p50 ?? null, firstWordMs: fast?.ttftMs?.p50 ?? null, uptimeToday: up.length ? Math.max(...up) : null,
    yoursSpeed, yoursFirstWordMs: mine?.medianTtftMs ?? null, yourCostPerReply: mine?.avgCostPerReply ?? null, yourCostPerRun: mine?.avgCostPerRun ?? null,
    typical: typicalReplyCost(m.price, stats?.overall ?? null),
    speed: yoursSpeed
      ? { tokPerSec: yoursSpeed, ttftMs: mine?.medianTtftMs ?? null, source: 'yours' }
      : fast?.tokPerSec ? { tokPerSec: fast.tokPerSec.p50, ttftMs: fast.ttftMs?.p50 ?? null, source: 'openrouter' } : null
  }
}

// ---- search, filters, sort ----

export type SortKey = 'price-in' | 'price-out' | 'typical' | 'speed' | 'delay' | 'yours-speed' | 'context' | 'newest' | 'name'
export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'price-out', label: 'Output price, lowest first' },
  { key: 'price-in', label: 'Input price, lowest first' },
  { key: 'typical', label: 'Cost of a typical reply, lowest first' },
  { key: 'speed', label: 'Speed (OpenRouter), fastest first' },
  { key: 'delay', label: 'First word (OpenRouter), shortest first' },
  { key: 'yours-speed', label: 'Your speed, fastest first' },
  { key: 'context', label: 'Context, largest first' },
  { key: 'newest', label: 'Newest first' },
  { key: 'name', label: 'Name' }
]
export interface SortInfo { ranking: { speed: string[] | null; delay: string[] | null }; stats: StatsResult | null }

/** The models in the order of `key`. A model without that number (unknown, or not in OpenRouter's ranking) comes after all the others. */
export function sortModels(models: CatalogModel[], key: SortKey, info: SortInfo): CatalogModel[] {
  const rank = (ids: string[] | null) => { const at = new Map((ids ?? []).map((id, i) => [id, i])); return (m: CatalogModel): number | null => at.get(m.id) ?? null }
  const speedRank = rank(info.ranking.speed)
  const delayRank = rank(info.ranking.delay)
  // [value, direction]: 1 = the lower value comes first, -1 = the higher value comes first
  const value: Record<SortKey, [(m: CatalogModel) => number | string | null, 1 | -1]> = {
    'price-in': [(m) => m.price.in, 1],
    'price-out': [(m) => m.price.out, 1],
    typical: [(m) => typicalReplyCost(m.price, info.stats?.overall ?? null), 1],
    speed: [speedRank, 1],
    delay: [delayRank, 1],
    'yours-speed': [(m) => info.stats?.perModel[m.id]?.medianTokPerSec ?? null, -1],
    context: [(m) => (m.contextWindow > 0 ? m.contextWindow : null), -1],
    newest: [(m) => m.created, -1],
    name: [(m) => m.name.toLowerCase(), 1]
  }
  const [get, dir] = value[key]
  return [...models].sort((a, b) => {
    const x = get(a)
    const y = get(b)
    if (x === null && y === null) return 0
    if (x === null) return 1
    if (y === null) return -1
    if (typeof x === 'string' || typeof y === 'string') return dir * String(x).localeCompare(String(y))
    return dir * (x - y)
  })
}

export interface Filters {
  search: string; tools: boolean; images: boolean; thinking: boolean; free: boolean; favorites: boolean
  provider: 'all' | 'deepseek' | 'openrouter'
}
export const NO_FILTERS: Filters = { search: '', tools: false, images: false, thinking: false, free: false, favorites: false, provider: 'all' }

/** The models that pass the search box (name, id or author, any case) and every filter that is on. */
export function filterModels(models: CatalogModel[], f: Filters, favorites: string[]): CatalogModel[] {
  const q = f.search.trim().toLowerCase()
  return models.filter((m) =>
    (!q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.author.toLowerCase().includes(q)) &&
    (!f.tools || m.tools) && (!f.images || m.vision) && (!f.thinking || m.thinking.supported) &&
    (!f.free || (m.price.in === 0 && m.price.out === 0)) && (!f.favorites || favorites.includes(m.id)) &&
    (f.provider === 'all' || m.provider === f.provider))
}

/** Which cells of one row of the comparison are the best: the lowest (`low`) or highest (`high`) known number. Unknown cells never win. */
export function bestCells(values: (number | null)[], better: 'low' | 'high'): boolean[] {
  const known = values.filter((v): v is number => v !== null)
  if (known.length === 0) return values.map(() => false)
  const best = better === 'low' ? Math.min(...known) : Math.max(...known)
  return values.map((v) => v !== null && v === best)
}

/**
 * What is left on both accounts, in one line (OR §10.3):
 * `OpenRouter: $0.07 this month · $2.93 left of $3.00 · DeepSeek balance: $1.99`.
 * A side without a key says so; a side that failed says `unavailable`.
 */
export function formatCreditsLine(c: CreditsInfo): string {
  const parts: string[] = []
  if (c.openrouter === null) parts.push('OpenRouter: no key')
  else if ('error' in c.openrouter) parts.push('OpenRouter: unavailable')
  else {
    const o = c.openrouter
    parts.push(`OpenRouter: ${usd(o.usedMonth)} this month`)
    parts.push(o.limit !== null && o.remaining !== null ? `${usd(o.remaining)} left of ${usd(o.limit)}` : 'no limit set')
  }
  if (c.deepseek === null) parts.push('DeepSeek balance: no key')
  else if ('error' in c.deepseek) parts.push('DeepSeek balance: unavailable')
  else parts.push(`DeepSeek balance: ${c.deepseek.currency === 'USD' ? usd(c.deepseek.amount) : `${c.deepseek.amount.toFixed(2)} ${c.deepseek.currency}`}`)
  return parts.join(' · ')
}
