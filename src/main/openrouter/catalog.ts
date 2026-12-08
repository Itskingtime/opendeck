import { join } from 'node:path'
import { DEFAULT_PRICING, isPeak, type PriceTable } from '@shared/pricing'
import type { CatalogModel, CatalogResult, CreditsInfo, EndpointInfo, ModelCaps, ProviderId } from '@shared/types'
import { DeepSeekError, httpError, networkError, toOneLine } from '../deepseek/errors'
import { getDeepSeekKey, getEnvConfig, getOpenRouterKey } from '../env'
import { log } from '../log'
import { providerOf } from '../providers'
import { readJson, writeJsonAtomic } from '../storage/json'

// No electron import: the data folder comes in through initCatalog(), like the other stores (OR §6).

type PriceStr = string | number | undefined
interface RawModel {
  id: string; name?: string; description?: string; created?: number
  context_length?: number
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  pricing?: { prompt?: PriceStr; completion?: PriceStr; input_cache_read?: PriceStr; input_cache_write?: PriceStr
              internal_reasoning?: PriceStr; request?: PriceStr; image?: PriceStr; web_search?: PriceStr
              overrides?: { min_prompt_tokens?: number; prompt?: PriceStr; completion?: PriceStr }[] }
  top_provider?: { context_length?: number | null; max_completion_tokens?: number | null; is_moderated?: boolean }
  supported_parameters?: string[]
  reasoning?: { mandatory?: boolean; supported_efforts?: string[]; default_effort?: string; default_enabled?: boolean }
  knowledge_cutoff?: string | null; expiration_date?: string | null; is_open_weight?: boolean | null
  endpoints?: string[]
}
interface RawEndpoint {
  provider_name?: string; tag?: string; quantization?: string | null; status?: number
  uptime_last_30m?: number | null; uptime_last_1d?: number | null
  latency_last_30m?: unknown; throughput_last_30m?: unknown
  pricing?: { prompt?: PriceStr; completion?: PriceStr; input_cache_read?: PriceStr; discount?: number }
  context_length?: number; max_completion_tokens?: number | null
  supported_parameters?: string[]; supports_implicit_caching?: boolean
}

const perM = (s: unknown): number | null => {          // "0.00000002" (USD per token) → 0.02 (USD per 1M tokens)
  const n = typeof s === 'string' || typeof s === 'number' ? Number(s) : NaN
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1e6) / 1e6 : null
}
const each = (s: unknown): number => { const n = Number(s); return Number.isFinite(n) && n > 0 ? n : 0 }   // USD per item

/** One model of OpenRouter's list as a CatalogModel, or null for models that cannot be used for chat (batch models, no text output). */
export function parseModel(m: RawModel): CatalogModel | null {
  const chat = !Array.isArray(m.endpoints) || m.endpoints.includes('/api/v1/chat/completions')
  const outputs = m.architecture?.output_modalities ?? ['text']
  if (!chat || m.id.endsWith(':batch') || !outputs.includes('text')) return null
  const p = m.pricing ?? {}
  const varies = String(p.prompt) === '-1' || String(p.completion) === '-1'
  const params = m.supported_parameters ?? []
  const r = m.reasoning
  const over = Array.isArray(p.overrides) ? p.overrides.find((o) => typeof o.min_prompt_tokens === 'number') : undefined
  return {
    id: m.id, name: (m.name ?? m.id).replace(/^[^:]{1,40}:\s*/, ''), provider: 'openrouter',
    author: m.id.replace(/^~/, '').split('/')[0], description: m.description ?? '', created: m.created ?? null,
    contextWindow: m.top_provider?.context_length ?? m.context_length ?? 0,
    maxOutput: m.top_provider?.max_completion_tokens ?? null,
    inputs: m.architecture?.input_modalities ?? ['text'], outputs,
    vision: (m.architecture?.input_modalities ?? []).includes('image'),
    tools: params.includes('tools'), toolChoice: params.includes('tool_choice'), temperature: params.includes('temperature'),
    thinking: r ? { supported: true, mandatory: !!r.mandatory, efforts: r.supported_efforts ?? [] }
                : { supported: params.includes('reasoning'), mandatory: false, efforts: [] },
    price: {
      in: varies ? null : perM(p.prompt), out: varies ? null : perM(p.completion),
      cacheRead: perM(p.input_cache_read), cacheWrite: perM(p.input_cache_write), reasoning: perM(p.internal_reasoning),
      request: each(p.request), image: each(p.image), webSearch: each(p.web_search), varies
    },
    priceAbove: over ? { minPromptTokens: over.min_prompt_tokens as number, in: perM(over.prompt), out: perM(over.completion) } : null,
    priceNote: null,
    openWeights: m.is_open_weight ?? null, knowledgeCutoff: m.knowledge_cutoff ?? null, expires: m.expiration_date ?? null,
    moderated: !!m.top_provider?.is_moderated
  }
}

