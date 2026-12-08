import { useEffect, useState } from 'react'
import type { DisplayInfo } from '@shared/types'
import { useSettingsStore } from '../store/settingsStore'

/** Which screen the AI sees and controls. A saved screen that is gone (unplugged) falls back to the primary one. */
export function MonitorPicker({ className = '' }: { className?: string }) {
  const chosen = useSettingsStore((s) => s.settings?.control.displayId ?? null)
  const update = useSettingsStore((s) => s.update)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])

  useEffect(() => {
    let live = true
    void window.api.control.displays().then((list) => { if (live) setDisplays(list) }).catch(() => {})
    return () => { live = false }
  }, [])

  const selected = displays.find((d) => d.id === chosen) ?? displays.find((d) => d.primary) ?? displays[0]
  return (
    <select
      data-testid="monitor-picker"
      aria-label="Screen to control"
      title="The screen the AI sees and controls"
      value={selected?.id ?? ''}
      onChange={(e) => void update({ control: { displayId: Number(e.target.value) } })}
      className={`select text-sm ${className}`}
    >
      {displays.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
    </select>
  )
}
