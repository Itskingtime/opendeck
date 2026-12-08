import { useEffect, useState } from 'react'
import { dsdUrl } from '../lib/attachments'
import { useUiStore } from '../store/uiStore'
import { fileDetail } from './FileChip'

/** A read-only look at the text the app read from an attached file (what the model gets). */
export function FilePreviewDialog() {
  const file = useUiStore((s) => s.filePreview)
  const close = useUiStore((s) => s.closeFilePreview)
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    setText(null)
    if (!file) return
    let live = true
    fetch(dsdUrl(file.textPath))
      .then((r) => r.text())
      .then((t) => { if (live) setText(t) })
      .catch(() => { if (live) setText('(the text of this file could not be read)') })
    return () => { live = false }
  }, [file])

  if (!file) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div data-testid="file-preview" role="dialog" aria-label={`Text of ${file.name}`} className="flex max-h-[80vh] w-[720px] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-border-strong bg-bg">
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{file.name} <span className="font-normal text-muted">· {fileDetail(file)}</span></h2>
          <button type="button" aria-label="Close preview" onClick={close} className="icon-btn size-7">✕</button>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs">
          {text === null ? 'Loading…' : file.scanned ? `${text}\n\n(This PDF has no text layer; its pages are sent to the model as pictures.)` : text}
          {file.truncated && '\n\n(Cut here: only the first 200,000 characters are used.)'}
        </pre>
      </div>
    </div>
  )
}
