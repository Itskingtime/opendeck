/**
 * One red line with the error and, when it makes sense, a Retry button (it answers the last message again).
 * The testid sits on the message alone, so the Retry label is never part of the error text.
 */
export function ErrorBar({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="mx-auto mb-2 flex w-full max-w-[780px] items-center gap-3 rounded-sm border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-text">
      <span aria-hidden="true" className="size-1.5 shrink-0 bg-danger" />
      <span data-testid="error-bar" role="alert" className="min-w-0 flex-1">
        {message}
      </span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-ghost h-[26px] shrink-0 border-danger/50 px-2 text-xs">
          Retry
        </button>
      )}
    </div>
  )
}
