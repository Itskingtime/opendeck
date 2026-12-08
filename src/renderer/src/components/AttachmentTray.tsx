import type { FileRef, ImageRef } from '@shared/types'
import { dsdUrl } from '../lib/attachments'
import { useUiStore } from '../store/uiStore'
import { FileChip } from './FileChip'

/** The pictures and files waiting to be sent. The × only drops one from the draft; the saved copy stays on disk. */
export function AttachmentTray({ images, files, onRemove, onRemoveFile }: { images: ImageRef[]; files: FileRef[]; onRemove: (id: string) => void; onRemoveFile: (id: string) => void }) {
  const openLightbox = useUiStore((s) => s.openLightbox)
  if (images.length === 0 && files.length === 0) return null
  return (
    <div className="flex flex-wrap items-start gap-2 px-2 pt-2">
      {files.map((f) => <FileChip key={f.id} file={f} onRemove={onRemoveFile} />)}
      {images.map((img) => (
        <div key={img.id} className="relative">
          <img
            data-testid="image-thumb"
            src={dsdUrl(img.thumbPath)}
            alt={img.origName}
            title={img.origName}
            onClick={() => openLightbox(img)}
            className="size-16 cursor-zoom-in rounded-lg border border-border object-cover"
          />
          <button
            type="button"
            data-testid="image-thumb-remove"
            aria-label={`Remove ${img.origName}`}
            onClick={() => onRemove(img.id)}
            className="icon-btn absolute -right-1.5 -top-1.5 size-5 rounded-full border border-border-strong bg-bg text-xs"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
