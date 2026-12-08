import { useEffect, useState, type ReactNode } from 'react'
import type { CatalogModel, EndpointInfo } from '@shared/types'
import { formatCost } from '../lib/format'
import { formatContext, formatDelay, formatPrice, formatSpeed, numbersFor, typicalLabel, typicalReplyCost } from '../lib/modelFormat'
import { useChatStore } from '../store/chatStore'
import { useSettingsStore } from '../store/settingsStore'
import { chooseModel, useModelStore } from '../store/modelStore'
import { Chevron, Eyebrow, Rule } from './ui'

const DESCRIPTION_CHARS = 600
const WAIT_FOR_REPLY = 'Wait for the current reply to finish.'

export function Icon({ kind }: { kind: 'images' | 'tools' | 'thinking' }) {
  const paths = {
    images: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></>,
    tools: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />,
    thinking: <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2z" />
  }
  const title = { images: 'Reads pictures', tools: 'Can use tools', thinking: 'Can think before it answers' }[kind]
  return (
    <span data-testid={`icon-${kind}`} title={title} className="inline-flex text-muted">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]}</svg>
    </span>
  )
}

/** `wide`: a button with a word, for the detail panel; else the star icon of a table row. */
export function Star({ id, name, wide = false }: { id: string; name: string; wide?: boolean }) {
  const starred = useSettingsStore((s) => s.settings?.modelFavorites.includes(id) ?? false)
  const update = useSettingsStore((s) => s.update)
  return (
    <button
      type="button"
      data-testid="model-star"
      aria-pressed={starred}
      aria-label={starred ? `Remove ${name} from the model picker` : `Add ${name} to the model picker`}
      title={starred ? 'In the model picker. Click to remove.' : 'Add to the model picker'}
      onClick={(e) => {
        e.stopPropagation()
        const stars = useSettingsStore.getState().settings?.modelFavorites ?? []
        void update({ modelFavorites: starred ? stars.filter((x) => x !== id) : [...stars, id] })
      }}
      className={wide ? 'btn' : `icon-btn size-7 hover:text-text ${starred ? 'text-text' : 'text-dim'}`}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill={starred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21.1 7 14.2 2 9.3l6.9-1z" />
      </svg>
      {wide && (starred ? 'Starred' : 'Star')}
    </button>
  )
}

/** The Use button of a row, or (`primary`) of the detail panel. */
export function UseButton({ model, primary = false }: { model: CatalogModel; primary?: boolean }) {
  const busy = useChatStore((s) => s.runId !== null || s.sending)
  return (
    <button
      type="button"
      data-testid="model-use"
      disabled={busy}
      title={busy ? WAIT_FOR_REPLY : `Use ${model.name} in this chat`}
      onClick={(e) => { e.stopPropagation(); chooseModel(model) }}
      className={primary ? 'btn-primary' : 'btn-ghost h-[26px] px-2 text-xs'}
    >
      Use{primary && <Chevron />}
    </button>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2.5 mt-[22px] text-xs text-muted">{title}</h3>
      <Rule />
      <div className="mt-2.5">{children}</div>
    </section>
  )
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-[3px] text-[13px]">
      <span>{label}</span>
      <span className="text-right font-mono">{children}</span>
    </div>
  )
}

const yesNo = (on: boolean): string => (on ? 'yes' : 'no')
const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString() : '—')