/** OR-U1: the unit of `latency_last_30m`. The docs say milliseconds; the live test prints one raw value, switch to 's' if it is below 30. */
const LATENCY_UNIT = 'ms' as 'ms' | 's'
const pct = (v: unknown): { p50: number; p90: number } | null => {
  const o = v as { p50?: unknown; p90?: unknown } | null
  return o && typeof o.p50 === 'number' && o.p50 > 0 ? { p50: o.p50, p90: typeof o.p90 === 'number' ? o.p90 : o.p50 } : null
}

/** One provider of a model (OR §6.3): the price already has the discount taken off. */
export function parseEndpoint(e: RawEndpoint): EndpointInfo {
  const disc = Number(e.pricing?.discount) || 0
  const k = 1 - Math.min(Math.max(disc, 0), 1)
  const lat = pct(e.latency_last_30m)
  const mul = LATENCY_UNIT === 's' ? 1000 : 1
  return {
    provider: e.provider_name ?? '?', tag: e.tag ?? '', quantization: e.quantization && e.quantization !== 'unknown' ? e.quantization : null,
    status: e.status ?? 0, up: (e.status ?? 0) === 0,
    uptime30m: e.uptime_last_30m ?? null, uptime1d: e.uptime_last_1d ?? null,
    ttftMs: lat ? { p50: lat.p50 * mul, p90: lat.p90 * mul } : null,
    tokPerSec: pct(e.throughput_last_30m),
    price: { in: (perM(e.pricing?.prompt) ?? 0) * k, out: (perM(e.pricing?.completion) ?? 0) * k,
             cacheRead: perM(e.pricing?.input_cache_read), discount: disc },
    contextWindow: e.context_length ?? 0, maxOutput: e.max_completion_tokens ?? null,
    tools: (e.supported_parameters ?? []).includes('tools'), caching: !!e.supports_implicit_caching
  }
}

/** Working providers first, then the fastest first (unknown speed last). */
export function sortEndpoints(list: EndpointInfo[]): EndpointInfo[] {
  return [...list].sort((a, b) => Number(b.up) - Number(a.up) || (b.tokPerSec?.p50 ?? -1) - (a.tokPerSec?.p50 ?? -1))
}

/** "OpenRouter's speed" of a model everywhere in the UI: the working provider with the highest speed, and its delay before the first word. */
export function bestSpeed(list: EndpointInfo[]): { tokPerSec: number; ttftMs: number | null } | null {
  let best: { tokPerSec: number; ttftMs: number | null } | null = null
  for (const e of list) {
    if (!e.up || !e.tokPerSec) continue
    if (!best || e.tokPerSec.p50 > best.tokPerSec) best = { tokPerSec: e.tokPerSec.p50, ttftMs: e.ttftMs?.p50 ?? null }
  }
  return best
}

// ---- state ----

const TIMEOUT_MS = 20_000
const CATALOG_FRESH_MS = 60 * 60 * 1000
const ENDPOINTS_MS = 10 * 60 * 1000
const RANKING_MS = 30 * 60 * 1000
const CREDITS_MS = 60 * 1000
const NO_KEY = 'Add your OpenRouter key in Settings > Keys to see OpenRouter models.'

