import { useEffect, useState } from 'react'
import type { McpServerStatus } from '@shared/types'
import { oneLineError } from '../lib/format'
import { useUiStore } from '../store/uiStore'
import { Rule } from './ui'

const plural = (n: number): string => `${n} tool${n === 1 ? '' : 's'}`

/** Settings > MCP: one row per server of data\mcp.json (name, state, tools, the error), and the buttons Reload and Open mcp.json. */
export function McpPanel() {
  const showToast = useUiStore((s) => s.showToast)
  const [rows, setRows] = useState<McpServerStatus[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    const refresh = (): void => {
      window.api.mcp.status().then((list) => { if (live) setRows(list) }).catch(() => {})
    }
    refresh()
    const timer = setInterval(refresh, 1000)                     // servers connect in the background
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])

  const reload = async (): Promise<void> => {
    setBusy(true)
    try {
      setRows(await window.api.mcp.reload())
    } catch (e) {
      showToast(oneLineError(e))
    } finally {
      setBusy(false)
    }
  }
  const open = (): void => {
    window.api.mcp.openConfig().catch((e) => showToast(oneLineError(e)))
  }

  return (
    <div>
      <h3 className="mb-2 text-xs text-muted">MCP</h3>
      <Rule className="mb-3" />
      <div className="mb-3 flex gap-2">
        <button type="button" data-testid="mcp-reload" disabled={busy} onClick={() => void reload()} className="btn">
          {busy ? 'Reloading…' : 'Reload'}
        </button>
        <button type="button" onClick={open} className="btn">Open mcp.json</button>
      </div>
      {rows.length === 0 && <p className="text-sm text-muted">No servers are set up. Add them to mcp.json and press Reload.</p>}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {rows.map((r) => (
          <li key={r.name} data-testid="mcp-status-row" data-server={r.name} className="px-3 py-2 text-sm">
            <span className="font-medium">{r.name}</span>
            <span className="text-muted"> · </span>
            <span className={r.state === 'error' ? 'text-danger' : r.state === 'connected' ? 'text-link' : 'text-muted'}>{r.state}</span>
            <span className="text-muted"> · {plural(r.toolCount)}</span>
            {r.error && <div className="mt-0.5 break-words text-xs text-danger">{r.error}</div>}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted">Servers are listed in data\mcp.json in the same form as for Claude Desktop. Their tools are offered to the AI as mcp__server__tool.</p>
    </div>
  )
}
