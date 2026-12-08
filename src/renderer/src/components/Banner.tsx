import { useEffect, useState } from 'react'
import type { ControlStatus } from '@shared/events'

const drag = { WebkitAppRegion: 'drag' } as React.CSSProperties
const noDrag = { WebkitAppRegion: 'no-drag' } as React.CSSProperties

/**
 * The red bar of Take control (route #banner, PLAN §15.5): what the AI is doing right now, the key that stops it, and a STOP button.
 * The window never takes the keyboard focus, but a click on STOP reaches it.
 */
export function Banner() {
  const [status, setStatus] = useState<ControlStatus>({ runId: '', step: 0, text: 'Starting…', hotkey: '', active: true })
  useEffect(() => window.api.control.onStatus(setStatus), [])

  return (
    <div
      style={{
        ...drag, width: '100vw', height: '100vh', background: '#b42318', color: '#ffffff', display: 'flex', alignItems: 'center', gap: 12,
        padding: '0 12px', boxSizing: 'border-box', overflow: 'hidden', fontFamily: '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif', fontSize: 14
      }}
    >
      <span aria-hidden="true">●</span>
      <span data-testid="banner-text" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        DeepSeek is controlling your PC — {status.text}
      </span>
      <span data-testid="banner-hotkey" style={{ opacity: 0.85, fontSize: 12, whiteSpace: 'nowrap' }}>{status.hotkey || 'no stop key'}</span>
      <button
        type="button"
        data-testid="banner-stop"
        onClick={() => void window.api.run.stop(status.runId).catch(() => {})}
        style={{ ...noDrag, background: '#ffffff', color: '#b42318', fontWeight: 700, border: 'none', borderRadius: 6, padding: '5px 16px', cursor: 'pointer' }}
      >
        STOP
      </button>
    </div>
  )
}
