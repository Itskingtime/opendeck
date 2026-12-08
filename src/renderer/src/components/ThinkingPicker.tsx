import type { ThinkingLevel } from '@shared/types'
import { useChatStore } from '../store/chatStore'
import { useSettingsStore } from '../store/settingsStore'

const LEVELS: { value: ThinkingLevel; label: string }[] = [
  { value: 'off', label: 'Thinking: off' },
  { value: 'low', label: 'Thinking: low' },
  { value: 'high', label: 'Thinking: high' },
  { value: 'max', label: 'Thinking: max' }
]
const CLASS = 'select min-w-0 disabled:opacity-60'

/** The four levels. A model that cannot think disables the box; one that always thinks cannot be set to off (OR §10.2). */
export function ThinkingPicker() {
  const model = useChatStore((s) => s.chat?.model)
  const thinking = useChatStore((s) => s.chat?.thinking)
  const setOptions = useChatStore((s) => s.setOptions)
  const caps = useSettingsStore((s) => s.models.find((m) => m.id === model)?.thinking)   // unknown model: every level
  if (!thinking) return null
  if (caps && !caps.supported) {
    return (
      <select data-testid="thinking-picker" aria-label="Thinking level" value="" disabled onChange={() => {}} className={CLASS}>
        <option value="">Thinking: not available</option>
      </select>
    )
  }
  return (
    <select
      data-testid="thinking-picker"
      aria-label="Thinking level"
      value={thinking}
      onChange={(e) => void setOptions({ thinking: e.target.value as ThinkingLevel })}
      className={CLASS}
    >
      {LEVELS.map((l) => {
        const alwaysOn = l.value === 'off' && caps?.mandatory
        return (
          <option key={l.value} value={l.value} disabled={alwaysOn}>
            {alwaysOn ? 'Thinking: off (this model always thinks)' : l.label}
          </option>
        )
      })}
    </select>
  )
}
