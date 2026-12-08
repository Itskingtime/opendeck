import type { ReasoningDetail, ThinkingCaps, ThinkingLevel } from '@shared/types'

/**
 * The app's four thinking levels as OpenRouter's `reasoning` field for this model (OR §5.2), or `undefined` when the
 * model cannot think at all (then no reasoning field is sent). DeepSeek's own API does not use this.
 */
export function reasoningParam(level: ThinkingLevel, t: ThinkingCaps): { enabled: boolean } | { effort: string } | undefined {
  if (!t.supported) return undefined                              // send no reasoning field at all
  if (level === 'off') {
    if (!t.mandatory) return { enabled: false }                   // proven with DeepSeek on OpenRouter (Stage 1.2)
    const lowest = ['minimal', 'low', 'medium', 'high'].find((e) => t.efforts.includes(e))
    return lowest ? { effort: lowest } : { enabled: true }
  }
  const prefs = { low: ['low', 'minimal', 'medium'], high: ['high', 'medium', 'xhigh'], max: ['max', 'xhigh', 'high'] }[level]
  const e = prefs.find((x) => t.efforts.includes(x))
  return e ? { effort: e } : { enabled: true }
}

const TEXT_KEYS = ['text', 'summary', 'data'] as const

/** Streams send each detail in pieces with the same type and index: join the text parts, keep the last id/signature/format. */
export function mergeReasoningDetails(into: ReasoningDetail[], pieces: ReasoningDetail[]): void {
  for (const d of pieces) {
    const same = into.find((x) => x.type === d.type && (x.index ?? 0) === (d.index ?? 0))
    if (!same) { into.push({ ...d }); continue }
    for (const k of TEXT_KEYS) if (typeof d[k] === 'string') same[k] = ((same[k] as string | undefined) ?? '') + d[k]
    for (const [k, v] of Object.entries(d)) {
      if (v !== null && v !== undefined && k !== 'type' && k !== 'index' && !(TEXT_KEYS as readonly string[]).includes(k)) same[k] = v
    }
  }
}

/**
 * OR-U2: how the thinking of a reply is kept to be sent back after a tool call.
 * 'merged' (the default): the pieces of the stream joined per type and index. 'raw' (first fallback): the pieces as they
 * arrived, in order. 'text' (second fallback): nothing, only the thinking text goes back as `reasoning_content`, and the
 * user sees a notice once per run.
 */
export const REASONING_DETAILS_MODE = 'merged' as 'merged' | 'raw' | 'text'
export const THINKING_NOT_PASSED_BACK = "This model's thinking could not be passed back, so it may repeat itself."

/** The thinking to store on the assistant message (none when the model sent none, or in 'text' mode). */
export function detailsToKeep(merged: ReasoningDetail[], raw: ReasoningDetail[], mode = REASONING_DETAILS_MODE): ReasoningDetail[] | undefined {
  const kept = mode === 'merged' ? merged : mode === 'raw' ? raw : []
  return kept.length ? kept : undefined
}