interface Hooks { pricing: () => PriceTable; deepseekCaps: (id: string) => ModelCaps }
const plainDeepSeekCaps = (): ModelCaps => ({
  provider: 'deepseek', vision: false, tools: true, toolChoice: true, temperature: true,
  thinking: { supported: true, mandatory: false, efforts: ['low', 'high', 'max'] }, contextWindow: 1_048_576, maxOutput: 393_216
})

let dataDir = ''
let hooks: Hooks = { pricing: () => DEFAULT_PRICING, deepseekCaps: plainDeepSeekCaps }
interface CatalogMem { fetchedAt: string; models: CatalogModel[]; byId: Map<string, CatalogModel> }
let mem: CatalogMem | null = null
let inflight: Promise<CatalogResult> | null = null
const endpointsMem = new Map<string, { at: number; list: EndpointInfo[] }>()
const rankingMem = new Map<string, { at: number; ids: string[] }>()
let creditsMem: { at: number; value: CreditsInfo } | null = null

/** Call once at startup. `pricing` and `deepseekCaps` give the DeepSeek rows their price and abilities (settings and model list live elsewhere). */
export function initCatalog(dir: string, opts: Partial<Hooks> = {}): void {
  dataDir = dir
  hooks = { pricing: opts.pricing ?? (() => DEFAULT_PRICING), deepseekCaps: opts.deepseekCaps ?? plainDeepSeekCaps }
  resetCatalogCache()
}

/** After a key change, `Reload .env` and in tests: forget everything held in memory (the file on disk stays). */
export function resetCatalogCache(): void {
  mem = null
  inflight = null
  endpointsMem.clear()
  rankingMem.clear()
  creditsMem = null
}

const toMem = (fetchedAt: string, models: CatalogModel[]): CatalogMem => ({ fetchedAt, models, byId: new Map(models.map((m) => [m.id, m])) })
const isFresh = (m: CatalogMem): boolean => Date.now() - Date.parse(m.fetchedAt) < CATALOG_FRESH_MS
const cacheFile = (): string => join(dataDir, 'openrouter-models.json')

interface CatalogFile { version: 1; fetchedAt: string; models: CatalogModel[] }
async function readDisk(): Promise<CatalogMem | null> {
  if (!dataDir) return null
  const f = await readJson<CatalogFile | null>(cacheFile(), null)
  return f && f.version === 1 && typeof f.fetchedAt === 'string' && Array.isArray(f.models) ? toMem(f.fetchedAt, f.models) : null
}
async function writeDisk(m: CatalogMem): Promise<void> {
  if (!dataDir) return
  try {
    await writeJsonAtomic(cacheFile(), { version: 1, fetchedAt: m.fetchedAt, models: m.models } satisfies CatalogFile)
  } catch (e) {
    log.warn('Could not save the OpenRouter model list:', toOneLine(e))
  }
}

// ---- requests ----

/** GET a JSON answer from one provider (Bearer key, 20 s timeout). Failures are the one-line errors of the error table. */
async function getJson(base: string, path: string, key: string, provider: ProviderId): Promise<unknown> {
  const label = provider === 'openrouter' ? 'OpenRouter' : 'DeepSeek'
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: timeout })
  } catch (e) {
    throw networkError(e, new AbortController().signal, timeout, 'no answer within 20 seconds', label)
  }
  if (!res.ok) throw await httpError(res, provider)
  try {
    return await res.json()
  } catch {
    throw new Error(`${label} sent an answer the app could not read.`)
  }
}
const orGet = (path: string, key: string): Promise<unknown> => getJson(getEnvConfig().openrouterBaseUrl, path, key, 'openrouter')

async function fetchRows(key: string): Promise<CatalogModel[]> {
  let body: unknown
  try {
    body = await orGet('/models/user', key)                    // the models this key may use (account privacy settings and guardrails)
  } catch (e) {
    if (!(e instanceof DeepSeekError) || e.status !== 404) throw e
    body = await orGet('/models', key)
  }
  const data = (body as { data?: unknown }).data
  if (!Array.isArray(data)) throw new Error('OpenRouter sent a model list the app could not read.')
  return (data as RawModel[]).map(parseModel).filter((m): m is CatalogModel => m !== null)
}

