import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Message, RunRecord, SummaryRecord } from '@shared/types'
import { useChatStore } from '../store/chatStore'
import { AssistantMessage } from './AssistantMessage'
import { Notice } from './Notice'
import { RunSummary } from './RunSummary'
import { StartScreen } from './StartScreen'
import { UserMessage } from './UserMessage'

const EMPTY: Message[] = []
const EMPTY_RUNS: RunRecord[] = []
const EMPTY_SUMMARIES: SummaryRecord[] = []

function SummaryDivider() {
  return (
    <div data-testid="summary-divider" className="flex items-center gap-3 text-xs text-muted" role="separator">
      <span className="h-px flex-1 bg-border" />
      <span>Earlier messages summarized</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** The transcript: centered column, follows the newest text unless the user scrolled up. */
export function MessageList() {
  const messages = useChatStore((s) => s.chat?.messages ?? EMPTY)
  const notices = useChatStore((s) => s.notices)
  const error = useChatStore((s) => s.error)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [away, setAway] = useState(false)
  const runs = useChatStore((s) => s.chat?.runs) ?? EMPTY_RUNS

  const onScroll = (): void => {
    const el = scroller.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stick.current = atBottom
    setAway(!atBottom)
  }

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages, notices, runs])     // runs: the summary card of a finished run appears after its last message

  const jump = (): void => {
    const el = scroller.current
    if (!el) return
    stick.current = true
    setAway(false)
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  // A run's summary goes after the message the run ended on, for runs that used tools or had a plan.
  const summaryAfter = useMemo(() => {
    const map = new Map<string, RunRecord>()
    for (const r of runs) if (r.lastMessageId && (r.toolCalls > 0 || r.tasks.length > 0)) map.set(r.lastMessageId, r)
    return map
  }, [runs])
  const summaries = useChatStore((s) => s.chat?.summaries) ?? EMPTY_SUMMARIES
  // A thin line after the last message each summary covers: from there on, the AI sees only the summary instead of the older messages.
  const dividerAfter = useMemo(() => new Set(summaries.map((s) => s.coversThroughMessageId)), [summaries])
  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant') return messages[i].id
    return null
  }, [messages])

  // An error notice repeats what the red error bar already says, so it is not shown twice.
  const visible = notices.filter((n) => !(n.level === 'error' && n.text === error))
  const noticesAfter = (id: string | null) => visible.filter((n) => n.afterMessageId === id).map((n) => <Notice key={n.id} item={n} />)

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto">
        {messages.length === 0 && <StartScreen />}
        <div className="mx-auto flex w-full max-w-[780px] flex-col gap-4 px-4 py-6">
          {noticesAfter(null)}
          {messages.map((m) => (
            <Fragment key={m.id}>
              {m.role === 'user' && <UserMessage msg={m} />}
              {m.role === 'assistant' && !(m.status === 'error' && !m.text && !m.reasoning) && <AssistantMessage msg={m} isLast={m.id === lastAssistantId} />}
              {noticesAfter(m.id)}
              {summaryAfter.has(m.id) && <RunSummary run={summaryAfter.get(m.id)!} />}
              {dividerAfter.has(m.id) && <SummaryDivider />}
            </Fragment>
          ))}
        </div>
      </div>
      {away && (
        <button
          type="button"
          onClick={jump}
          className="btn-ghost absolute bottom-3 left-1/2 h-[26px] -translate-x-1/2 bg-surface px-3 text-xs hover:bg-surface-2"
        >
          Jump to bottom
        </button>
      )}
    </div>
  )
}
