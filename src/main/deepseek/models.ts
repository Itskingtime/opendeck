import { DEFAULT_PRICING, isPeak, type PriceTable } from '@shared/pricing'
import type { CatalogModel, ModelCaps, ModelInfo } from '@shared/types'
import { getDeepSeekKey, getEnvConfig, getOpenRouterKey } from '../env'
import { bestSpeed, cachedEndpoints, ensureCatalog, getCatalogModel } from '../openrouter/catalog'
import { providerOf } from '../providers'

// No electron import: settings.modelCaps is read and written through function arguments so this stays testable.
export type { ModelCaps } from '@shared/types'
export type CapsMap = Record<string, Partial<ModelCaps>>

interface RemoteModel { id: string; input_modalities?: string[]; context_window?: number; max_output_tokens?: number }   // DeepSeek /models

const DEFAULT_CONTEXT = 1_048_576
const DEFAULT_MAX_OUTPUT = 393_216
const CACHE_MS = 60 * 60 * 1000

let cache: { at: number; sig: string; list: ModelInfo[] } | null = null
let knownCaps: CapsMap = {}
const refusedImages = new Set<string>()

/**
 * What a model is assumed to do when nothing better is known (OR §5.1). DeepSeek's own ids: deepseek-flash (and its V4.1
 * releases) read images, nothing else does. OpenRouter ids before the catalog is loaded: no pictures, a 128K window.
 */
export function defaultCaps(id: string): ModelCaps {
  const thinking = { supported: true, mandatory: false, efforts: ['low', 'high', 'max'] }
  if (providerOf(id) === 'openrouter') {
    return { provider: 'openrouter', vision: false, tools: true, toolChoice: true, temperature: true, thinking, contextWindow: 128_000, maxOutput: null }
  }
  return {
    provider: 'deepseek', vision: id === 'deepseek-flash' || /v4\.1-flash/.test(id), tools: true, toolChoice: true, temperature: true,
    thinking, contextWindow: DEFAULT_CONTEXT, maxOutput: DEFAULT_MAX_OUTPUT
  }
}

function capsOfRow(m: CatalogModel): ModelCaps {
  return {
    provider: m.provider, vision: m.vision, tools: m.tools, toolChoice: m.toolChoice, temperature: m.temperature,
    thinking: m.thinking, contextWindow: m.contextWindow || 128_000, maxOutput: m.maxOutput
  }
}

/**
 * The abilities of a model: OpenRouter ids come from the catalog, DeepSeek ids from what DeepSeek's /models said (kept in
 * settings.modelCaps). A model that refused a picture counts as unable to read pictures from then on.
 */
export function getModelCaps(model: string): ModelCaps {
  const row = providerOf(model) === 'openrouter' ? getCatalogModel(model) : undefined
  const caps: ModelCaps = row ? capsOfRow(row) : { ...defaultCaps(model), ...knownCaps[model] }
  return refusedImages.has(model) ? { ...caps, vision: false } : caps
}

export function resetModelCache(): void { cache = null }

/** Remembers that the API refused an image for this model, so it counts as "cannot read images" from now on. */
export function setModelVision(model: string, vision: boolean): ModelCaps {
  if (vision) refusedImages.delete(model)
  else refusedImages.add(model)
  const caps = { ...getModelCaps(model), vision }
  knownCaps = { ...knownCaps, [model]: caps }
  cache = null                      // the picker list is rebuilt with the new flag
  return caps
}

