import { useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogModel } from '@shared/types'
import { formatCost } from '../lib/format'
import {
  filterModels, formatContext, formatCreditsLine, formatDelay, formatPrice, formatSpeed, NO_FILTERS, numbersFor, SORTS, sortModels,
  type Filters, type SortKey
} from '../lib/modelFormat'
import { useChatStore } from '../store/chatStore'
import { useModelStore } from '../store/modelStore'
import { useSettingsStore } from '../store/settingsStore'
import { useUiStore } from '../store/uiStore'
import { ModelCompare } from './ModelCompare'
import { Icon, ModelDetail, Star, UseButton } from './ModelDetail'
import { Chevron, PageHead } from './ui'

const PAGE = 50

function Row({ m }: { m: CatalogModel }) {
  const ref = useRef<HTMLTableRowElement>(null)
  const requestEndpoints = useModelStore((s) => s.requestEndpoints)
  const endpoints = useModelStore((s) => s.endpoints[m.id])
  const failed = useModelStore((s) => s.failed[m.id])
  const stats = useModelStore((s) => s.stats)
  const selected = useModelStore((s) => s.selectedId === m.id)
  const compared = useModelStore((s) => s.compare.includes(m.id))
  const select = useModelStore((s) => s.select)
  const toggleCompare = useModelStore((s) => s.toggleCompare)

  // A row that scrolls into view asks for the providers of its model (the queue keeps it to 4 at a time).
  useEffect(() => {
    const el = ref.current
    if (!el || !m.id.includes('/')) return
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { requestEndpoints(m.id); seen.disconnect() }
    })
    seen.observe(el)
    return () => seen.disconnect()
  }, [m.id, requestEndpoints])

  const n = numbersFor(m, endpoints, stats)
  const out = m.price.varies ? 'varies' : m.price.out === null ? '—' : `${m.provider === 'openrouter' && m.price.out > 0 ? 'from ' : ''}${formatPrice(m.price.out)}`
  const waiting = m.provider === 'openrouter' && !endpoints && !failed && !n.speed
  const cell = 'px-2.5 py-2.5'
  const num = `${cell} whitespace-nowrap text-right font-mono text-[13px]`
  return (
    <tr
      ref={ref}
      data-testid="model-row"
      data-model-id={m.id}
      data-in={m.price.in ?? ''}
      data-out={m.price.out ?? ''}
      onClick={() => select(m.id)}
      className={`cursor-pointer border-b border-[#141414] text-sm ${selected ? 'bg-surface' : 'hover:bg-[#0a0a0a]'}`}
    >
      <td className={`relative ${cell} ${selected ? 'before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-text' : ''}`}><Star id={m.id} name={m.name} /></td>
      <td className={`max-w-[260px] ${cell}`}>
        <div className="truncate font-medium">{m.name}</div>
        <div className="truncate font-mono text-xs text-dim">{m.id}</div>
      </td>
      <td className={num}>{m.price.varies ? 'varies' : formatPrice(m.price.in)}</td>
      <td className={num}>{out}</td>
      <td className={num}>{formatContext(m.contextWindow)}</td>
      <td className={cell}>
        <span className="flex gap-1.5">
          {m.vision && <Icon kind="images" />}
          {m.tools && <Icon kind="tools" />}
          {m.thinking.supported && <Icon kind="thinking" />}
        </span>
      </td>
      <td className={num} title={n.speed ? (n.speed.source === 'yours' ? 'Your own median' : "OpenRouter's fastest working provider") : undefined}>
        {n.speed ? formatSpeed(n.speed.tokPerSec) : waiting ? '…' : '—'}
      </td>
      <td className={num}>{n.speed ? formatDelay(n.speed.ttftMs) : waiting ? '…' : '—'}</td>
      <td className={num}>{n.yourCostPerReply === null ? '—' : formatCost(n.yourCostPerReply)}</td>
      <td className={`${cell} text-center`}>
        <input
          type="checkbox"
          data-testid="model-compare-toggle"
          aria-label={`Compare ${m.name}`}
          checked={compared}
          onClick={(e) => e.stopPropagation()}
          onChange={() => toggleCompare(m.id)}
          className="size-4"
        />
      </td>
      <td className={`${cell} text-right`}><UseButton model={m} /></td>
    </tr>
  )
}

