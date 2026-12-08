import { dsdUrl } from '../lib/attachments'
import { useUiStore } from '../store/uiStore'

/** The picture in full size. Esc or a click outside closes it. */
export function ImageLightbox() {
  const image = useUiStore((s) => s.lightbox)
  const close = useUiStore((s) => s.closeLightbox)
  if (!image) return null
  return (
    <div
      data-testid="lightbox"
      role="dialog"
      aria-label={image.origName}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-6"
    >
      <img src={dsdUrl(image.origPath)} alt={image.origName} className="max-h-full max-w-full rounded-lg border border-border-strong object-contain" />
    </div>
  )
}
