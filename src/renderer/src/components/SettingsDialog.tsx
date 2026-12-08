import { useEffect, useState, type ReactNode } from 'react'
import { modelLabel } from '../lib/modelFormat'
import { useSettingsStore } from '../store/settingsStore'
import { useTerminalStore } from '../store/terminalStore'
import { useUiStore, type SettingsTab } from '../store/uiStore'
import { KeysPanel } from './KeysPanel'
import { McpPanel } from './McpPanel'
import { Rule } from './ui'
import { MonitorPicker } from './MonitorPicker'

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'agent', label: 'Agent' },
  { id: 'images', label: 'Images' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'control', label: 'Control' },
  { id: 'context', label: 'Context & cost' },
  { id: 'mcp', label: 'MCP' },
  { id: 'key', label: 'Keys' }
]

const PERIODS = [['peak', 'Peak'], ['offPeak', 'Off-peak']] as const
const PRICE_FIELDS = [['hit', 'Cache hit'], ['miss', 'Cache miss'], ['out', 'Output']] as const

/** One price (USD per million tokens), saved when you leave the box or press Enter. */
function PriceInput({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = (): void => {
    const n = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(n) || n < 0) {
      setDraft(String(value))
      return
    }
    if (n !== value) onCommit(n)
  }
  return (
    <input
      type="number"
      aria-label={label}
      min={0}
      step="any"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
      className="input h-[26px] w-[72px] px-2 text-right text-sm"
    />
  )
}

/** A number that is saved when you leave the box or press Enter, and kept between min and max (whole numbers unless `decimals` is set). */
function NumberRow({ label, value, min, max, decimals = 0, onCommit }: { label: string; value: number; min: number; max: number; decimals?: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  const commit = (): void => {
    const factor = 10 ** decimals
    const n = Math.min(max, Math.max(min, Math.round(Number(draft) * factor) / factor))
    if (!Number.isFinite(n) || draft.trim() === '') {
      setDraft(String(value))
      return
    }
    setDraft(String(n))
    if (n !== value) onCommit(n)
  }
  return (
    <Row label={label}>
      <input
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step={decimals ? 10 ** -decimals : 1}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
        className="input w-24 text-right text-sm"
      />
    </Row>
  )
}

/** A line of text that is saved when you leave the box or press Enter. */
function TextRow({ label, value, placeholder, testId, onCommit }: { label: string; value: string; placeholder?: string; testId?: string; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = (): void => {
    if (draft !== value) onCommit(draft.trim())
  }
  return (
    <Row label={label}>
      <input
        type="text"
        data-testid={testId}
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
        className="input w-60 text-sm"
      />
    </Row>
  )
}

/** A folder field: type a path or press Choose… (saved when you leave the box, press Enter or choose). */
function FolderRow({ label, value, onCommit }: { label: string; value: string; onCommit: (folder: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = (): void => {
    if (draft !== value) onCommit(draft.trim())
  }
  const choose = async (): Promise<void> => {
    const folder = await window.api.app.pickFolder().catch(() => null)
    if (folder) onCommit(folder)
  }
  return (
    <Row label={label}>
      <span className="flex items-center gap-2">
        <input
          type="text"
          aria-label={label}
          value={draft}
          placeholder="Your home folder"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
          className="input w-36 text-sm"
        />
        <button type="button" onClick={() => void choose()} className="btn">Choose…</button>
      </span>
    </Row>
  )
}

/** A longer text, saved when you leave the box. */
function TextAreaRow({ label, value, onCommit }: { label: string; value: string; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="border-b border-border py-3 text-sm">
      <label htmlFor="settings-system-prompt" className="mb-1 block text-muted">{label}</label>
      <textarea
        id="settings-system-prompt"
        rows={4}
        value={draft}
        placeholder="For example: Always answer briefly."
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { if (draft !== value) onCommit(draft) }}
        className="input block h-auto w-full resize-y py-1.5 text-sm"
      />
    </div>
  )
}

function CheckRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Row label={label}>
      <input type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-accent" />
    </Row>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border py-3 text-sm">
      <span className="text-muted">{label}</span>
      <span className="min-w-0 truncate text-right">{children}</span>
    </div>
  )
}

/** The small title of a section, with its rule. */
function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <>
      <h3 className="mb-2 text-xs text-muted">{children}</h3>
      <Rule />
    </>
  )
}

