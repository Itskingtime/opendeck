import { useEffect, useState } from 'react'
import type { ActivityEntry } from '@shared/types'
import { formatMs, oneLineError } from '../lib/format'
import { useUiStore } from '../store/uiStore'

function shortArgs(json: string): string {
  try {
    const v = JSON.parse(json) as Record<string, unknown>
    const hit = ['path', 'url', 'query', 'command', 'id'].map((k) => v[k]).find((x) => typeof x === 'string')
    if (typeof hit === 'string') return hit.replace(/\s+/g, ' ').slice(0, 80)
  } catch {
    // not JSON: show the start of the text
  }
  return json.replace(/\s+/g, ' ').slice(0, 80)
}

/** Every tool call the AI made, newest first (the last 200). */
export function ActivityLogDialog() {
  const open = useUiStore((s) => s.activityOpen)
  const close = useUiStore((s) => s.closeActivity)
  const [rows, setRows] = useState<ActivityEntry[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setRows(null)
    setError('')
    window.api.activity.list(200).then(setRows, (e) => setError(oneLineError(e)))
  }, [open])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div data-testid="activity-dialog" role="dialog" aria-label="Activity log" className="flex h-[70vh] w-[860px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-border-strong bg-bg">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-medium">Activity log</h2>
          <button type="button" aria-label="Close" onClick={close} className="icon-btn size-7">✕</button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {error && <p className="p-4 text-sm text-danger">{error}</p>}
          {rows && rows.length === 0 && <p className="p-6 text-center text-sm text-muted">Nothing yet. Tool calls the AI makes are listed here.</p>}
          {rows && rows.length > 0 && (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-bg text-muted">
                <tr>
                  <th className="border-b border-border px-3 py-2 font-medium">Time</th>
                  <th className="border-b border-border px-3 py-2 font-medium">Tool</th>
                  <th className="border-b border-border px-3 py-2 font-medium">What</th>
                  <th className="border-b border-border px-3 py-2 font-medium">Result</th>
                  <th className="border-b border-border px-3 py-2 text-right font-medium">Took</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.ts}-${i}`} className="border-t border-border">
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{new Date(r.ts).toLocaleString()}</td>
                    <td className="px-3 py-1.5 font-medium">{r.tool}</td>
                    <td className="max-w-[280px] truncate px-3 py-1.5 text-muted" title={r.args}>{shortArgs(r.args)}</td>
                    <td className={`px-3 py-1.5 ${r.ok ? 'text-link' : 'text-danger'}`}>{r.ok ? 'ok' : 'error'}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-muted">{formatMs(r.durationMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
