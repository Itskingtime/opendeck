import { useState } from 'react'
import type { Question, QuestionAnswer, ToolCall } from '@shared/types'
import { useChatStore } from '../store/chatStore'

interface Choice { picked: string[]; otherOn: boolean; other: string }

function parseQuestions(json: string): Question[] {
  try {
    const v = JSON.parse(json) as { questions?: unknown }
    return Array.isArray(v.questions) ? (v.questions as Question[]) : []
  } catch {
    return []
  }
}

/** Radio list per question (checkboxes for multi_select), the first option preselected, and an "Other" box. */
function QuestionForm({ call, questions }: { call: ToolCall; questions: Question[] }) {
  const answerQuestions = useChatStore((s) => s.answerQuestions)
  const [choice, setChoice] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(questions.map((q) => [q.id, { picked: q.options.length ? [q.options[0].label] : [], otherOn: false, other: '' }])))
  const [sending, setSending] = useState(false)

  const patch = (id: string, f: (c: Choice) => Choice): void => setChoice((all) => ({ ...all, [id]: f(all[id]) }))
  const pick = (q: Question, label: string): void =>
    patch(q.id, (c) => {
      if (!q.multi_select) return { ...c, picked: [label], otherOn: false }
      return { ...c, picked: c.picked.includes(label) ? c.picked.filter((x) => x !== label) : [...c.picked, label] }
    })
  const toggleOther = (q: Question): void =>
    patch(q.id, (c) => (q.multi_select ? { ...c, otherOn: !c.otherOn } : { ...c, picked: [], otherOn: true }))
  const typeOther = (q: Question, text: string): void =>                       // typing in the box selects "Other"
    patch(q.id, (c) => ({ ...c, other: text, otherOn: true, picked: q.multi_select ? c.picked : [] }))

  const complete = questions.every((q) => {
    const c = choice[q.id]
    return c.otherOn ? c.other.trim() !== '' : q.multi_select || c.picked.length > 0
  })

  const submit = async (): Promise<void> => {
    if (!complete || sending) return
    setSending(true)
    const answers: QuestionAnswer[] = questions.map((q) => {
      const c = choice[q.id]
      return { id: q.id, question: q.question, selected: c.picked, other: c.otherOn && c.other.trim() ? c.other.trim() : null }
    })
    if (!(await answerQuestions(call.id, answers))) setSending(false)           // on success the card turns read-only by itself
  }

  return (
    <div data-testid="question-card" data-state="open" className="my-2 rounded-sm border border-border bg-surface p-4 text-sm">
      {questions.map((q) => {
        const c = choice[q.id]
        const kind = q.multi_select ? 'checkbox' : 'radio'
        return (
          <fieldset key={q.id} disabled={sending} className="mb-4 min-w-0">
            <legend className="mb-1.5 font-medium">{q.question}</legend>
            {q.options.map((o) => (
              <label key={o.label} data-testid="question-option" data-qid={q.id} data-label={o.label} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-surface-2">
                <input type={kind} name={`${call.id}-${q.id}`} checked={c.picked.includes(o.label)} onChange={() => pick(q, o.label)} className="mt-1 accent-accent" />
                <span>
                  <span>{o.label}</span>
                  {o.description && <span className="block text-xs text-muted">{o.description}</span>}
                </span>
              </label>
            ))}
            <div className="flex items-center gap-2 px-2 py-1.5">
              <input type={kind} name={`${call.id}-${q.id}`} aria-label="Other" checked={c.otherOn} onChange={() => toggleOther(q)} className="accent-accent" />
              <input
                type="text"
                data-testid="question-other"
                data-qid={q.id}
                aria-label={`Other answer for: ${q.question}`}
                placeholder="Other…"
                value={c.other}
                onChange={(e) => typeOther(q, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void submit()
                  }
                }}
                className="input h-7 min-w-0 flex-1 px-2"
              />
            </div>
          </fieldset>
        )
      })}
      <button
        type="button"
        data-testid="question-submit"
        disabled={!complete || sending}
        onClick={() => void submit()}
        className="btn-primary"
      >
        Continue
      </button>
    </div>
  )
}

/** The chosen answers, read-only (also what an answered card looks like after a restart). */
function Answered({ answers }: { answers: QuestionAnswer[] }) {
  return (
    <div data-testid="question-card" data-state="answered" className="my-2 rounded-sm border border-border bg-surface p-4 text-sm">
      {answers.map((a) => (
        <div key={a.id} className="mb-2 last:mb-0">
          <div className="text-xs text-muted">{a.question}</div>
          <div>{[...a.selected, ...(a.other ? [`Other: ${a.other}`] : [])].join(', ') || '(no answer)'}</div>
        </div>
      ))}
    </div>
  )
}

/** The `ask_user` tool call: open while the loop waits, read-only afterwards, "Expired" when the app was closed in between. */
export function QuestionCard({ call }: { call: ToolCall }) {
  const pending = useChatStore((s) => s.pendingQuestions[call.id])
  const result = useChatStore((s) => s.toolResults[call.id])
  const runActive = useChatStore((s) => s.runId !== null)
  const questions = pending?.questions ?? parseQuestions(call.argumentsJson)

  if (pending) return <QuestionForm call={call} questions={questions} />
  if (result?.answers) return <Answered answers={result.answers} />
  if (result) {
    return <div data-testid="question-card" data-state="skipped" className="my-2 text-xs text-muted">The questions were not answered: {result.content.split('\n')[0]}</div>
  }
  if (runActive) return null                                                   // the question is about to appear
  return (
    <div data-testid="question-card" data-state="expired" className="my-2 rounded-sm border border-border bg-surface p-4 text-sm">
      <div className="mb-1 text-xs font-medium text-warn">Expired</div>
      <div className="text-muted">{questions.map((q) => q.question).join(' · ') || 'These questions were never answered.'}</div>
    </div>
  )
}
