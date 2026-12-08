import { useState } from 'react'
import { oneLineError } from '../lib/format'
import { useSettingsStore } from '../store/settingsStore'
import { DotWave } from './DotWave'
import { Chevron, Eyebrow, Rule } from './ui'

/**
 * First start without a key (OD §5.6): the OpenRouter key is pasted here, checked with OpenRouter and saved encrypted.
 * `unreadable`: a saved key that this PC can no longer decrypt. `onDone` hides the screen (also for "Skip for now").
 */
export function SetupScreen({ unreadable, onDone }: { unreadable: boolean; onDone: () => void }) {
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  const submit = async (): Promise<void> => {
    if (checking) return
    setChecking(true)
    setError('')
    try {
      const result = await window.api.keys.set({ name: 'openrouter', key })
      if (!result.ok) {
        setError(result.error)
        return
      }
      setKey('')
      onDone()
      const settings = useSettingsStore.getState()
      await settings.refreshEnv()
      await settings.refreshModels()
    } catch (e) {
      setError(oneLineError(e))
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div data-testid="setup-screen" className="mx-auto w-full max-w-[760px] px-10 py-16">
        <Eyebrow>Welcome to OpenDeck</Eyebrow>
        <h1 className="mb-[18px] mt-2 text-[48px] font-medium leading-[52px] tracking-[-0.01em]">
          Every AI model.<br />One key.
        </h1>
        <Rule />
        <DotWave height={180} />
        <Rule />
        <p className="mt-[18px] text-base leading-7">
          <span className="label-box">Paste your OpenRouter key to start. You pay OpenRouter directly for what you use.</span>
        </p>
        {unreadable && (
          <p data-testid="setup-note" className="mt-3 text-sm text-warn">Your saved OpenRouter key can't be read on this PC. Paste it again.</p>
        )}
        <form
          className="mt-[22px] flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <input
            data-testid="setup-key-input"
            type="password"
            aria-label="OpenRouter key"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            placeholder="sk-or-v1-…"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            className="input h-9 min-w-0 flex-1 font-mono"
          />
          <button type="submit" data-testid="setup-continue" disabled={checking} className="btn-primary h-9">
            {checking ? 'Checking…' : <>Continue <Chevron /></>}
          </button>
          <button type="button" data-testid="setup-skip" onClick={onDone} className="btn h-9">Skip for now</button>
        </form>
        {error && <p data-testid="setup-error" className="mt-2 truncate text-[13px] text-danger">{error}</p>}
        <p className="mt-4 text-xs text-muted">
          Get a key at{' '}
          <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer" className="text-link hover:underline">openrouter.ai/settings/keys</a>
          . The key is stored encrypted on this PC and only sent to OpenRouter. A DeepSeek key is optional: add it later in Settings &gt; Keys.
        </p>
      </div>
    </div>
  )
}
