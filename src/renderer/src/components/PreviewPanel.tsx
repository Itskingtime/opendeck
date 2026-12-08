import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react'
import hljs from 'highlight.js/lib/common'
import { copyText, oneLineError } from '../lib/format'
import { usePreviewStore, type PreviewSource } from '../store/previewStore'
import { useUiStore } from '../store/uiStore'

/** Base64 of a text in UTF-8 (btoa alone only takes Latin-1). */
function toBase64(text: string): string {
  let binary = ''
  const bytes = new TextEncoder().encode(text)
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** The page runs in its own sandboxed frame from dsd-preview://: it can run scripts, but it cannot reach the app (PLAN §17). */
function HtmlFrame({ html }: { html: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setError(null)
    window.api.preview.put(html).then((r) => { if (live) setUrl(r.url) }).catch((e) => { if (live) setError(oneLineError(e)) })
    return () => { live = false }
  }, [html])
  if (error) return <p className="p-4 text-sm text-danger">{error}</p>
  if (!url) return <p className="p-4 text-sm text-muted">Loading…</p>
  return <iframe data-testid="preview-frame" title="Preview" sandbox="allow-scripts" src={url} className="size-full border-0 bg-white" />
}

/** A picture: scripts inside an SVG never run when it is shown through <img>. */
function SvgView({ svg }: { svg: string }) {
  const checker = 'repeating-conic-gradient(#d9d9d9 0% 25%, #ffffff 0% 50%) 50% / 20px 20px'
  return (
    <div className="flex size-full items-center justify-center overflow-auto p-4" style={{ background: checker }}>
      <img src={`data:image/svg+xml;base64,${toBase64(svg)}`} alt="SVG preview" className="max-h-full max-w-full" />
    </div>
  )
}

/** The code with colors and line numbers. */
function CodeView({ source }: { source: PreviewSource }) {
  const language = source.kind === 'html' || source.kind === 'svg' ? 'xml' : source.language
  let html: string
  try {
    html = hljs.getLanguage(language)
      ? hljs.highlight(source.code, { language, ignoreIllegals: true }).value
      : source.code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  } catch {
    html = source.code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }
  const lines = source.code.replace(/\n$/, '').split('\n').length
  return (
    <div data-testid="preview-code" className="flex size-full overflow-auto bg-[#0a0a0a] font-mono text-[13px] leading-5">
      <pre aria-hidden="true" className="m-0 select-none border-r border-border px-2 py-2 text-right text-muted">
        {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
      </pre>
      <pre className="m-0 flex-1 px-3 py-2">
        <code className="hljs !bg-transparent !p-0" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  )
}

function suggestedName(source: PreviewSource): string {
  if (source.kind === 'html') return 'preview.html'
  if (source.kind === 'svg') return 'image.svg'
  return `snippet.${/^[\w]{1,8}$/.test(source.language) ? source.language : 'txt'}`
}

/** The panel on the right (PLAN §17): Preview and Code tabs, Copy, Save… and close. A drag on its left edge changes its width. */
export function PreviewPanel() {
  const source = usePreviewStore((s) => s.source)
  const tab = usePreviewStore((s) => s.tab)
  const width = usePreviewStore((s) => s.width)
  const setTab = usePreviewStore((s) => s.setTab)
  const setWidth = usePreviewStore((s) => s.setWidth)
  const close = usePreviewStore((s) => s.close)
  const showToast = useUiStore((s) => s.showToast)
  const [copied, setCopied] = useState(false)
  if (!source) return null

  const canPreview = source.kind !== 'code'
  const activeTab = canPreview ? tab : 'code'

  const startDrag = (e: ReactMouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    const onMove = (m: MouseEvent): void => setWidth(startWidth + (startX - m.clientX))
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  const copy = async (): Promise<void> => {
    await copyText(source.code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  const save = async (): Promise<void> => {
    try {
      const saved = await window.api.preview.save(suggestedName(source), source.code)
      if (saved) showToast(`Saved to ${saved.file}`)
    } catch (e) {
      showToast(oneLineError(e))
    }
  }
  const tabClass = (on: boolean, disabled = false): string =>
    `relative h-12 px-1 text-sm font-medium ${on ? 'text-text after:absolute after:inset-x-1 after:bottom-0 after:h-px after:bg-text' : 'text-muted hover:text-text'} ${disabled ? 'cursor-not-allowed opacity-40' : ''}`
  const button = 'btn-ghost h-[26px] px-2 text-xs'

  return (
    <aside data-testid="preview-panel" style={{ width, minWidth: 320 }} className="relative flex shrink-0 flex-col border-l border-border bg-[#0a0a0a]">
      <div role="separator" aria-orientation="vertical" title="Drag to resize" onMouseDown={startDrag} className="absolute -left-0.5 top-0 z-10 h-full w-1 cursor-col-resize hover:bg-accent/40" />
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        <button type="button" data-testid="preview-tab-preview" disabled={!canPreview} onClick={() => setTab('preview')} className={tabClass(activeTab === 'preview', !canPreview)}>Preview</button>
        <button type="button" data-testid="preview-tab-code" onClick={() => setTab('code')} className={tabClass(activeTab === 'code')}>Code</button>
        <span className="flex-1" />
        <button type="button" data-testid="preview-copy" onClick={() => void copy()} className={button}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" data-testid="preview-save" onClick={() => void save()} className={button}>Save…</button>
        <button type="button" data-testid="preview-close" aria-label="Close preview" onClick={close} className="icon-btn size-7">×</button>
      </div>
      <div className="min-h-0 flex-1">
        {activeTab === 'code' ? <CodeView source={source} /> : source.kind === 'svg' ? <SvgView svg={source.code} /> : <HtmlFrame html={source.code} />}
      </div>
    </aside>
  )
}
