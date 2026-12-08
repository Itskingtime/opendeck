import { globalShortcut } from 'electron'

export interface StopHotkey { accelerator: string; label: string }

const CANDIDATES: StopHotkey[] = [
  { accelerator: 'Control+Alt+Escape', label: 'Ctrl+Alt+Esc' },
  { accelerator: 'Control+Alt+F12', label: 'Ctrl+Alt+F12' }
]

/** The global key that stops computer control (PLAN §15.5): Ctrl+Alt+Esc, or Ctrl+Alt+F12 when another program owns the first. Null when neither is free. */
export function registerStopHotkey(stop: () => void): StopHotkey | null {
  for (const candidate of CANDIDATES) {
    try {
      if (globalShortcut.register(candidate.accelerator, stop)) return candidate
    } catch {
      /* try the next one */
    }
  }
  return null
}

export function unregisterStopHotkey(hotkey: StopHotkey | null): void {
  if (hotkey) globalShortcut.unregister(hotkey.accelerator)
}
