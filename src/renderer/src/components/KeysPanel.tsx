import { useEffect, useState, type ReactNode } from 'react'
import type { CreditsInfo, KeyName, KeySource, KeysStatus } from '@shared/types'
import { oneLineError } from '../lib/format'
import { formatCreditsLine } from '../lib/modelFormat'
import { useSettingsStore } from '../store/settingsStore'
import { useUiStore } from '../store/uiStore'

const KEYS: { name: KeyName; label: string; title: string; placeholder: string }[] = [
  { name: 'openrouter', label: 'OpenRouter', title: 'OpenRouter', placeholder: 'sk-or-v1-…' },
  { name: 'deepseek', label: 'DeepSeek', title: "DeepSeek (optional): for DeepSeek's own models and DeepSeek Search", placeholder: 'sk-…' }
]
const SOURCE_TEXT: Record<KeySource, string> = { saved: 'Saved on this PC', env: 'From .env (running from source)', none: '' }

/** One provider's key: where it comes from, a box for a new one, and Remove for a saved one. The key itself is never shown. */
function KeyRow({ name, label, title, placeholder, source, onChanged }: (typeof KEYS)[number] & { source: KeySource | null; onChanged: (s: KeysStatus) => void }) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const askConfirm = useUiStore((s) => s.askConfirm)

  const save = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await window.api.keys.set({ name, key: draft })
      if (!result.ok) {
        setError(result.error)
        return
      }
      setDraft('')
      onChanged(result.status)
    } catch (e) {
      setError(oneLineError(e))
    } finally {
      setBusy(false)
    }
  }
  const remove = (): void =>
    askConfirm({
      message: `Remove the saved ${label} key from this PC?`,
      confirmLabel: 'Remove',
      onConfirm: () => void window.api.keys.remove(name).then(onChanged, (e) => setError(oneLineError(e)))
    })

  return (
    <div className="border-b border-border py-3 text-sm">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-muted">{title}</span>
        <span className="flex shrink-0 items-baseline gap-2">
          <span data-testid={`key-source-${name}`} className="text-xs text-dim">{source ? SOURCE_TEXT[source] : ''}</span>
          <span data-testid={`key-status-${name}`}>{source ? (source === 'none' ? 'Missing' : 'Set') : '…'}</span>
        </span>
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <input
          data-testid={`key-input-${name}`}
          type="password"
          aria-label={`${label} key`}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="input min-w-0 flex-1 font-mono text-sm"
        />
        <button type="submit" data-testid={`key-save-${name}`} disabled={busy} className="btn-primary h-8">Save</button>
        {source === 'saved' && <button type="button" data-testid={`key-remove-${name}`} onClick={remove} className="btn h-8">Remove</button>}
      </form>
      {error && <p data-testid={`key-error-${name}`} className="mt-1 text-[13px] text-danger">{error}</p>}
    </div>
  )
}

/** Settings > Keys (OD §5.7). `children` are the model and address lines that come from .env. */
export function KeysPanel({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<KeysStatus | null>(null)
  const [credits, setCredits] = useState<CreditsInfo | null>(null)
  const [reloaded, setReloaded] = useState(false)

  const loadCredits = (): void => void window.api.account.credits().then(setCredits, () => setCredits(null))   // what is left on both accounts
  useEffect(() => {
    void window.api.keys.status().then(setStatus, () => setStatus(null))
    loadCredits()
  }, [])

  /** A key was saved or removed: the rest of the app has to know too. */
  const changed = (next: KeysStatus): void => {
    setStatus(next)
    setCredits(null)
    loadCredits()
    const settings = useSettingsStore.getState()
    void settings.refreshEnv().then(() => settings.refreshModels())
  }
  const reload = async (): Promise<void> => {
    await useSettingsStore.getState().reloadEnv()
    setStatus(await window.api.keys.status())
    setReloaded(true)
    setTimeout(() => setReloaded(false), 2000)
    loadCredits()
  }

  return (
    <>
      {KEYS.map((k) => <KeyRow key={k.name} {...k} source={status ? status[k.name] : null} onChanged={changed} />)}
      <p className="mt-3 text-sm text-muted">{credits ? formatCreditsLine(credits) : 'Credits: …'}</p>
      <p className="mb-2 mt-2 text-xs text-muted">Keys are stored encrypted with your Windows account and only sent to their own provider.</p>
      {children}
      {status?.fromSource && (
        <div className="mt-4 flex items-center gap-3">
          <button type="button" data-testid="env-reload" onClick={() => void reload()} className="btn">
            Reload .env
          </button>
          {reloaded && <span className="text-sm text-muted">Reloaded</span>}
        </div>
      )}
    </>
  )
}
