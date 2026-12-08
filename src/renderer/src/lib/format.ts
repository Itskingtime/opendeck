import type { ChatIndexEntry, ReplyTiming, Usage } from '@shared/types'

export function formatTokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}K`
  return `${(n / 1_000_000).toFixed(2)}M`
}

export function formatCost(usd: number): string {
  return `$${usd.toFixed(4)}`
}

type ReplyFacts = { timing?: ReplyTiming; servedBy?: string | null }

/** `Speed 92 tok/s · first word 0.8 s · served by DeepInfra` (the parts that are known). */
const speedText = (reply: ReplyFacts): string =>
  [
    reply.timing?.tokPerSec != null ? `Speed ${Math.round(reply.timing.tokPerSec)} tok/s` : '',
    reply.timing ? `first word ${(reply.timing.ttftMs / 1000).toFixed(1)} s` : '',
    reply.servedBy ? `served by ${reply.servedBy}` : ''
  ].filter(Boolean).join(' · ')

/** A reply's cost, with `(estimate)` when the API did not report it. */
const costText = (u: Usage): string => `${formatCost(u.costUsd)}${u.estimated ? ' (estimate)' : ''}`

/** The hover text of one reply: size, cost, the cache split and the speed. */
export function usageTip(u: Usage, reply: ReplyFacts = {}): string {
  const speed = speedText(reply)
  return [
    `${formatTokens(u.promptTokens + u.completionTokens)} tok · ${costText(u)}`,
    `Cache hit ${u.cacheHitTokens.toLocaleString()} · miss ${u.cacheMissTokens.toLocaleString()} · output ${u.completionTokens.toLocaleString()}`,
    ...(speed ? [speed] : [])
  ].join('\n')
}

/** The small line under a reply, shown on hover: speed, first word, who served it, cost. */
export function replyLine(u: Usage, reply: ReplyFacts = {}): string {
  return [speedText(reply), costText(u)].filter(Boolean).join(' · ')
}

/** True when every reply of the chat has a cost the API reported (not a price-list estimate). False for a chat without replies. */
export function allCostsReal(messages: { role: string; usage?: Usage | null }[] | undefined): boolean {
  const replies = (messages ?? []).filter((m) => m.role === 'assistant' && m.usage)
  return replies.length > 0 && replies.every((m) => !m.usage?.estimated)
}

/** Short times for tool calls: "34 ms", "2.4 s". */
export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** Electron adds "Error invoking remote method '...': Error: " in front of an error from the main process. */
export function oneLineError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  const msg = raw.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')
  return msg.split('\n').find((l) => l.trim())?.trim() || 'Something went wrong.'
}

/** Copies text to the clipboard; falls back to execCommand when the page has no clipboard permission. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

/** Pinned first, then the most recently updated (same order as the main process). */
export function sortChats(entries: ChatIndexEntry[]): ChatIndexEntry[] {
  return [...entries].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
}

export function upsertEntry(entries: ChatIndexEntry[], entry: ChatIndexEntry): ChatIndexEntry[] {
  return sortChats([...entries.filter((e) => e.id !== entry.id), entry])
}

export interface ChatGroups {
  pinned: ChatIndexEntry[]
  today: ChatIndexEntry[]
  week: ChatIndexEntry[]
  older: ChatIndexEntry[]
}

/** Sidebar groups: Pinned, Today, Previous 7 days, Older (by local date of the last update). */
export function groupChats(entries: ChatIndexEntry[], now: Date = new Date()): ChatGroups {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const weekAgo = startOfToday - 7 * 86_400_000
  const groups: ChatGroups = { pinned: [], today: [], week: [], older: [] }
  for (const e of entries) {
    const t = Date.parse(e.updatedAt)
    if (e.pinned) groups.pinned.push(e)
    else if (t >= startOfToday) groups.today.push(e)
    else if (t >= weekAgo) groups.week.push(e)
    else groups.older.push(e)
  }
  return groups
}
