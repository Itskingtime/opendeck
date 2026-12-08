import { useState } from 'react'
import type { ToolCall } from '@shared/types'
import { useChatStore } from '../store/chatStore'

interface PlanTask { id: string; title: string }

function parseTasks(json: string): PlanTask[] {
  try {
    const v = JSON.parse(json) as { tasks?: unknown }
    return Array.isArray(v.tasks) ? (v.tasks as PlanTask[]) : []
  } catch {
    return []
  }
}

const CHANGES = 'The user wants changes: '

function Rows({ tasks }: { tasks: PlanTask[] }) {
  return (
    <ol className="mb-3 list-decimal space-y-1 pl-5">
      {tasks.map((t, i) => <li key={`${t.id}-${i}`}>{t.title}</li>)}
    </ol>
  )
}

/** Shown when "review the plan first" is on: the plan with Start and Change… (PLAN §9.5). Decided plans stay as read-only history. */
export function PlanCard({ call }: { call: ToolCall }) {
  const pending = useChatStore((s) => s.pendingPlans[call.id])
  const result = useChatStore((s) => s.toolResults[call.id])
  const decidePlan = useChatStore((s) => s.decidePlan)
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [sending, setSending] = useState(false)
  const tasks = parseTasks(call.argumentsJson)

  const decide = async (decision: { approved: true } | { approved: false; feedback: string }): Promise<void> => {
    if (sending) return
    setSending(true)
    if (!(await decidePlan(call.id, decision))) setSending(false)
  }
  const sendFeedback = (): void => {
    const text = feedback.trim()
    if (text) void decide({ approved: false, feedback: text })
  }

  if (pending) {
    return (
      <div data-testid="plan-card" data-state="open" className="my-2 rounded-sm border border-border bg-surface p-4 text-sm">
        <div className="mb-2 font-medium">Plan</div>
        <Rows tasks={tasks} />
        {!changing ? (
          <div className="flex gap-2">
            <button type="button" data-testid="plan-start" disabled={sending} onClick={() => void decide({ approved: true })} className="btn-primary">
              Start
            </button>
            <button type="button" data-testid="plan-change" disabled={sending} onClick={() => setChanging(true)} className="btn">
              Change…
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <textarea
              autoFocus
              rows={2}
              aria-label="What should change in the plan?"
              placeholder="What should change?"
              value={feedback}
              disabled={sending}
              onChange={(e) => setFeedback(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  sendFeedback()
                }
              }}
              className="input block h-auto w-full resize-none py-1.5"
            />
            <div className="flex gap-2">
              <button type="button" disabled={sending || feedback.trim() === ''} onClick={sendFeedback} className="btn-primary">
                Send
              </button>
              <button type="button" disabled={sending} onClick={() => setChanging(false)} className="btn">
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const asked = result?.content.startsWith(CHANGES) ? result.content.slice(CHANGES.length).split('\nCall set_plan again')[0] : null
  const approved = result?.content.startsWith('The user approved')
  if (!approved && asked === null) return null                                  // no review was asked for, or the app was closed during it
  return (
    <div data-testid="plan-card" data-state={approved ? 'approved' : 'changes'} className="my-2 rounded-sm border border-border bg-surface p-4 text-sm">
      <div className="mb-2 font-medium">
        Plan <span className="ml-1 text-xs font-normal text-muted">{approved ? 'approved' : 'changes asked for'}</span>
      </div>
      <Rows tasks={tasks} />
      {asked !== null && <div className="text-xs text-muted">You asked: {asked}</div>}
    </div>
  )
}
