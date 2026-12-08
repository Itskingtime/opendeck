import { create } from 'zustand'
import type { CatalogModel, CatalogResult, CreditsInfo, EndpointInfo, StatsResult } from '@shared/types'
import { oneLineError } from '../lib/format'
import { formatPrice } from '../lib/modelFormat'
import { useChatStore } from './chatStore'
import { useSettingsStore } from './settingsStore'
import { useUiStore } from './uiStore'

const MAX_PARALLEL = 4                                         // OR-U4: at most 4 provider lists are asked for at a time
const PAUSE_MS = 10_000                                        // and everything waits this long after a "rate limit" answer
export const MAX_COMPARE = 3

interface ModelState {
  catalog: CatalogResult | null
  loading: boolean
  stats: StatsResult | null
  credits: CreditsInfo | null
  ranking: { speed: string[] | null; delay: string[] | null }
  endpoints: Record<string, EndpointInfo[]>                    // the providers of a model, kept for the session
  failed: Record<string, true>                                 // models whose providers could not be loaded: their speed shows "—"
  compare: string[]
  showCompare: boolean
  selectedId: string | null
  loadCatalog(force?: boolean): Promise<void>
  loadStats(): Promise<void>
  loadCredits(): Promise<void>
  loadRanking(kind: 'speed' | 'delay'): Promise<void>
  requestEndpoints(id: string, first?: boolean): void
  toggleCompare(id: string): boolean
  setShowCompare(on: boolean): void
  select(id: string | null): void
}

// The queue of provider lists to load: 4 at a time, and a pause when OpenRouter says "slow down".
let queue: string[] = []
let active = 0
let pausedUntil = 0
let timer: ReturnType<typeof setTimeout> | null = null
const queued = new Set<string>()                               // in the queue or being loaded
const retried = new Set<string>()                              // asked again once after a rate limit

function pump(): void {
  const wait = pausedUntil - Date.now()
  if (wait > 0) {
    if (!timer) timer = setTimeout(() => { timer = null; pump() }, wait)
    return
  }
  while (active < MAX_PARALLEL && queue.length > 0) {
    const id = queue.shift() as string
    active++
    window.api.models.endpoints(id).then(
      (list) => {
        useModelStore.setState((s) => ({ endpoints: { ...s.endpoints, [id]: list } }))
        queued.delete(id)
      },
      (e: unknown) => {
        if (/\(429\)/.test(oneLineError(e)) && !retried.has(id)) {
          retried.add(id)
          queue.unshift(id)
          pausedUntil = Date.now() + PAUSE_MS
        } else {
          useModelStore.setState((s) => ({ failed: { ...s.failed, [id]: true } }))
          queued.delete(id)
        }
      }
    ).finally(() => { active--; pump() })
  }
}

export const useModelStore = create<ModelState>((set, get) => ({
  catalog: null,
  loading: false,
  stats: null,
  credits: null,
  ranking: { speed: null, delay: null },
  endpoints: {},
  failed: {},
  compare: [],
  showCompare: false,
  selectedId: null,
  async loadCatalog(force = false) {
    set({ loading: true })
    try {
      set({ catalog: await window.api.models.catalog(force) })
    } catch (e) {
      set({ catalog: { models: [], fetchedAt: null, stale: false, error: oneLineError(e) } })
    } finally {
      set({ loading: false })
    }
  },
  async loadStats() {
    try { set({ stats: await window.api.models.stats() }) } catch { /* the page shows what it has */ }
  },
  async loadCredits() {
    try { set({ credits: await window.api.account.credits() }) } catch { /* the line stays as it was */ }
  },
  async loadRanking(kind) {
    if (get().ranking[kind]) return
    try {
      const ids = await window.api.models.ranking(kind)
      set((s) => ({ ranking: { ...s.ranking, [kind]: ids } }))
    } catch { /* a sort without a ranking leaves the order as it is */ }
  },
  requestEndpoints(id, first = false) {
    if (!id.includes('/')) return                              // DeepSeek's own models have no providers: their speed is only your own
    const s = get()
    if (s.endpoints[id] || s.failed[id] || queued.has(id)) {
      if (first && queued.has(id) && queue.includes(id)) { queue = [id, ...queue.filter((x) => x !== id)]; pump() }
      return
    }
    queued.add(id)
    if (first) queue.unshift(id)
    else queue.push(id)
    pump()
  },
  toggleCompare(id) {
    const { compare } = get()
    if (compare.includes(id)) { set({ compare: compare.filter((x) => x !== id), showCompare: compare.length - 1 > 0 && get().showCompare }); return true }
    if (compare.length >= MAX_COMPARE) { useUiStore.getState().showToast('Compare up to 3 models.'); return false }
    set({ compare: [...compare, id] })
    return true
  },
  setShowCompare: (showCompare) => set({ showCompare }),
  select: (selectedId) => set({ selectedId })
}))

/**
 * "Use" (OR §10.3): switches the current chat to the model, stars it so the picker lists it, goes back to the chat and says so.
 * A model that costs a lot (at or above the setting, 10 dollars per 1M output tokens at first) or has no fixed price asks first.
 */
export function chooseModel(m: CatalogModel): void {
  const ui = useUiStore.getState()
  const chat = useChatStore.getState()
  const settings = useSettingsStore.getState()
  const out = m.price.out
  const costly = m.price.varies || (out !== null && out >= (settings.settings?.models.warnOutputPerM ?? 10))
  const go = async (): Promise<void> => {
    const stars = settings.settings?.modelFavorites ?? []
    if (!stars.includes(m.id)) await useSettingsStore.getState().update({ modelFavorites: [...stars, m.id] })   // the picker list is refreshed with it
    await useChatStore.getState().setOptions({ model: m.id })
    ui.showChat()
    ui.showToast(`Now using ${m.name}.`)
  }
  if (!costly) { void go(); return }
  const current = settings.models.find((x) => x.id === chat.chat?.model)?.priceOut ?? null
  const times = out !== null && current !== null && current > 0 ? out / current : null
  const message = m.price.varies || out === null
    ? `${m.name} has no fixed price: what it costs depends on the model it picks. Use it?`
    : `${m.name} costs ${formatPrice(out)} per 1M output tokens${times ? `, ${times >= 10 ? Math.round(times) : times.toFixed(1)}× your current model` : ''}. Use it?`
  ui.askConfirm({ message, confirmLabel: 'Use it', onConfirm: () => void go() })
}
