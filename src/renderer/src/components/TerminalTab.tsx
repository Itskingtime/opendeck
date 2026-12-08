import { useEffect, useRef } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useSettingsStore } from '../store/settingsStore'

const darkTheme = { background: '#000000', foreground: '#ffffff', cursor: '#ffffff', selectionBackground: '#0055ff66' }

/**
 * One terminal: its own xterm instance that lives as long as the tab does (hidden with display:none while another tab is in front).
 * What the shell printed before this tab appeared comes from the snapshot of the main process (PLAN §14.6).
 */
export function TerminalTab({ termId, active, visible }: { termId: string; active: boolean; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const shown = useRef(false)
  shown.current = active && visible
  const fontSize = useSettingsStore((s) => s.settings?.terminal.fontSize ?? 14)

  const refit = (): void => {
    const t = term.current
    if (!t || !fit.current || !shown.current) return
    fit.current.fit()
    window.api.term.resize(termId, t.cols, t.rows)
  }

  useEffect(() => {
    const el = host.current
    if (!el) return
    const t = new Terminal({
      fontFamily: '"Cascadia Code", Consolas, monospace', fontSize, cursorBlink: true, scrollback: 10000,
      theme: darkTheme
    })
    const f = new FitAddon()
    t.loadAddon(f)
    t.open(el)
    term.current = t
    fit.current = f
    if (shown.current) f.fit()
    window.api.term.resize(termId, t.cols, t.rows)

    // Data that arrives before the snapshot answers is part of the snapshot, so it is not written twice.
    let ready = false
    const off = window.api.term.onData(({ termId: id, data }) => {
      if (id === termId && ready) t.write(data)
    })
    void window.api.term.snapshot(termId).then((snap) => {
      if (snap) t.write(snap)
      ready = true
    })
    t.onData((d) => window.api.term.input(termId, d))
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      if (e.ctrlKey && e.code === 'Backquote') return false                         // the app toggles the panel
      if (e.ctrlKey && e.key.toLowerCase() === 'c' && t.hasSelection()) {           // copy when something is selected, else Ctrl+C reaches the shell
        void navigator.clipboard.writeText(t.getSelection())
        return false
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'v') return false                     // the paste event feeds xterm
      return true
    })
    const observer = new ResizeObserver(() => refit())
    observer.observe(el)
    return () => {
      observer.disconnect()
      off()
      t.dispose()
      term.current = null
      fit.current = null
    }
    // The xterm instance is made once per tab; size changes are applied by the effects below.
  }, [termId])

  useEffect(() => {
    if (!term.current) return
    term.current.options.fontSize = fontSize
    refit()
  }, [fontSize])

  useEffect(() => {
    if (active && visible) {                                                          // fit when it comes to the front, and take the keyboard
      refit()
      term.current?.focus()
    }
  }, [active, visible])

  return <div ref={host} className={`absolute inset-0 px-2 py-1 ${active ? 'block' : 'hidden'}`} style={{ background: darkTheme.background }} />
}
