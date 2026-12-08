import type { ProviderId } from '@shared/types'
import { redact } from '../env'
import type { Connection } from '../providers'

export class DeepSeekError extends Error {
  constructor(
    public kind: 'no_key' | 'http' | 'network' | 'timeout' | 'stream_cut',
    public status: number,
    message: string,
    public apiMessage = ''
  ) {
    super(message)
    this.name = 'DeepSeekError'
  }
}

/** The one-line message of an OpenRouter HTTP status (OR §4.3, exact text). */
function openRouterMessage(status: number, apiMessage: string): string {
  switch (status) {
    case 401: return 'OpenRouter rejected the API key (401). Change it in Settings > Keys.'
    case 402: return 'Your OpenRouter credits or key spend limit are used up (402). Check openrouter.ai/settings/keys.'
    case 400: return `OpenRouter rejected the request (400): ${apiMessage}`
    case 404: return `OpenRouter has no provider for this request (404): ${apiMessage}`
    case 422: return `OpenRouter rejected a parameter (422): ${apiMessage}`
    case 429: return 'OpenRouter rate limit hit (429). Try again in a moment.'
    case 500:
    case 502:
    case 504: return `OpenRouter server error (${status}). Try again in a moment.`
    case 503: return 'OpenRouter has no provider available right now (503). Try again in a moment.'
    default: return `OpenRouter error (${status}): ${apiMessage}`
  }
}

/** The one-line message for an HTTP status (PLAN §8.5 for DeepSeek, OR §4.3 for OpenRouter, exact text). */
export function messageFor(status: number, apiMessage: string, provider: ProviderId = 'deepseek'): string {
  if (provider === 'openrouter') return openRouterMessage(status, apiMessage)
  switch (status) {
    case 401: return 'DeepSeek rejected the API key (401). Change it in Settings > Keys.'
    case 402: return 'Your DeepSeek balance is empty (402). Top up at platform.deepseek.com.'
    case 400: return `DeepSeek rejected the request (400): ${apiMessage}`
    case 422: return `DeepSeek rejected a parameter (422): ${apiMessage}`
    case 429: return 'DeepSeek rate limit hit (429). Try again in a moment.'
    case 500:
    case 502:
    case 504: return `DeepSeek server error (${status}). Try again in a moment.`
    case 503: return 'DeepSeek is overloaded (503). Try again in a moment.'
    default: return `DeepSeek error (${status}): ${apiMessage}`
  }
}

/** Reads an error response: {error:{message}} or plain text, redacted and cut to 200 chars. */
export async function httpError(res: Response, provider: ProviderId = 'deepseek'): Promise<DeepSeekError> {
  const raw = await res.text().catch(() => '')
  let api = raw
  try {
    const j = JSON.parse(raw) as { error?: { message?: unknown } | string; message?: unknown }
    const inner = typeof j.error === 'string' ? j.error : j.error?.message
    api = String(inner ?? j.message ?? raw)
  } catch {
    // not JSON: use the text as it is
  }
  const apiMessage = redact(api.replace(/\s+/g, ' ').trim()).slice(0, 200)
  return new DeepSeekError('http', res.status, messageFor(res.status, apiMessage, provider), apiMessage)
}

/** Turns a failed fetch or a broken stream into the right error (PLAN §8.4). `label` names the provider in the text. */
export function networkError(
  e: unknown, signal: AbortSignal, idleSignal: AbortSignal, timedOutAfter = 'no data for 2 minutes', label: Connection['label'] = 'DeepSeek'
): Error {
  if (signal.aborted) return new DOMException('Stopped', 'AbortError')
  if (idleSignal.aborted) return new DeepSeekError('timeout', 0, `${label} stopped responding (${timedOutAfter}).`)
  const err = e as { cause?: { code?: string }; name?: string } | null
  const code = err?.cause?.code ?? err?.name ?? 'unknown'
  return new DeepSeekError('network', 0, `Can't reach the ${label} API (${code}). Check your internet connection.`)
}

/** Any error as one short line for the UI. */
export function toOneLine(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  const first = redact(msg).split(/\r?\n/).find((l) => l.trim()) ?? ''
  return (first.trim() || 'Something went wrong.').slice(0, 300)
}