/** Settings. Changes save at once. */
export function SettingsDialog() {
  const open = useUiStore((s) => s.settingsOpen)
  const tab = useUiStore((s) => s.settingsTab)
  const setTab = useUiStore((s) => s.setSettingsTab)
  const close = useUiStore((s) => s.closeSettings)
  const settings = useSettingsStore((s) => s.settings)
  const env = useSettingsStore((s) => s.env)
  const models = useSettingsStore((s) => s.models)
  const update = useSettingsStore((s) => s.update)
  const shells = useTerminalStore((s) => s.shells)
  const loadShells = useTerminalStore((s) => s.loadShells)
  useEffect(() => {
    if (open && tab === 'terminal') void loadShells()          // which shells are installed
  }, [open, tab, loadShells])
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div data-testid="settings-dialog" role="dialog" aria-label="Settings" className="flex h-[540px] max-h-[90vh] w-[640px] max-w-[92vw] overflow-hidden rounded-xl border border-border-strong bg-bg">
        <nav className="flex w-40 shrink-0 flex-col gap-1 border-r border-border bg-bg p-3">
          <h2 className="px-2 pb-2 text-sm font-medium">Settings</h2>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`relative rounded-sm px-2.5 py-1.5 text-left text-sm ${tab === t.id ? 'bg-surface text-text before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-0.5 before:bg-text' : 'text-muted hover:bg-[#0a0a0a] hover:text-text'}`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <section className="relative flex-1 overflow-y-auto p-5">
          <button type="button" aria-label="Close settings" onClick={close} className="icon-btn absolute right-3 top-3 size-7">
            ✕
          </button>
          {tab === 'general' && (
            <div>
              <SectionTitle>General</SectionTitle>
              {settings && (
                <>
                  <Row label="Default model">
                    <select
                      aria-label="Default model"
                      value={settings.defaultModel}
                      onChange={(e) => void update({ defaultModel: e.target.value })}
                      className="select max-w-56 text-sm"
                    >
                      <option value="">OpenDeck's default</option>
                      {models.map((m) => <option key={m.id} value={m.id}>{modelLabel(m)}</option>)}
                    </select>
                  </Row>
                  <Row label="Default thinking">
                    <select
                      aria-label="Default thinking"
                      value={settings.defaultThinking}
                      onChange={(e) => void update({ defaultThinking: e.target.value as 'off' | 'low' | 'high' | 'max' })}
                      className="select text-sm"
                    >
                      <option value="off">Off</option>
                      <option value="low">Low</option>
                      <option value="high">High</option>
                      <option value="max">Max</option>
                    </select>
                  </Row>
                  <Row label="Temperature (used only when thinking is off)">
                    <span className="flex items-center gap-2">
                      <input
                        type="range"
                        aria-label="Temperature"
                        min={0}
                        max={2}
                        step={0.1}
                        value={settings.temperature}
                        onChange={(e) => void update({ temperature: Number(e.target.value) })}
                        className="w-28 accent-accent"
                      />
                      <span className="w-8 text-right tabular-nums">{settings.temperature.toFixed(1)}</span>
                    </span>
                  </Row>
                  <NumberRow label="Longest reply in tokens (0 = the API's default)" value={settings.maxOutputTokens} min={0} max={1_000_000} onCommit={(n) => void update({ maxOutputTokens: n })} />
                  <FolderRow label="Default working folder" value={settings.defaultWorkingFolder} onCommit={(folder) => void update({ defaultWorkingFolder: folder })} />
                  <TextAreaRow label="Instructions added to every chat" value={settings.systemPrompt} onCommit={(text) => void update({ systemPrompt: text })} />
                </>
              )}
            </div>
          )}
          {tab === 'agent' && settings && (
            <div>
              <SectionTitle>Agent</SectionTitle>
              <CheckRow label="Ask questions before big tasks" checked={settings.agent.askBeforeBigTasks} onChange={(on) => void update({ agent: { askBeforeBigTasks: on } })} />
              <CheckRow label="Review the plan before it starts" checked={settings.agent.reviewPlanFirst} onChange={(on) => void update({ agent: { reviewPlanFirst: on } })} />
              <NumberRow label="Most steps per task (1 to 500)" value={settings.agent.maxSteps} min={1} max={500} onCommit={(n) => void update({ agent: { maxSteps: n } })} />
              <Row label="Web search">
                <select
                  aria-label="Web search"
                  value={settings.web.searchProvider}
                  onChange={(e) => void update({ web: { searchProvider: e.target.value as 'openrouter' | 'deepseek' | 'duckduckgo' } })}
                  className="select text-sm"
                >
                  <option value="openrouter">OpenRouter search (about $0.007 a search)</option>
                  <option value="deepseek">DeepSeek Search (needs a DeepSeek key)</option>
                  <option value="duckduckgo">DuckDuckGo only (free, often refused)</option>
                </select>
              </Row>
              {settings.web.searchProvider === 'openrouter' && (
                <TextRow testId="search-model" label="Model that runs the search" value={settings.web.openrouterSearchModel} onCommit={(text) => void update({ web: { openrouterSearchModel: text } })} />
              )}
              {settings.web.searchProvider === 'deepseek' && (                   // OpenRouter reports its own price
                <NumberRow label="Search price per 1,000 searches (USD)" value={settings.web.searchPricePer1k} min={0} max={100} decimals={2} onCommit={(n) => void update({ web: { searchPricePer1k: n } })} />
              )}
              <p className="mt-3 text-xs text-muted">With "ask questions" on, the AI asks a few short questions before a big or vague task. With "review the plan" on, you see the plan and press Start.</p>
            </div>
          )}
          {tab === 'images' && settings && (
            <div>
              <SectionTitle>Images</SectionTitle>
              <NumberRow label="Longest side sent to the model (px)" value={settings.images.maxLongSide} min={256} max={8192} onCommit={(n) => void update({ images: { maxLongSide: n } })} />
              <NumberRow label="JPEG quality (30 to 100)" value={settings.images.jpegQuality} min={30} max={100} onCommit={(n) => void update({ images: { jpegQuality: n } })} />
              <NumberRow label="Most images per message" value={settings.images.maxPerMessage} min={1} max={50} onCommit={(n) => void update({ images: { maxPerMessage: n } })} />
              <NumberRow label="Largest image (MB)" value={settings.images.maxFileMB} min={1} max={100} onCommit={(n) => void update({ images: { maxFileMB: n } })} />
              <p className="mt-3 text-xs text-muted">The original of every picture is kept; only the smaller copy is sent to the model.</p>
            </div>
          )}
          {tab === 'terminal' && settings && (
            <div>
              <SectionTitle>Terminal</SectionTitle>
              <Row label="Shell for new tabs">
                <select
                  aria-label="Shell for new tabs"
                  value={settings.terminal.defaultShell}
                  onChange={(e) => void update({ terminal: { defaultShell: e.target.value as 'powershell' | 'cmd' | 'gitbash' } })}
                  className="select text-sm"
                >
                  {shells.map((s) => (
                    <option key={s.kind} value={s.kind} disabled={!s.available}>{s.label}{s.available ? '' : ' (not found)'}</option>
                  ))}
                </select>
              </Row>
              <NumberRow label="Font size (8 to 32)" value={settings.terminal.fontSize} min={8} max={32} onCommit={(n) => void update({ terminal: { fontSize: n } })} />
              <TextRow
                label="Git Bash path"
                value={settings.terminal.gitBashPath}
                placeholder="C:\Program Files\Git\bin\bash.exe"
                onCommit={(text) => void update({ terminal: { gitBashPath: text } }).then(loadShells)}
              />
              <p className="mt-3 text-xs text-muted">Leave the Git Bash path empty to find it by itself. Ctrl+` shows or hides the terminal. The AI&apos;s commands run in their own tabs here, so you can watch them.</p>
            </div>
          )}
          {tab === 'control' && settings && (
            <div>
              <SectionTitle>Control</SectionTitle>
              <Row label="Screen the AI controls"><MonitorPicker /></Row>
              <Row label="Coordinates the AI sends">
                <select
                  aria-label="Coordinates the AI sends"
                  value={settings.control.coordMode}
                  onChange={(e) => void update({ control: { coordMode: e.target.value as 'pixels' | 'norm1000' } })}
                  className="select text-sm"
                >
                  <option value="pixels">Pixels of the screenshot</option>
                  <option value="norm1000">Numbers from 0 to 1000</option>
                </select>
              </Row>
              <NumberRow label="Pause after each action (ms)" value={settings.control.actionDelayMs} min={0} max={5000} onCommit={(n) => void update({ control: { actionDelayMs: n } })} />
              <NumberRow label="Screenshots kept in the conversation" value={settings.control.keepScreenshots} min={1} max={10} onCommit={(n) => void update({ control: { keepScreenshots: n } })} />
              <CheckRow label="Minimize this app while the AI works" checked={settings.control.minimizeMainWindow} onChange={(on) => void update({ control: { minimizeMainWindow: on } })} />
              <p className="mt-3 text-xs text-muted">Older screenshots are replaced by a short note to save space. Ctrl+Alt+Esc or the red STOP bar ends a control run at once.</p>
            </div>
          )}
          {tab === 'context' && settings && (
            <div>
              <SectionTitle>Context &amp; cost</SectionTitle>
              <NumberRow label="Summarize older messages at (% of the limit)" value={Math.round(settings.context.summarizeAtFraction * 100)} min={10} max={95} onCommit={(n) => void update({ context: { summarizeAtFraction: n / 100 } })} />
              <NumberRow label="Context limit in tokens (0 = the model's limit)" value={settings.context.maxContextTokens} min={0} max={10_000_000} onCommit={(n) => void update({ context: { maxContextTokens: n } })} />
              <h4 className="mb-2 mt-5 text-xs text-muted">Prices (USD per million tokens)</h4>
              <Rule />
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="py-1 font-normal">Model</th>
                    <th className="font-normal" />
                    {PRICE_FIELDS.map(([, name]) => <th key={name} className="text-right font-normal">{name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(settings.pricing).flatMap(([model, price]) =>
                    PERIODS.map(([period, periodName], i) => (
                      <tr key={`${model}-${period}`}>
                        <td className="max-w-[110px] truncate pr-2 text-xs" title={model}>{i === 0 ? model : ''}</td>
                        <td className="pr-2 text-xs text-muted">{periodName}</td>
                        {PRICE_FIELDS.map(([field, name]) => (
                          <td key={field} className="py-0.5 text-right">
                            <PriceInput
                              label={`${model} ${periodName} ${name}`}
                              value={price[period][field]}
                              onCommit={(n) => void update({ pricing: { [model]: { [period]: { [field]: n } } } })}
                            />
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <p className="mt-3 text-xs text-muted">Peak hours are weekdays 01:00 to 04:00 and 06:00 to 10:00 UTC. These prices are used when the API does not report a cost itself.</p>
            </div>
          )}
          {tab === 'mcp' && <McpPanel />}
          {tab === 'key' && (
            <div>
              <SectionTitle>Keys</SectionTitle>
              <KeysPanel>
                <Row label="Default model">{env?.defaultModel ?? '…'}</Row>
                <Row label="DeepSeek models">{env ? `${env.model}, ${env.reasonerModel}` : '…'}</Row>
                <Row label="DeepSeek base URL">{env?.baseUrl ?? '…'}</Row>
                <Row label="OpenRouter base URL">{env?.openrouterBaseUrl ?? '…'}</Row>
              </KeysPanel>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
