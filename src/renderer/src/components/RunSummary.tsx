import type { RunRecord } from '@shared/types'
import { formatCost, formatDuration, formatTokens } from '../lib/format'
import { useUiStore } from '../store/uiStore'
import { TaskRows } from './TaskList'

const WORD: Partial<Record<RunRecord['status'], string>> = { done: 'Done', stopped: 'Stopped', capped: 'Step limit reached', error: 'Error' }
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** `Done · 2m 13s · 14 steps · 9 tool calls · 52.1K tokens · $0.0123` after a run that used tools (PLAN §9.7). */
export function RunSummary({ run }: { run: RunRecord }) {
  const openControlLog = useUiStore((s) => s.openControlLog)
  const word = WORD[run.status]
  if (!word) return null
  const ms = run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.startedAt) : 0
  const parts = [
    word, formatDuration(ms), plural(run.steps, 'step'), plural(run.toolCalls, 'tool call'),
    `${formatTokens(run.usage.promptTokens + run.usage.completionTokens)} tokens`, formatCost(run.usage.costUsd)
  ]
  return (
    <div data-testid="run-summary" data-status={run.status} className="my-2 rounded-sm border border-border bg-surface px-3 py-2 text-xs text-muted">
      {parts.join(' · ')}
      {run.error && <span className="ml-2 text-danger">{run.error}</span>}
      {run.mode === 'control' && (
        <button type="button" data-testid="control-log-button" onClick={() => openControlLog(run.id)} className="ml-3 text-link hover:underline">
          View control log
        </button>
      )}
      {run.tasks.length > 0 && (
        <div data-testid="run-tasks" className="mt-2 text-text">
          <TaskRows tasks={run.tasks} />
        </div>
      )}
    </div>
  )
}
