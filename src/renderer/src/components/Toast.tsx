import { useUiStore } from '../store/uiStore'

/** A short message at the bottom of the window that goes away by itself. */
export function Toast() {
  const toast = useUiStore((s) => s.toast)
  if (!toast) return null
  return (
    <div
      data-testid="toast"
      role="status"
      className="fixed bottom-24 left-1/2 z-[80] max-w-[80vw] -translate-x-1/2 rounded-lg border border-border-strong bg-surface px-4 py-2 text-sm"
    >
      {toast.text}
    </div>
  )
}
