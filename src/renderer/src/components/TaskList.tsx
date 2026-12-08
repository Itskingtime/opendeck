import type { TaskItem } from '@shared/types'
import { useChatStore } from '../store/chatStore'

function StatusIcon({ status, live }: { status: TaskItem['status']; live: boolean }) {
  if (status === 'done') return <span className="w-4 shrink-0 text-center text-link" aria-label="done">✓</span>
  if (status === 'running') {
    // A finished run has nothing spinning any more: a task that was still running when it ended shows a still half circle.
    return live
      ? <span className="size-3 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-label="running" />
      : <span className="w-4 shrink-0 text-center text-muted" aria-label="running">◐</span>
  }
  return <span className="w-4 shrink-0 text-center text-muted" aria-label="pending">○</span>
}

/**
 * Numbered rows with ○ pending, a spinner while running and ✓ when done (PLAN §9.5).
 * Shared by the live list (`live`) and the final list in the run summary.
 */
export function TaskRows({ tasks, live = false }: { tasks: TaskItem[]; live?: boolean }) {
  return (
    <ol className="space-y-1">
      {tasks.map((t, i) => (
        <li key={`${t.id}-${i}`} data-testid="task-item" data-status={t.status} className="flex items-center gap-2 text-sm">
          <StatusIcon status={t.status} live={live} />
          <span className="tabular-nums text-muted">{i + 1}.</span>
          <span className={t.status === 'pending' ? 'text-muted' : ''}>{t.title}</span>
        </li>
      ))}
    </ol>
  )
}

/** The plan of the reply that is running, pinned above the message box. It disappears when the run ends (the summary keeps the final list). */
export function TaskList() {
  const tasks = useChatStore((s) => (s.runId ? s.chat?.runs.find((r) => r.id === s.runId)?.tasks : undefined))
  if (!tasks || tasks.length === 0) return null
  return (
    <div className="mx-auto w-full max-w-[780px] shrink-0 px-4 pb-2">
      <div data-testid="task-list" className="max-h-44 overflow-y-auto rounded-sm border border-border bg-surface px-3 py-2">
        <TaskRows tasks={tasks} live />
      </div>
    </div>
  )
}