async function fetchDeepSeekModels(baseUrl: string, key: string): Promise<RemoteModel[]> {
  const res = await fetch(`${baseUrl}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const json = (await res.json()) as { data?: RemoteModel[] }
  return Array.isArray(json.data) ? json.data : []
}

const unique = (ids: string[]): string[] => [...new Set(ids)]

export interface ListSettings {
  modelCaps?: CapsMap; modelFavorites?: string[]; pricing?: PriceTable
  /** The app's own measured speed of a model (median of the replies you got), when there is enough of it. */
  yours?: (id: string) => { tokPerSec: number; ttftMs: number | null } | null
}

/**
 * The speed shown for a model: your own median when there is one, else OpenRouter's number for a model whose providers were
 * loaded. It is looked up on every call, not kept in the cached list, so it follows what was measured or loaded since.
 */
function withSpeed(list: ModelInfo[], yours?: ListSettings['yours']): ModelInfo[] {
  return list.map((m) => {
    const own = yours?.(m.id)
    if (own) return { ...m, speed: { ...own, source: 'yours' as const } }
    const fastest = m.provider === 'openrouter' ? bestSpeed(cachedEndpoints(m.id) ?? []) : null
    return { ...m, speed: fastest ? { tokPerSec: fastest.tokPerSec, ttftMs: fastest.ttftMs, source: 'openrouter' as const } : null }
  })
}

/**
 * The models of the picker (OR §9): DEFAULT_MODEL first, then (with a DeepSeek key) DEEPSEEK_MODEL and DEEPSEEK_REASONER_MODEL,
 * then the starred models in the order they were starred. DeepSeek ids read what they can do from DeepSeek's /models; OpenRouter
 * ids from the catalog, with OpenRouter's own speed numbers when they were loaded.
 */
export async function listModels(s: ListSettings = {}, saveCaps: (caps: CapsMap) => void = () => {}): Promise<ModelInfo[]> {
  const cfg = getEnvConfig()
  const deepseekKey = getDeepSeekKey()
  const favorites = s.modelFavorites ?? []
  const prices: PriceTable = s.pricing ?? DEFAULT_PRICING
  const sig = JSON.stringify([cfg, !!deepseekKey, !!getOpenRouterKey(), favorites, prices])
  if (cache && cache.sig === sig && Date.now() - cache.at < CACHE_MS) return withSpeed(cache.list, s.yours)
  knownCaps = { ...knownCaps, ...s.modelCaps }

  const envIds = unique([cfg.defaultModel, ...(deepseekKey ? [cfg.model, cfg.reasonerModel] : [])])
  const ids = unique([...envIds, ...favorites])
  const deepseekIds = ids.filter((id) => providerOf(id) === 'deepseek')
  const askDeepSeek = deepseekKey !== null && deepseekIds.length > 0
  const askCatalog = ids.some((id) => providerOf(id) === 'openrouter')

  const [deepseekRemote, catalog] = await Promise.all([
    askDeepSeek ? fetchDeepSeekModels(cfg.baseUrl, deepseekKey).catch(() => null) : undefined,
    askCatalog ? ensureCatalog() : undefined
  ])
  const caps: CapsMap = {}
  if (deepseekRemote) {
    const byId = new Map(deepseekRemote.map((m) => [m.id, m]))
    for (const id of deepseekIds) {
      const m = byId.get(id)
      if (!m) continue
      const known = { ...defaultCaps(id), ...knownCaps[id] }
      caps[id] = {
        vision: Array.isArray(m.input_modalities) ? m.input_modalities.includes('image') : known.vision,
        contextWindow: m.context_window ?? known.contextWindow, maxOutput: m.max_output_tokens ?? known.maxOutput
      }
    }
    knownCaps = { ...knownCaps, ...caps }
  }

  const period = isPeak(new Date()) ? 'peak' : 'offPeak'
  const list = ids.map((id): ModelInfo => {
    const c = getModelCaps(id)
    const row = c.provider === 'openrouter' ? getCatalogModel(id) : undefined
    const own = c.provider === 'deepseek' ? prices[id]?.[period] : undefined
    return {
      id, name: row?.name ?? id, provider: c.provider, vision: c.vision, tools: c.tools, thinking: c.thinking,
      contextWindow: c.contextWindow, maxOutput: c.maxOutput, fromEnv: envIds.includes(id), favorite: favorites.includes(id),
      priceIn: row ? row.price.in : own ? own.miss : null, priceOut: row ? row.price.out : own ? own.out : null,
      ...(row?.price.varies ? { priceVaries: true } : {}), speed: null
    }
  })

  const asked = askDeepSeek || askCatalog
  if (asked && (!askDeepSeek || deepseekRemote) && (!askCatalog || catalog?.error === null)) {   // only remember a real answer from the APIs
    cache = { at: Date.now(), sig, list }
    if (deepseekRemote) saveCaps({ ...s.modelCaps, ...caps })
  }
  return withSpeed(list, s.yours)
}
