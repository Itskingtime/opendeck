import { memo, useDeferredValue } from 'react'
import type { AssistantMessage as AssistantMsg } from '@shared/types'
import { copyText, replyLine, usageTip } from '../lib/format'
import { useChatStore } from '../store/chatStore'
import { Markdown } from './Markdown'
import { PlanCard } from './PlanCard'
import { QuestionCard } from './QuestionCard'
import { ThinkingBlock } from './ThinkingBlock'
import { HIDDEN_TOOLS, ToolBlock } from './ToolBlock'

const MAX_RETRIES = 3

function Action({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="btn-ghost h-[26px] px-2 text-xs"
    >
      {label}
    </button>
  )
}

/**
 * The model's reply: thinking (collapsed), then Markdown text. The streaming message renders from a deferred copy of its text.
 * On hover a finished reply shows a small line with its speed and cost, and the last one also has Regenerate and Copy.
 * They sit outside the message element so they never end up in its text.
 */
export const AssistantMessage = memo(function AssistantMessage({ msg, isLast }: { msg: AssistantMsg; isLast: boolean }) {
  const thinkTime = useChatStore((s) => s.thinkTimes[msg.id])
  const retrying = useChatStore((s) => s.retrying)
  const busy = useChatStore((s) => s.runId !== null || s.sending)
  const regenerate = useChatStore((s) => s.regenerate)
  const streaming = msg.status === 'streaming'
  const deferred = useDeferredValue(msg.text)
  const text = streaming ? deferred : msg.text
  const line = msg.usage ? replyLine(msg.usage, msg) : ''

  return (
    <div className="group relative" title={msg.usage ? usageTip(msg.usage, msg) : undefined}>
      <div data-testid="message-assistant" data-status={msg.status} data-message-id={msg.id} className="min-h-6 py-1">
        {msg.reasoning && (
          <ThinkingBlock reasoning={msg.reasoning} streaming={streaming} startedAt={thinkTime?.start} endedAt={thinkTime?.end} />
        )}
        {text && <Markdown text={text} />}
        {streaming && !text && !msg.reasoning && !retrying && <span className="inline-block size-2 animate-pulse rounded-full bg-muted" />}
        {streaming && retrying && (
          <div className="text-sm text-warn">
            Connection problem, retrying ({retrying.attempt}/{MAX_RETRIES})…
          </div>
        )}
        {msg.status === 'stopped' && <div className="mt-1 text-xs text-muted">Stopped</div>}
        {msg.toolCalls.map((c) => {
          if (c.name === 'ask_user') return <QuestionCard key={c.id} call={c} />
          if (c.name === 'set_plan') return <PlanCard key={c.id} call={c} />
          return HIDDEN_TOOLS.has(c.name) ? null : <ToolBlock key={c.id} call={c} />
        })}
      </div>
      {!streaming && (isLast || line) && (
        // The last reply keeps this row in place (it has the buttons); an older one shows its line in the gap below, so nothing moves.
        <div className={`flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 ${isLast ? 'mt-1' : 'pointer-events-none absolute inset-x-0 top-full'}`}>
          {isLast && <Action label="Regenerate" disabled={busy} onClick={() => void regenerate()} />}
          {isLast && msg.text && <Action label="Copy" onClick={() => void copyText(msg.text)} />}
          {line && <span className={`min-w-0 truncate text-xs leading-4 text-dim ${isLast ? 'ml-1' : ''}`}>{line}</span>}
        </div>
      )}
    </div>
  )
})