// ---- the catalog ----

/** The DeepSeek direct models (DEEPSEEK_MODEL, DEEPSEEK_REASONER_MODEL), when there is a DeepSeek key. Their speed comes only from your own use. */
function deepseekRows(): CatalogModel[] {
  if (!getDeepSeekKey()) return []
  const cfg = getEnvConfig()
  const peak = isPeak(new Date())
  const table = hooks.pricing()
  return [...new Set([cfg.model, cfg.reasonerModel])].map((id): CatalogModel => {
    const caps = hooks.deepseekCaps(id)
    const p = table[id]?.[peak ? 'peak' : 'offPeak']
    return {
      id, name: `${id} (DeepSeek direct)`, provider: 'deepseek', author: 'deepseek', description: '', created: null,
      contextWindow: caps.contextWindow, maxOutput: caps.maxOutput, inputs: caps.vision ? ['text', 'image'] : ['text'], outputs: ['text'],
      vision: caps.vision, tools: caps.tools, toolChoice: caps.toolChoice, temperature: caps.temperature, thinking: caps.thinking,
      price: {
        in: p ? p.miss : null, out: p ? p.out : null, cacheRead: p ? p.hit : null, cacheWrite: null, reasoning: null,
        request: 0, image: 0, webSearch: 0, varies: false
      },
      priceAbove: null,
      priceNote: peak ? 'Peak price now; half price off-peak' : 'Off-peak price now; double at peak',
      openWeights: null, knowledgeCutoff: null, expires: null, moderated: false
    }
  })
}

async function loadCatalog(force: boolean): Promise<CatalogResult> {
  const key = getOpenRouterKey()
  if (!key) return { models: deepseekRows(), fetchedAt: null, stale: false, error: NO_KEY }
  const fresh = (m: CatalogMem): CatalogResult => ({ models: [...deepseekRows(), ...m.models], fetchedAt: m.fetchedAt, stale: false, error: null })
  if (!force && mem && isFresh(mem)) return fresh(mem)
  if (!mem) mem = await readDisk()                             // a file from an earlier run
  if (!force && mem && isFresh(mem)) return fresh(mem)
  try {
    const models = await fetchRows(key)
    mem = toMem(new Date().toISOString(), models)
    await writeDisk(mem)
    return fresh(mem)
  } catch (e) {
    const error = toOneLine(e)
    if (mem) return { models: [...deepseekRows(), ...mem.models], fetchedAt: mem.fetchedAt, stale: true, error }
    return { models: deepseekRows(), fetchedAt: null, stale: false, error }
  }
}

/** Every model the user may use: DeepSeek direct rows first, then OpenRouter's. Cached in memory and in data/openrouter-models.json for an hour. */
export function getCatalog(force = false): Promise<CatalogResult> {
  if (inflight && !force) return inflight
  const p = loadCatalog(force).finally(() => { if (inflight === p) inflight = null })
  inflight = p
  return p
}

/** getCatalog(false) that never throws: used before a request and when abilities are read. */
export async function ensureCatalog(): Promise<CatalogResult> {
  try {
    return await getCatalog(false)
  } catch (e) {
    return { models: [], fetchedAt: null, stale: false, error: toOneLine(e) }
  }
}

/** An OpenRouter model of the catalog held in memory (no request). */
export function getCatalogModel(id: string): CatalogModel | undefined {
  return mem?.byId.get(id)
}

/** What a model costs per 1M tokens when its price is known and fixed (a router's price varies), for estimating a reply's cost (OR §7.4). */
export function catalogPrice(id: string): { in: number; out: number; cacheRead: number | null } | undefined {
  const p = mem?.byId.get(id)?.price
  return p && p.in !== null && p.out !== null ? { in: p.in, out: p.out, cacheRead: p.cacheRead } : undefined
}

