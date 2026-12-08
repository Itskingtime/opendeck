import { useEffect, useState } from 'react'
import type { ToolCall } from '@shared/types'
import { dsdUrl } from '../lib/attachments'
import { formatMs } from '../lib/format'
import { useChatStore } from '../store/chatStore'
import { usePreviewStore } from '../store/previewStore'
import { useUiStore } from '../store/uiStore'

/** Tools that have a screen of their own (question card, plan, task list), so they get no block. */
export const HIDDEN_TOOLS = new Set(['ask_user', 'set_plan', 'update_tasks'])

function parseArgs(json: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json)
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** A few words that show what the call is about: the path, address, search words or command. */
export function argPreview(json: string): string {
  const args = parseArgs(json)
  if (!args) return ''
  const hit = ['path', 'url', 'query', 'command', 'id', 'action', 'text'].map((k) => args[k]).find((v) => typeof v === 'string')
  return typeof hit === 'string' ? hit.replace(/\s+/g, ' ').slice(0, 60) : ''
}

/** One tool call: collapsed header (name, what it is about, state, time), arguments and result when opened (PLAN §11.1). */
export function ToolBlock({ call }: { call: ToolCall }) {
  const result = useChatStore((s) => s.toolResults[call.id])
  const live = useChatStore((s) => s.liveOutput[call.id])
  const runActive = useChatStore((s) => s.runId !== null)
  const openLightbox = useUiStore((s) => s.openLightbox)
  const showPreview = usePreviewStore((s) => s.show)
  // A call with no result and no reply running was interrupted (for example by closing the app).
  const state: 'running' | 'ok' | 'error' = result ? (result.isError ? 'error' : 'ok') : runActive ? 'running' : 'error'
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (state === 'running' && call.name === 'run_shell') setOpen(true)   // watch a command while it runs
  }, [state, call.name])

  const args = parseArgs(call.argumentsJson)
  const pretty = args ? JSON.stringify(args, null, 2) : call.argumentsJson || '(no arguments yet)'
  const preview = argPreview(call.argumentsJson)
  // A page or a picture that the AI wrote to a file can be looked at in the preview panel (the text comes from the call itself).
  const filePath = typeof args?.path === 'string' ? args.path : ''
  const pageKind = call.name === 'write_file' && typeof args?.content === 'string' ? (/\.svg$/i.test(filePath) ? 'svg' : /\.html?$/i.test(filePath) ? 'html' : null) : null

  return (
    <div data-testid="tool-block" data-tool={call.name} data-state={state} className="my-2 overflow-hidden rounded-sm border border-border text-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-surface">
        <span className="badge shrink-0">Tool</span>
        <span className="shrink-0 font-mono text-xs font-medium">{call.name}</span>
        {preview && <span className="min-w-0 flex-1 truncate text-muted">{preview}</span>}
        {!preview && <span className="flex-1" />}
        {state === 'running' && <span className="size-3 shrink-0 animate-spin rounded-full border-2 border-muted border-t-transparent" aria-label="running" />}
        {state === 'ok' && <span className="shrink-0 text-link" aria-label="done">✓</span>}
        {state === 'error' && <span className="shrink-0 text-danger" aria-label="failed">✗</span>}
        {result && <span className="shrink-0 text-xs text-muted">{formatMs(result.durationMs)}</span>}
      </button>
      {pageKind && state === 'ok' && (
        <div className="flex justify-end px-3 pb-1.5">
          <button type="button" data-testid="open-preview" onClick={() => showPreview({ kind: pageKind, code: String(args!.content), language: pageKind })} className="btn-ghost h-[26px] px-2 text-xs">
            Open preview
          </button>
        </div>
      )}
      {open && (
        <div className="border-t border-border px-3 py-2 text-xs">
          <div className="mb-1 text-muted">Arguments</div>
          <pre className="mb-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-bg p-2 font-mono">{pretty}</pre>
          <div className="mb-1 text-muted">Result</div>
          <pre className="max-h-[400px] overflow-auto whitespace-pre-wrap break-words rounded bg-bg p-2 font-mono">
            {result ? result.content : (live ?? (state === 'running' ? '(running…)' : '(no result: interrupted)'))}
          </pre>
          {result && result.images.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {result.images.map((img) => (
                <img key={img.id} src={dsdUrl(img.thumbPath)} alt={img.origName} onClick={() => openLightbox(img)} className="max-h-24 cursor-zoom-in rounded border border-border" />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