function Providers({ model, list, failed }: { model: CatalogModel; list: EndpointInfo[] | undefined; failed: boolean }) {
  if (model.provider === 'deepseek') return <p className="text-sm text-muted">DeepSeek&apos;s own API has no list of providers. Only your own measurements are shown (below).</p>
  if (failed) return <p className="text-sm text-muted">The providers of this model could not be loaded (—).</p>
  if (!list) return <p className="text-sm text-muted">Loading the providers…</p>
  if (list.length === 0) return <p className="text-sm text-muted">OpenRouter lists no providers for this model.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[11px]">
        <thead>
          <tr className="text-left text-muted">
            <th className="pb-1 pr-1.5 font-medium">Provider</th>
            <th className="pb-1 pr-1.5 text-right font-medium">Up today</th>
            <th className="pb-1 pr-1.5 text-right font-medium">First word</th>
            <th className="pb-1 pr-1.5 text-right font-medium">Speed</th>
            <th className="pb-1 text-right font-medium">In/out $/1M</th>
          </tr>
        </thead>
        <tbody>
          {list.map((e, i) => (
            <tr key={`${e.tag}-${i}`} data-testid="endpoint-row" className="border-t border-border">
              <td className="py-1 pr-1.5">
                <div>{e.provider}</div>
                <div className={e.up ? 'text-muted' : 'text-danger'}>{e.quantization ?? '—'} · {e.up ? 'working' : 'down'}</div>
              </td>
              <td className="py-1 pr-1.5 text-right font-mono">{e.uptime1d === null ? '—' : `${Number(e.uptime1d.toFixed(1))}%`}</td>
              <td className="whitespace-nowrap py-1 pr-1.5 text-right font-mono">{e.ttftMs ? `${formatDelay(e.ttftMs.p50)} s` : '—'}</td>
              <td className="whitespace-nowrap py-1 pr-1.5 text-right font-mono">{e.tokPerSec ? `${formatSpeed(e.tokPerSec.p50)} tok/s` : '—'}</td>
              <td className="whitespace-nowrap py-1 text-right font-mono">{formatPrice(e.price.in)}/{formatPrice(e.price.out)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The panel on the right of the Models page: price, typical cost, providers with their speed, your own use, what the model can do. */
export function ModelDetail({ model: m }: { model: CatalogModel }) {
  const select = useModelStore((s) => s.select)
  const requestEndpoints = useModelStore((s) => s.requestEndpoints)
  const endpoints = useModelStore((s) => s.endpoints[m.id])
  const failed = useModelStore((s) => !!s.failed[m.id])
  const stats = useModelStore((s) => s.stats)
  const catalog = useModelStore((s) => s.catalog)
  const currentId = useChatStore((s) => s.chat?.model)
  const [more, setMore] = useState(false)
  useEffect(() => { requestEndpoints(m.id, true) }, [m.id, requestEndpoints])         // this model's providers first
  useEffect(() => setMore(false), [m.id])

  const mine = stats?.perModel[m.id]
  const used = !!mine && (mine.replies > 0 || mine.runs > 0)
  const n = numbersFor(m, endpoints, stats)
  const current = catalog?.models.find((x) => x.id === currentId)
  const here = typicalReplyCost(m.price, stats?.overall ?? null)
  const there = current && current.id !== m.id ? typicalReplyCost(current.price, stats?.overall ?? null) : null
  const description = m.description.length > DESCRIPTION_CHARS && !more ? `${m.description.slice(0, DESCRIPTION_CHARS)}…` : m.description
  const from = m.provider === 'openrouter' ? 'from ' : ''
  const top = Object.entries(mine?.providers ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3)

  return (
    <aside data-testid="model-detail" aria-label={`${m.name} details`} className="w-[420px] shrink-0 overflow-y-auto border-l border-border bg-[#0a0a0a] p-6">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Eyebrow>{m.provider === 'deepseek' ? 'DeepSeek (direct)' : `OpenRouter · ${m.author}`}</Eyebrow>
          <h2 className="mb-1 mt-1.5 break-words text-2xl font-medium leading-[30px]">{m.name}</h2>
          <p className="break-all font-mono text-xs text-dim">{m.id}</p>
        </div>
        <button type="button" data-testid="model-detail-close" aria-label="Close the details" onClick={() => select(null)} className="icon-btn size-7">×</button>
      </div>
      <div className="mt-3.5 flex items-center gap-2.5">
        <UseButton model={m} primary />
        <Star id={m.id} name={m.name} wide />
      </div>
      {m.description && (
        <p className="mt-3 whitespace-pre-wrap break-words text-sm">
          {description}
          {m.description.length > DESCRIPTION_CHARS && (
            <button type="button" onClick={() => setMore((v) => !v)} className="ml-1 text-link hover:underline">{more ? 'Less' : 'More'}</button>
          )}
        </p>
      )}

      <Section title="Price (USD per 1M tokens)">
        {m.price.varies ? (
          <p className="text-sm">It has no fixed price: what it costs depends on the model it picks.</p>
        ) : (
          <>
            <Line label="Input">{from}{formatPrice(m.price.in)}</Line>
            <Line label="Output">{from}{formatPrice(m.price.out)}</Line>
            {m.price.cacheRead !== null && <Line label="Input from the cache">{formatPrice(m.price.cacheRead)}</Line>}
            {m.price.cacheWrite !== null && <Line label="Writing to the cache">{formatPrice(m.price.cacheWrite)}</Line>}
            {m.price.reasoning !== null && <Line label="Thinking">{formatPrice(m.price.reasoning)}</Line>}
            {m.price.image > 0 && <Line label="Per picture">{formatCost(m.price.image)}</Line>}
            {m.price.webSearch > 0 && <Line label="Per web search">{formatCost(m.price.webSearch)}</Line>}
            {m.price.request > 0 && <Line label="Per request">{formatCost(m.price.request)}</Line>}
            {m.priceAbove && (
              <Line label={`Above ${formatContext(m.priceAbove.minPromptTokens)} prompt tokens:`}>input {formatPrice(m.priceAbove.in)}, output {formatPrice(m.priceAbove.out)}</Line>
            )}
          </>
        )}
        {m.priceNote && <p className="mt-1 text-xs text-muted">{m.priceNote}</p>}
        {m.provider === 'openrouter' && !m.price.varies && <p className="mt-1 text-xs text-muted">&quot;from&quot; is the cheapest provider; what you pay is the cost shown on each reply.</p>}
      </Section>

      <Section title="Typical reply cost">
        <p className="text-xs text-muted">{typicalLabel(stats?.overall ?? null)}</p>
        <p className="text-sm">
          {here === null ? '—' : formatCost(here)} here
          {there !== null && current ? ` · ${formatCost(there)} on ${current.name}` : ''}
        </p>
      </Section>

      <Section title="Speed by provider">
        <Providers model={m} list={endpoints} failed={failed} />
      </Section>

      <Section title="Your use">
        {!used ? (
          <p className="text-sm text-muted">You haven&apos;t used this model yet.</p>
        ) : (
          <>
            <Line label="Replies">{mine.replies}</Line>
            <Line label="Tasks">{mine.runs}</Line>
            <Line label="Spent">{formatCost(mine.costUsd)}</Line>
            <Line label="Median speed">{n.yoursSpeed === null ? '—' : `${formatSpeed(n.yoursSpeed)} tok/s`}</Line>
            <Line label="Median first word">{n.yoursFirstWordMs === null ? '—' : `${formatDelay(n.yoursFirstWordMs)} s`}</Line>
            <Line label="Average cost per reply">{n.yourCostPerReply === null ? '—' : formatCost(n.yourCostPerReply)}</Line>
            <Line label="Average cost per task">{n.yourCostPerRun === null ? '—' : formatCost(n.yourCostPerRun)}</Line>
            {top.length > 0 && <Line label="Served by">{top.map(([name, count]) => `${name} ×${count}`).join(', ')}</Line>}
            <Line label="Last used">{when(mine.lastUsed)}</Line>
          </>
        )}
      </Section>

      <Section title="Can do">
        <Line label="Reads pictures">{yesNo(m.vision)}</Line>
        <Line label="Uses tools">{yesNo(m.tools)}</Line>
        <Line label="Thinks">
          {!m.thinking.supported ? 'no' : m.thinking.mandatory ? `always on${m.thinking.efforts.length ? ` (${m.thinking.efforts.join(', ')})` : ''}` : `yes${m.thinking.efforts.length ? ` (${m.thinking.efforts.join(', ')})` : ''}`}
        </Line>
        <Line label="Context">{formatContext(m.contextWindow)} tokens</Line>
        <Line label="Longest reply">{m.maxOutput ? `${formatContext(m.maxOutput)} tokens` : '—'}</Line>
        <Line label="Knows the world up to">{m.knowledgeCutoff ?? '—'}</Line>
        <Line label="Open weights">{m.openWeights === null ? '—' : yesNo(m.openWeights)}</Line>
        {m.expires && <p className="mt-1 text-xs text-warn">Leaves OpenRouter on {m.expires}</p>}
      </Section>
    </aside>
  )
}