// ---- providers, ranking, credits ----

/** The providers of a model, working ones first. DeepSeek ids have none. Cached for 10 minutes. */
export async function getEndpoints(id: string): Promise<EndpointInfo[]> {
  if (providerOf(id) !== 'openrouter') return []
  const hit = cachedEndpoints(id)
  if (hit) return hit
  const key = getOpenRouterKey()
  if (!key) return []
  const body = (await orGet(`/models/${id.split('/').map(encodeURIComponent).join('/')}/endpoints`, key)) as { data?: { endpoints?: RawEndpoint[] } }
  const list = sortEndpoints((body.data?.endpoints ?? []).map(parseEndpoint))
  endpointsMem.set(id, { at: Date.now(), list })
  return list
}

/** The providers of a model if they were loaded in the last 10 minutes (no request). */
export function cachedEndpoints(id: string): EndpointInfo[] | null {
  const hit = endpointsMem.get(id)
  return hit && Date.now() - hit.at < ENDPOINTS_MS ? hit.list : null
}

/** Model ids, fastest first (`speed`) or shortest delay first (`delay`), as OpenRouter sorts them. Cached for 30 minutes. */
export async function getRanking(kind: 'speed' | 'delay'): Promise<string[]> {
  const hit = rankingMem.get(kind)
  if (hit && Date.now() - hit.at < RANKING_MS) return hit.ids
  const key = getOpenRouterKey()
  if (!key) return []
  const body = (await orGet(`/models?sort=${kind === 'speed' ? 'throughput-high-to-low' : 'latency-low-to-high'}`, key)) as { data?: { id?: unknown }[] }
  const ids = (body.data ?? []).flatMap((m) => (typeof m.id === 'string' ? [m.id] : []))
  rankingMem.set(kind, { at: Date.now(), ids })
  return ids
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

async function openrouterCredits(): Promise<NonNullable<CreditsInfo['openrouter']>> {
  const key = getOpenRouterKey() as string
  const d = ((await orGet('/key', key)) as { data?: Record<string, unknown> }).data
  if (!d) throw new Error('OpenRouter sent an answer the app could not read.')
  return {
    usedToday: num(d.usage_daily), usedMonth: num(d.usage_monthly), usedTotal: num(d.usage),
    limit: typeof d.limit === 'number' ? d.limit : null, remaining: typeof d.limit_remaining === 'number' ? d.limit_remaining : null
  }
}

/** OR-U6: DeepSeek's balance is `balance_infos[]` with `currency` and `total_balance` as a string; any other shape counts as unavailable. */
async function deepseekCredits(): Promise<NonNullable<CreditsInfo['deepseek']>> {
  const key = getDeepSeekKey() as string
  const body = (await getJson(getEnvConfig().baseUrl, '/user/balance', key, 'deepseek')) as { balance_infos?: { currency?: string; total_balance?: unknown }[] }
  const infos = Array.isArray(body.balance_infos) ? body.balance_infos : []
  const info = infos.find((b) => b.currency === 'USD') ?? infos[0]
  const amount = Number(info?.total_balance)
  if (!info || typeof info.currency !== 'string' || !Number.isFinite(amount)) return { error: 'unavailable' }
  return { amount, currency: info.currency }
}

/** What is left on both accounts. Each side is null without its key and `{ error }` when its request failed. Cached for a minute. */
export async function getCredits(): Promise<CreditsInfo> {
  if (creditsMem && Date.now() - creditsMem.at < CREDITS_MS) return creditsMem.value
  const side = async <T>(has: boolean, load: () => Promise<T>): Promise<T | { error: string } | null> => {
    if (!has) return null
    try { return await load() } catch (e) { return { error: toOneLine(e) } }
  }
  const [openrouter, deepseek] = await Promise.all([
    side(!!getOpenRouterKey(), openrouterCredits),
    side(!!getDeepSeekKey(), deepseekCredits)
  ])
  const value: CreditsInfo = { openrouter, deepseek }
  creditsMem = { at: Date.now(), value }
  return value
}
