import { modelLabel } from '../lib/modelFormat'
import { useChatStore } from '../store/chatStore'
import { useSettingsStore } from '../store/settingsStore'
import { useUiStore } from '../store/uiStore'

/**
 * Native <select> of the models the main process offers (the default model and DeepSeek's own first, then the starred ones),
 * in two groups, each with its price and speed; next to it the button that opens the Models page.
 */
export function ModelPicker() {
  const model = useChatStore((s) => s.chat?.model)
  const setOptions = useChatStore((s) => s.setOptions)
  const models = useSettingsStore((s) => s.models)
  const showModels = useUiStore((s) => s.showModels)
  if (!model) return null
  const options = models.map((m) => ({ id: m.id, direct: m.provider === 'deepseek', label: modelLabel(m) }))
  if (!options.some((o) => o.id === model)) options.unshift({ id: model, direct: !model.includes('/'), label: model })
  const groups = [
    { name: 'DeepSeek (direct)', items: options.filter((o) => o.direct) },
    { name: 'OpenRouter', items: options.filter((o) => !o.direct) }
  ].filter((g) => g.items.length > 0)
  return (
    <>
      <select
        data-testid="model-picker"
        aria-label="Model"
        value={model}
        onChange={(e) => void setOptions({ model: e.target.value })}
        className="select min-w-0 max-w-[380px]"
      >
        {groups.map((g) => (
          <optgroup key={g.name} label={g.name}>
            {g.items.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <button
        type="button"
        data-testid="model-browse"
        title="Browse all models: prices, speed, compare"
        onClick={showModels}
        className="btn-ghost h-[26px] px-2 text-xs"
      >
        Models
      </button>
    </>
  )
}
