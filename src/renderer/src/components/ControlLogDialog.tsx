import { useEffect, useState } from 'react'
import type { ControlLogEntry, ImageRef } from '@shared/types'
import { dsdUrl } from '../lib/attachments'
import { oneLineError } from '../lib/format'
import { useUiStore } from '../store/uiStore'

/** What the picture viewer needs to show a step's screenshot (these files are not chat images, so most fields are empty). */
const asImage = (e: ControlLogEntry): ImageRef => ({
  id: `step-${e.step}`, ownerId: '', origName: `Step ${e.step}`, mime: 'image/jpeg', width: 0, height: 0, bytes: 0,
  origPath: e.screenshot, sendPath: e.screenshot, thumbPath: e.screenshot
})

function describe(e: ControlLogEntry): string {
  try {
    const a = JSON.parse(e.args) as { action?: string; x?: number; y?: number; to_x?: number; to_y?: number; text?: string; direction?: string }
    const parts: string[] = [a.action ?? e.action]
    if (a.x !== undefined) parts.push(`(${a.x}, ${a.y})`)
    if (a.to_x !== undefined) parts.push(`to (${a.to_x}, ${a.to_y})`)
    if (a.text) parts.push(`"${a.text.length > 60 ? `${a.text.slice(0, 60)}…` : a.text}"`)
    if (a.direction) parts.push(a.direction)
    return parts.join(' ')
  } catch {
    return e.action
  }
}

/** Every step of a Take control run: what was done, where on the screen, and the screenshot that came back (PLAN §15.6). */
export function ControlLogDialog() {
  const runId = useUiStore((s) => s.controlLogRunId)
  const close = useUiStore((s) => s.closeControlLog)
  const openLightbox = useUiStore((s) => s.openLightbox)
  const [entries, setEntries] = useState<ControlLogEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setEntries(null)
    setError(null)
    if (!runId) return
    let live = true
    window.api.control.log(runId).then((list) => { if (live) setEntries(list) }).catch((e) => { if (live) setError(oneLineError(e)) })
    return () => { live = false }
  }, [runId])

  if (!runId) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div data-testid="control-log-dialog" role="dialog" aria-label="Control log" className="flex max-h-[85vh] w-[760px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-border-strong bg-bg">
        <div className="flex items-center border-b border-border px-4 py-2.5">
          <h2 className="flex-1 text-sm font-medium">What the AI did on your screen</h2>
          <button type="button" aria-label="Close" onClick={close} className="icon-btn size-7">✕</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {error && <p className="p-3 text-sm text-danger">{error}</p>}
          {!error && entries === null && <p className="p-3 text-sm text-muted">Loading…</p>}
          {entries?.length === 0 && <p className="p-3 text-sm text-muted">Nothing was done on the screen in this run.</p>}
          <ol className="space-y-3">
            {entries?.map((e) => (
              <li key={e.step} data-testid="control-log-step" className="flex gap-3 rounded-lg border border-border bg-surface p-2">
                {e.screenshot ? (
                  <img data-testid="control-log-image" src={dsdUrl(e.screenshot)} alt={`Screenshot of step ${e.step}`} onClick={() => openLightbox(asImage(e))} className="h-24 w-40 shrink-0 cursor-zoom-in rounded border border-border object-cover" />
                ) : (
                  <div className="flex h-24 w-40 shrink-0 items-center justify-center rounded border border-border text-xs text-muted">no screenshot</div>
                )}
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-medium">Step {e.step}: {describe(e)}</div>
                  <div className="text-xs text-muted">
                    {new Date(e.ts).toLocaleTimeString()}
                    {e.physical && ` · screen position ${e.physical.x}, ${e.physical.y}`}
                  </div>
                  {!e.ok && <div className="mt-1 text-xs text-danger">{e.error ?? 'It did not work.'}</div>}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}
