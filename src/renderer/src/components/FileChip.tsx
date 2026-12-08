import type { FileRef } from '@shared/types'
import { useUiStore } from '../store/uiStore'

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** What the chip says after the name: the page pictures of a scanned PDF, the pages of a PDF, or the size. */
export function fileDetail(f: FileRef): string {
  if (f.kind === 'pdf' && f.scanned) {
    const shown = f.pageImages.length
    if (shown === 0) return 'scanned, no page pictures'
    return f.pages && shown < f.pages ? `first ${shown} of ${f.pages} pages as images` : `${plural(shown, 'page')} as images`
  }
  if (f.kind === 'pdf' && f.pages) return plural(f.pages, 'page')
  return formatSize(f.bytes)
}

/** A file in the message box or in a sent message. Click shows the text that was read from it; × (message box only) drops it. */
export function FileChip({ file, onRemove }: { file: FileRef; onRemove?: (id: string) => void }) {
  const openPreview = useUiStore((s) => s.openFilePreview)
  return (
    <span data-testid="file-chip" className="inline-flex max-w-full items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 text-xs">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-muted">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
      </svg>
      <button type="button" title="Show the text read from this file" onClick={() => openPreview(file)} className="min-w-0 truncate text-left hover:underline">
        {file.name} · {fileDetail(file)}
      </button>
      {onRemove && (
        <button type="button" data-testid="file-chip-remove" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file.id)} className="icon-btn size-4 shrink-0">
          ×
        </button>
      )}
    </span>
  )
}
