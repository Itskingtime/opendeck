import { useState } from 'react'
import { formatDuration } from '../lib/format'

interface Props {
  reasoning: string
  streaming: boolean
  startedAt?: number
  endedAt?: number | null
}

/** Collapsed "Thinking…" while the model thinks, then "Thought for 12s"; click to read the thinking text. */
export function ThinkingBlock({ reasoning, streaming, startedAt, endedAt }: Props) {
  const [open, setOpen] = useState(false)
  const thinking = streaming && !endedAt
  const label = thinking ? 'Thinking…' : startedAt && endedAt ? `Thought for ${formatDuration(endedAt - startedAt)}` : 'Thoughts'
  return (
    <div data-testid="thinking-block" className="mb-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 py-1 text-left text-sm text-muted hover:text-text"
      >
        {thinking ? (
          <span className="size-3 animate-spin rounded-full border-2 border-muted border-t-transparent" />
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={`transition-transform ${open ? 'rotate-90' : ''}`}>
            <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        <span>{label}</span>
      </button>
      {open && (
        <div className="mt-1 whitespace-pre-wrap break-words border-l border-border-strong pl-3 text-sm leading-relaxed text-muted">{reasoning}</div>
      )}
    </div>
  )
}
