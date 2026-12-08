import { useEffect } from 'react'
import type { CatalogModel } from '@shared/types'
import { formatCost } from '../lib/format'
import { bestCells, formatContext, formatDelay, formatPrice, formatSpeed, numbersFor, type ModelNumbers } from '../lib/modelFormat'
import { useModelStore } from '../store/modelStore'
import { Icon } from './ModelDetail'

interface Cell { m: CatalogModel; n: ModelNumbers }
interface NumberRow { label: string; value: (c: Cell) => number | null; show: (v: number) => string; better: 'low' | 'high' }

// One row per number: the best cell (lowest price, cost and delay; highest speed, uptime and context) is marked.
const ROWS: NumberRow[] = [
  { label: 'Input $/1M', value: (c) => c.m.price.in, show: formatPrice, better: 'low' },
  { label: 'Output $/1M', value: (c) => c.m.price.out, show: formatPrice, better: 'low' },
  { label: 'Cache read $/1M', value: (c) => c.m.price.cacheRead, show: formatPrice, better: 'low' },
  { label: 'Typical reply cost', value: (c) => c.n.typical, show: formatCost, better: 'low' },
  { label: 'Speed (OpenRouter) tok/s', value: (c) => c.n.openrouterSpeed, show: formatSpeed, better: 'high' },
  { label: 'First word (OpenRouter) s', value: (c) => c.n.firstWordMs, show: formatDelay, better: 'low' },
  { label: 'Up today', value: (c) => c.n.uptimeToday, show: (v) => `${v.toFixed(1)}%`, better: 'high' },
  { label: 'Your median speed tok/s', value: (c) => c.n.yoursSpeed, show: formatSpeed, better: 'high' },
  { label: 'Your cost per reply', value: (c) => c.n.yourCostPerReply, show: formatCost, better: 'low' },
  { label: 'Your cost per task', value: (c) => c.n.yourCostPerRun, show: formatCost, better: 'low' },
  { label: 'Context', value: (c) => (c.m.contextWindow > 0 ? c.m.contextWindow : null), show: formatContext, better: 'high' },
  { label: 'Longest reply', value: (c) => c.m.maxOutput, show: formatContext, better: 'high' }
]

/** The ticked models (2 or 3) side by side (OR §10.3). */
export function ModelCompare() {
  const ids = useModelStore((s) => s.compare)
  const catalog = useModelStore((s) => s.catalog)
  const endpoints = useModelStore((s) => s.endpoints)
  const stats = useModelStore((s) => s.stats)
  const requestEndpoints = useModelStore((s) => s.requestEndpoints)
  const setShowCompare = useModelStore((s) => s.setShowCompare)
  useEffect(() => { for (const id of ids) requestEndpoints(id, true) }, [ids, requestEndpoints])

  const cells: Cell[] = ids.flatMap((id) => {
    const m = catalog?.models.find((x) => x.id === id)
    return m ? [{ m, n: numbersFor(m, endpoints[id], stats) }] : []
  })
  const td = 'border-t border-border bg-surface px-3.5 py-2 text-right'
  const head = 'whitespace-nowrap border-t border-border bg-bg py-2 pl-3 pr-3.5 text-left text-xs font-medium text-muted'
  return (
    <div className="min-h-0 flex-1 overflow-auto px-8 pb-4">
      <button type="button" onClick={() => setShowCompare(false)} className="btn-ghost mb-3 h-[26px] px-2 text-xs">← Back to the list</button>
      {/* one surface column per model, 1 px apart */}
      <table data-testid="model-compare" className="border-separate border-spacing-x-px border-spacing-y-0 bg-border">
        <thead>
          <tr>
            <th className="bg-bg" />
            {cells.map(({ m }) => (
              <th key={m.id} data-testid="compare-col" className="min-w-52 bg-surface px-3.5 py-3 text-left align-bottom">
                <div className="text-sm font-medium"><span className="label-box">{m.name}</span></div>
                <div className="mt-1 break-all font-mono text-xs font-normal text-dim">{m.id}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => {
            const best = bestCells(cells.map(row.value), row.better)
            return (
              <tr key={row.label}>
                <th scope="row" className={head}>{row.label}</th>
                {cells.map((c, i) => {
                  const v = row.value(c)
                  return (
                    <td key={c.m.id} data-best={best[i] ? 'true' : undefined} className={`${td} ${best[i] ? 'font-medium text-text' : 'text-muted'}`}>
                      <span className="font-mono text-[13px]">{v === null ? '—' : row.show(v)}</span>
                      {best[i] && <span className="badge ml-2">Best</span>}
                    </td>
                  )
                })}
              </tr>
            )
          })}
          {([['Reads pictures', 'images', (m: CatalogModel) => m.vision], ['Uses tools', 'tools', (m: CatalogModel) => m.tools], ['Thinks', 'thinking', (m: CatalogModel) => m.thinking.supported]] as const).map(([label, icon, can]) => (
            <tr key={label}>
              <th scope="row" className={head}>{label}</th>
              {cells.map(({ m }) => (
                <td key={m.id} className={`${td} text-sm`}>
                  <span className="inline-flex items-center justify-end gap-1.5">{can(m) && <Icon kind={icon} />}{can(m) ? 'yes' : 'no'}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