/** The Models page (OR §10.3): every model with its price and speed, search, filters, sorts, a detail panel and a comparison. */
export function ModelsPage() {
  const showChat = useUiStore((s) => s.showChat)
  const catalog = useModelStore((s) => s.catalog)
  const loading = useModelStore((s) => s.loading)
  const credits = useModelStore((s) => s.credits)
  const stats = useModelStore((s) => s.stats)
  const ranking = useModelStore((s) => s.ranking)
  const compare = useModelStore((s) => s.compare)
  const showCompare = useModelStore((s) => s.showCompare)
  const setShowCompare = useModelStore((s) => s.setShowCompare)
  const selectedId = useModelStore((s) => s.selectedId)
  const favorites = useSettingsStore((s) => s.settings?.modelFavorites) ?? []
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [sort, setSort] = useState<SortKey>('price-out')
  const [shown, setShown] = useState(PAGE)

  useEffect(() => {
    const m = useModelStore.getState()
    void m.loadCatalog()
    void m.loadStats()
    void m.loadCredits()
  }, [])
  useEffect(() => {
    if (sort === 'speed' || sort === 'delay') void useModelStore.getState().loadRanking(sort)
  }, [sort])
  useEffect(() => setShown(PAGE), [filters, sort])                        // a new search or sort starts at the top

  const rows = useMemo(
    () => sortModels(filterModels(catalog?.models ?? [], filters, favorites), sort, { ranking, stats }),
    [catalog, filters, favorites, sort, ranking, stats]
  )
  const selected = catalog?.models.find((m) => m.id === selectedId) ?? null
  const set = (patch: Partial<Filters>): void => setFilters((f) => ({ ...f, ...patch }))
  const refresh = (): void => {
    const m = useModelStore.getState()
    void m.loadCatalog(true)
    void m.loadCredits()
    void m.loadStats()
  }
  const th = 'sticky top-0 z-10 whitespace-nowrap border-b border-border bg-bg px-2.5 py-2 text-xs font-medium text-muted'

  return (
    <main data-testid="models-page" className="flex min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 px-8 pt-7">
          <PageHead eyebrow="Models" title="Every model, side by side." />
          <div className="-mt-1.5 flex items-center gap-2">
            <p data-testid="credits-line" className="min-w-0 flex-1 text-xs text-muted">{credits ? formatCreditsLine(credits) : 'Credits: …'}</p>
            <button type="button" data-testid="models-refresh" disabled={loading} onClick={refresh} className="btn h-[26px] px-2 text-xs">
              {loading ? 'Loading…' : 'Refresh'}
            </button>
            <button type="button" data-testid="models-back" onClick={showChat} className="btn-ghost h-[26px] px-2 text-xs">← Chat</button>
          </div>
          {catalog?.error && (
            <p className="mt-1 text-xs text-warn">{catalog.stale ? 'This list may be out of date. ' : ''}{catalog.error}</p>
          )}

          <div className="mb-3.5 mt-4 flex flex-wrap items-center gap-2">
            <input
              data-testid="models-search"
              value={filters.search}
              onChange={(e) => set({ search: e.target.value })}
              placeholder="Search by name, id or maker"
              aria-label="Search models"
              className="input w-[260px]"
            />
            <button type="button" data-testid="filter-tools" aria-pressed={filters.tools} onClick={() => set({ tools: !filters.tools })} className="chip">Tools</button>
            <button type="button" data-testid="filter-images" aria-pressed={filters.images} onClick={() => set({ images: !filters.images })} className="chip">Images</button>
            <button type="button" data-testid="filter-thinking" aria-pressed={filters.thinking} onClick={() => set({ thinking: !filters.thinking })} className="chip">Thinking</button>
            <button type="button" data-testid="filter-free" aria-pressed={filters.free} onClick={() => set({ free: !filters.free })} className="chip">Free</button>
            <button type="button" data-testid="filter-favorites" aria-pressed={filters.favorites} onClick={() => set({ favorites: !filters.favorites })} className="chip">Starred</button>
            <select
              data-testid="filter-provider"
              aria-label="Provider"
              value={filters.provider}
              onChange={(e) => set({ provider: e.target.value as Filters['provider'] })}
              className="select"
            >
              <option value="all">All providers</option>
              <option value="deepseek">DeepSeek (direct)</option>
              <option value="openrouter">OpenRouter</option>
            </select>
            <span className="flex-1" />
            <label className="flex items-center gap-1.5 text-xs text-muted">
              Sort
              <select
                data-testid="models-sort"
                aria-label="Sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="select text-sm"
              >
                {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
          </div>
        </header>

        {showCompare && compare.length >= 2 ? (
          <ModelCompare />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto px-8">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={`${th} w-9`} aria-label="Starred" />
                  <th className={`${th} text-left`}>Model</th>
                  <th className={`${th} text-right`}>Input $/1M</th>
                  <th className={`${th} text-right`}>Output $/1M</th>
                  <th className={`${th} text-right`}>Context</th>
                  <th className={`${th} text-left`}>Can do</th>
                  <th className={`${th} text-right`}>Speed tok/s</th>
                  <th className={`${th} text-right`}>First word s</th>
                  <th className={`${th} text-right`}>Your cost/reply</th>
                  <th className={`${th} text-center`}>Compare</th>
                  <th className={th} aria-label="Use" />
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((m) => <Row key={m.id} m={m} />)}
              </tbody>
            </table>
            {rows.length === 0 && <p className="py-6 text-sm text-muted">{loading ? 'Loading the models…' : 'No model matches.'}</p>}
            {rows.length > shown && (
              <div className="py-3">
                <button type="button" data-testid="models-more" onClick={() => setShown((n) => n + PAGE)} className="btn">
                  Show {PAGE} more
                </button>
                <span className="ml-3 text-xs text-muted">{shown} of {rows.length}</span>
              </div>
            )}
          </div>
        )}

        {compare.length > 0 && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-surface px-8 py-2.5">
            <span className="text-muted">{compare.length === 1 ? '1 model ticked' : `${compare.length} models ticked`}</span>
            <span className="flex items-center gap-2">
              <button type="button" onClick={() => { useModelStore.setState({ compare: [], showCompare: false }) }} className="btn-ghost h-[26px] px-2 text-xs">Clear</button>
              <button
                type="button"
                data-testid="compare-open"
                disabled={compare.length < 2}
                title={compare.length < 2 ? 'Tick at least 2 models to compare.' : 'Compare the ticked models side by side'}
                onClick={() => setShowCompare(true)}
                className="btn-primary"
              >
                Compare ({compare.length})<Chevron />
              </button>
            </span>
          </div>
        )}
      </section>
      {selected && <ModelDetail model={selected} />}
    </main>
  )
}
