import { useUiStore } from '../store/uiStore'

/** A yes/no question. Esc or a click outside cancels. */
export function ConfirmDialog() {
  const confirm = useUiStore((s) => s.confirm)
  const close = useUiStore((s) => s.closeConfirm)
  if (!confirm) return null
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div data-testid="confirm-dialog" role="alertdialog" aria-label="Confirm" className="w-[420px] max-w-[92vw] rounded-xl border border-border-strong bg-bg p-5">
        <p className="mb-5 break-words text-sm">{confirm.message}</p>
        <div className="flex justify-end gap-2">
          <button type="button" data-testid="confirm-cancel" onClick={close} className="btn">
            Cancel
          </button>
          <button
            type="button"
            data-testid="confirm-ok"
            autoFocus
            onClick={() => {
              close()
              confirm.onConfirm()
            }}
            className={confirm.confirmLabel === 'Delete' || confirm.confirmLabel === 'Remove' ? 'btn-danger' : 'btn-primary'}
          >
            {confirm.confirmLabel ?? 'OK'}
          </button>
        </div>
      </div>
    </div>
  )
}
