import type { ReasoningDetail, ReplyTiming, ToolCall } from '@shared/types'
import { redact } from '../env'
import { mergeReasoningDetails } from '../openrouter/reasoning'
import { connectionFor, type Connection } from '../providers'
import { DeepSeekError, httpError, messageFor, networkError } from './errors'
import type { ChatRequest } from './request'
import { SseParser } from './sse'

export interface StreamCallbacks {
  onReasoning(delta: string): void
  onText(delta: string): void
  onToolCallStart(index: number, id: string, name: string): void
}
export interface ApiUsage {
  prompt_tokens: number; completion_tokens: number; total_tokens: number
  prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number
  completion_tokens_details?: { reasoning_tokens?: number }
  prompt_tokens_details?: { cached_tokens?: number }   // OpenRouter's name for cache hits
  cost?: number                                         // OpenRouter: dollars actually charged for the call
}
export interface StreamResult {
  text: string; reasoning: string; toolCalls: ToolCall[]; finishReason: string | null; usage: ApiUsage | null
  reasoningDetails: ReasoningDetail[]      // OpenRouter: the thinking pieces joined per type and index (OR §5.6)
  reasoningPieces: ReasoningDetail[]       // the same pieces as they arrived, in order (the OR-U2 fallback)
  servedBy: string | null                  // the provider that answered, when the stream says so (OR-U3)
  timing: ReplyTiming                      // delay before the first piece, total time and speed of this attempt (OR §7.1)
}
export interface CompleteResult { text: string; usage: ApiUsage | null }

interface StreamChunk {
  usage?: ApiUsage
  provider?: string
  error?: { code?: number | string; message?: string }
  choices?: {
    delta?: {
      content?: string | null
      reasoning_content?: string | null   // DeepSeek
      reasoning?: string | null           // OpenRouter
      reasoning_details?: ReasoningDetail[]   // OpenRouter
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
    }
    finish_reason?: string | null
  }[]
}

const IDLE_TIMEOUT_MS = 120_000   // no bytes at all (keep-alives count as bytes) for 2 minutes = dead connection
const COMPLETE_TIMEOUT_MS = 600_000
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504])
let retryDelays = [1000, 3000, 8000]

/** Only tests call this. */
export function setRetryDelaysForTests(delays: number[]): void { retryDelays = delays }

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Stopped', 'AbortError'))
    const onAbort = (): void => { clearTimeout(t); reject(new DOMException('Stopped', 'AbortError')) }
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** The key of the connection a model id belongs to (OR §4.3). */
function requireKey(conn: Connection): string {
  if (!conn.key) throw new DeepSeekError('no_key', 0, `No API key. Add your ${conn.label} key in Settings > Keys.`)
  return conn.key
}

/** OpenRouter reports cache hits as prompt_tokens_details.cached_tokens; map them to DeepSeek's two fields. */
export function normalizeUsage(u: ApiUsage): ApiUsage {
  const cached = u.prompt_tokens_details?.cached_tokens
  if (u.prompt_cache_hit_tokens === undefined && typeof cached === 'number') {
    return { ...u, prompt_cache_hit_tokens: cached, prompt_cache_miss_tokens: Math.max(0, u.prompt_tokens - cached) }
  }
  return u
}

