import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import type { TermInfo } from '@shared/types'
import { useTerminalStore } from '../store/terminalStore'
import { TerminalTab } from './TerminalTab'

function StatusDot({ info }: { info: TermInfo }) {
  const color = info.status === 'running' ? 'bg-text' : info.status === 'exited' && info.exitCode !== 0 ? 'bg-danger' : 'bg-muted'
  return <span aria-label={info.status} className={`size-2 shrink-0 rounded-full ${color}`} />
}

/** The "+" button and its menu: one entry per shell, greyed out when it is not installed. */
function NewTabMenu() {
  const shells = useTerminalStore((s) => s.shells)
  const newTab = useTerminalStore((s) => s.newTab)
  const loadShells = useTerminalStore((s) => s.loadShells)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        data-testid="terminal-new"
        aria-label="New terminal"
        aria-haspopup="menu"
        aria-expanded={open}
        title="New terminal"
        onClick={() => {
          if (!open) void loadShells()
          setOpen((o) => !o)
        }}
        className="icon-btn size-7"
      >
        +
      </button>
      {open && (
        <div role="menu" className="absolute bottom-8 right-0 z-30 w-48 rounded-lg border border-border-strong bg-surface p-1">
          {shells.map((s) => (
            <button
              key={s.kind}
              type="button"
              role="menuitem"
              data-testid={`terminal-new-${s.kind}`}
              disabled={!s.available}
              onClick={() => {
                setOpen(false)
                void newTab(s.kind)
              }}
              className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {s.label}
              {!s.available && ' (not found)'}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The terminal at the bottom of the chat column (Ctrl+`). It stays mounted while hidden, so shells and their screens survive. */
export function TerminalPanel() {
  const open = useTerminalStore((s) => s.open)
  const height = useTerminalStore((s) => s.height)
  const tabs = useTerminalStore((s) => s.tabs)
  const activeId = useTerminalStore((s) => s.activeId)
  const select = useTerminalStore((s) => s.select)
  const closeTab = useTerminalStore((s) => s.closeTab)
  const setOpen = useTerminalStore((s) => s.setOpen)
  const setHeight = useTerminalStore((s) => s.setHeight)

  // Drag the top edge to change the height (kept between 120 px and 70% of the window).
  const startDrag = (e: ReactMouseEvent): void => {
    e.preventDefault()
    const startY = e.clientY
    const startHeight = height
    const onMove = (m: MouseEvent): void => setHeight(startHeight + (startY - m.clientY))
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div data-testid="terminal-panel" className={`${open ? 'flex' : 'hidden'} shrink-0 flex-col border-t border-border bg-bg`} style={{ height }}>
      <div role="separator" aria-orientation="horizontal" title="Drag to resize" onMouseDown={startDrag} className="-mt-0.5 h-1 shrink-0 cursor-row-resize hover:bg-accent/40" />
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <div role="tablist" className="flex min-w-0 flex-1 items-center gap-3 self-stretch overflow-x-auto">
          {tabs.map((t) => (
            <div
              key={t.termId}
              data-testid="terminal-tab"
              data-term-id={t.termId}
              data-kind={t.kind}
              role="tab"
              aria-selected={t.termId === activeId}
              className={`relative flex max-w-[220px] shrink-0 items-center gap-1.5 self-stretch pl-1 text-sm ${t.termId === activeId ? 'text-text after:absolute after:inset-x-1 after:bottom-0 after:h-px after:bg-text' : 'text-muted hover:text-text'}`}
            >
              <StatusDot info={t} />
              <button type="button" onClick={() => select(t.termId)} title={t.command ?? t.title} className="min-w-0 flex-1 truncate py-1 text-left">
                {t.title}
              </button>
              <button type="button" data-testid="terminal-close" aria-label={`Close ${t.title}`} onClick={() => void closeTab(t.termId)} className="icon-btn size-5 shrink-0">
                ×
              </button>
            </div>
          ))}
        </div>
        <NewTabMenu />
        <button type="button" aria-label="Hide terminal" title="Hide terminal (Ctrl+`)" onClick={() => void setOpen(false)} className="icon-btn size-7">
          ⌄
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {tabs.length === 0 && <p className="p-3 text-sm text-muted">No terminal is open. Press + to start one.</p>}
        {tabs.map((t) => <TerminalTab key={t.termId} termId={t.termId} active={t.termId === activeId} visible={open} />)}
      </div>
    </div>
  )
}
