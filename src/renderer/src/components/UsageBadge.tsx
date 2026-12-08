import { allCostsReal, formatCost, formatTokens } from '../lib/format'
import { useChatStore } from '../store/chatStore'

/** `52.1K tok · $0.0123` for this chat; the tooltip has the details. */
export function UsageBadge() {
  const usage = useChatStore((s) => s.chat?.usage)
  const real = useChatStore((s) => allCostsReal(s.chat?.messages))       // a true/false, so the badge only redraws when it changes
  if (!usage) return null
  const tip = [
    `Cache hit ${usage.cacheHitTokens.toLocaleString()} · miss ${usage.cacheMissTokens.toLocaleString()} · output ${usage.completionTokens.toLocaleString()}`,
    `Web searches: ${usage.webSearches}`,
    real ? 'Cost as charged' : 'Estimated cost'
  ].join('\n')
  return (
    <span data-testid="usage-badge" title={tip} className="min-w-0 truncate rounded-sm px-2 py-1 font-mono text-xs text-muted">
      {formatTokens(usage.promptTokens + usage.completionTokens)} tok · {formatCost(usage.costUsd)}
    </span>
  )
}