export async function streamChat(body: ChatRequest, signal: AbortSignal, cb: StreamCallbacks): Promise<StreamResult> {
  const conn = connectionFor(body.model)
  const key = requireKey(conn)
  const idle = new AbortController()
  let idleTimer = setTimeout(() => idle.abort(), IDLE_TIMEOUT_MS)
  const resetIdle = (): void => { clearTimeout(idleTimer); idleTimer = setTimeout(() => idle.abort(), IDLE_TIMEOUT_MS) }
  const t0 = performance.now()                                              // per attempt: a retried request measures only the attempt that worked
  let tFirst = 0
  const first = (): void => { if (!tFirst) tFirst = performance.now() }     // the first thinking, text or tool-call piece
  try {
    let res: Response
    try {
      res = await fetch(`${conn.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } }),
        signal: AbortSignal.any([signal, idle.signal])
      })
    } catch (e) { throw networkError(e, signal, idle.signal, undefined, conn.label) }
    if (!res.ok) throw await httpError(res, conn.provider)   // reads JSON {error:{message}} and builds DeepSeekError
    const out: StreamResult = {
      text: '', reasoning: '', toolCalls: [], finishReason: null, usage: null, reasoningDetails: [], reasoningPieces: [], servedBy: null,
      timing: { ttftMs: 0, totalMs: 0, tokPerSec: null }
    }
    const calls: { id: string; name: string; args: string }[] = []
    const state: { sawDone: boolean; error: { status: number; message: string } | null } = { sawDone: false, error: null }
    const parser = new SseParser((data) => {
      if (data === '[DONE]') { state.sawDone = true; return }
      let chunk: StreamChunk
      try { chunk = JSON.parse(data) as StreamChunk } catch { return }  // ignore a malformed line
      if (chunk.usage) out.usage = normalizeUsage(chunk.usage)
      if (out.servedBy === null && typeof chunk.provider === 'string') out.servedBy = chunk.provider
      // OpenRouter can report a failure inside the stream instead of an HTTP status
      if (chunk.error) state.error = { status: Number(chunk.error.code) || 0, message: redact(String(chunk.error.message ?? '')).slice(0, 200) }
      const choice = chunk.choices?.[0]
      if (!choice) return
      const d = choice.delta ?? {}
      if (Array.isArray(d.reasoning_details) && d.reasoning_details.length > 0) {
        first()                                                             // a chunk with only thinking details counts too
        out.reasoningPieces.push(...d.reasoning_details)
        mergeReasoningDetails(out.reasoningDetails, d.reasoning_details)
      }
      const thinking = d.reasoning_content ?? d.reasoning
      if (thinking) { first(); out.reasoning += thinking; cb.onReasoning(thinking) }
      if (d.content) { first(); out.text += d.content; cb.onText(d.content) }
      for (const tc of d.tool_calls ?? []) {
        first()
        const slot = (calls[tc.index ?? 0] ??= { id: '', name: '', args: '' })
        if (tc.id) slot.id = tc.id
        if (tc.function?.name) { slot.name += tc.function.name; cb.onToolCallStart(tc.index ?? 0, slot.id, slot.name) }
        if (tc.function?.arguments) slot.args += tc.function.arguments
      }
      if (choice.finish_reason) out.finishReason = choice.finish_reason
    })
    const reader = res.body!.getReader()
    const decoder = new TextDecoder('utf-8')
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        resetIdle()
        parser.push(decoder.decode(value, { stream: true }))
      }
    } catch (e) { throw networkError(e, signal, idle.signal, undefined, conn.label) }
    parser.push(decoder.decode())
    parser.end()
    if (state.error) throw new DeepSeekError('http', state.error.status, messageFor(state.error.status, state.error.message, conn.provider), state.error.message)
    if (!state.sawDone && !out.finishReason) throw new DeepSeekError('stream_cut', 0, 'Connection closed before the reply finished.')
    out.toolCalls = calls.filter(Boolean).map((c) => ({ id: c.id, name: c.name, argumentsJson: c.args || '{}' }))
    // Speed counts thinking tokens too (they are part of completion_tokens), the way OpenRouter counts. Too short to measure: no speed.
    const tEnd = performance.now()
    const genMs = tFirst ? tEnd - tFirst : 0
    const outTokens = out.usage?.completion_tokens ?? 0
    out.timing = {
      ttftMs: Math.round((tFirst || tEnd) - t0),
      totalMs: Math.round(tEnd - t0),
      tokPerSec: genMs >= 200 && outTokens >= 20 ? Math.round((outTokens / (genMs / 1000)) * 10) / 10 : null
    }
    return out
  } finally { clearTimeout(idleTimer) }
}

function isRetryable(e: DeepSeekError): boolean {
  return e.kind === 'network' || e.kind === 'timeout' || e.kind === 'stream_cut' || RETRYABLE_STATUS.has(e.status)
}

/** Retries only if nothing has streamed yet. */
export async function streamChatWithRetry(body: ChatRequest, signal: AbortSignal, cb: StreamCallbacks,
  onRetry: (attempt: number, delayMs: number, reason: string) => void): Promise<StreamResult> {
  for (let attempt = 0; ; attempt++) {
    let gotData = false
    const wrapped: StreamCallbacks = {
      onReasoning: (d) => { gotData = true; cb.onReasoning(d) },
      onText: (d) => { gotData = true; cb.onText(d) },
      onToolCallStart: (i, id, n) => { gotData = true; cb.onToolCallStart(i, id, n) }
    }
    try { return await streamChat(body, signal, wrapped) }
    catch (e) {
      if (signal.aborted || !(e instanceof DeepSeekError)) throw e
      if (!isRetryable(e) || gotData || attempt >= retryDelays.length) throw e
      onRetry(attempt + 1, retryDelays[attempt], e.message)
      await sleep(retryDelays[attempt], signal)       // rejects with AbortError if stopped
    }
  }
}

async function completeOnce(body: ChatRequest, signal: AbortSignal): Promise<CompleteResult> {
  const conn = connectionFor(body.model)
  const key = requireKey(conn)
  const timeout = AbortSignal.timeout(COMPLETE_TIMEOUT_MS)
  const timedOutAfter = 'no reply within 10 minutes'
  let res: Response
  try {
    res = await fetch(`${conn.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ ...body, stream: false }),
      signal: AbortSignal.any([signal, timeout])
    })
  } catch (e) { throw networkError(e, signal, timeout, timedOutAfter, conn.label) }
  if (!res.ok) throw await httpError(res, conn.provider)
  let json: { choices?: { message?: { content?: string | null } }[]; usage?: ApiUsage; error?: { code?: number | string; message?: string } }
  try { json = await res.json() } catch (e) { throw networkError(e, signal, timeout, timedOutAfter, conn.label) }
  if (json.error) {
    const status = Number(json.error.code) || 0
    const message = redact(String(json.error.message ?? '')).slice(0, 200)
    throw new DeepSeekError('http', status, messageFor(status, message, conn.provider), message)
  }
  return { text: json.choices?.[0]?.message?.content ?? '', usage: json.usage ? normalizeUsage(json.usage) : null }
}

/** Non-streaming call for titles and summaries. Same retry rules as streaming. */
export async function completeChat(body: ChatRequest, signal: AbortSignal): Promise<CompleteResult> {
  for (let attempt = 0; ; attempt++) {
    try { return await completeOnce(body, signal) }
    catch (e) {
      if (signal.aborted || !(e instanceof DeepSeekError)) throw e
      if (!isRetryable(e) || attempt >= retryDelays.length) throw e
      await sleep(retryDelays[attempt], signal)
    }
  }
}
