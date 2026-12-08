import type { ModelStatsSummary, ReplyTiming, StatsResult, Usage } from '@shared/types'
import { log } from '../log'
import { dataPath } from '../paths'
import { readJson, writeJsonAtomic } from './json'

// No electron import. The app's own measurements of every model you used (OR §7.2): data/model-stats.json.

interface Sample { at: string; ttftMs: number; tokPerSec: number | null; costUsd: number }
interface ModelStatsRecord {
  modelId: string; replies: number; runs: number; costUsd: number; runCostUsd: number
  promptTokens: number; cacheHitTokens: number; completionTokens: number
  lastUsed: string; providers: Record<string, number>          // servedBy → count
  samples: Sample[]                                            // newest last, at most 50
}
interface ModelStatsFile { version: 1; models: Record<string, ModelStatsRecord> }

const MAX_SAMPLES = 50
const MIN_VALUES = 3                                           // a median or an average over less than this says nothing yet

/** The middle value (the mean of the two middle ones for an even count), or null with fewer than 3 values. */
function median(values: number[]): number | null {
  if (values.length < MIN_VALUES) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const empty = (modelId: string): ModelStatsRecord => ({
  modelId, replies: 0, runs: 0, costUsd: 0, runCostUsd: 0, promptTokens: 0, cacheHitTokens: 0, completionTokens: 0, lastUsed: '', providers: {}, samples: []
})

export class ModelStats {
  private models: Record<string, ModelStatsRecord> = {}
  private pending: Promise<void> = Promise.resolve()

  constructor(private file: string = dataPath('model-stats.json')) {}

  async load(): Promise<void> {
    const saved = await readJson<ModelStatsFile | null>(this.file, null)
    this.models = saved && saved.version === 1 && typeof saved.models === 'object' && saved.models !== null ? saved.models : {}
  }

  /** After every successful streamed step: what it cost, how fast it came, and who served it. Titles and summaries are not replies. */
  recordReply(model: string, r: { usage: Usage; timing?: ReplyTiming; servedBy?: string | null }): void {
    const m = (this.models[model] ??= empty(model))
    const at = new Date().toISOString()
    m.replies++
    m.costUsd += r.usage.costUsd
    m.promptTokens += r.usage.promptTokens
    m.cacheHitTokens += r.usage.cacheHitTokens
    m.completionTokens += r.usage.completionTokens
    m.lastUsed = at
    if (r.servedBy) m.providers[r.servedBy] = (m.providers[r.servedBy] ?? 0) + 1
    if (r.timing) {
      m.samples.push({ at, ttftMs: r.timing.ttftMs, tokPerSec: r.timing.tokPerSec, costUsd: r.usage.costUsd })
      if (m.samples.length > MAX_SAMPLES) m.samples.splice(0, m.samples.length - MAX_SAMPLES)
    }
    this.save()
  }

  /** When a run ends as done or capped: what the whole task cost. */
  recordRun(model: string, costUsd: number): void {
    const m = (this.models[model] ??= empty(model))
    m.runs++
    m.runCostUsd += costUsd
    this.save()
  }

  summary(model: string): ModelStatsSummary | null {
    const m = this.models[model]
    if (!m) return null
    return {
      modelId: model, replies: m.replies, runs: m.runs, costUsd: m.costUsd,
      medianTtftMs: median(m.samples.map((s) => s.ttftMs)),
      medianTokPerSec: median(m.samples.flatMap((s) => (s.tokPerSec === null ? [] : [s.tokPerSec]))),   // a reply too short to measure has no speed
      avgCostPerReply: m.replies > 0 ? m.costUsd / m.replies : null,
      avgCostPerRun: m.runs > 0 ? m.runCostUsd / m.runs : null,
      lastUsed: m.lastUsed || null, providers: { ...m.providers }
    }
  }

  /** The average reply over all models: used for "your typical reply". Null until there are 3 replies in all. */
  overall(): StatsResult['overall'] {
    const all = Object.values(this.models)
    const replies = all.reduce((n, m) => n + m.replies, 0)
    if (replies < MIN_VALUES) return null
    const prompt = all.reduce((n, m) => n + m.promptTokens, 0)
    return {
      avgPromptTokens: prompt / replies,
      avgCompletionTokens: all.reduce((n, m) => n + m.completionTokens, 0) / replies,
      cacheHitShare: prompt > 0 ? all.reduce((n, m) => n + m.cacheHitTokens, 0) / prompt : 0
    }
  }

  result(): StatsResult {
    const perModel: Record<string, ModelStatsSummary> = {}
    for (const id of Object.keys(this.models)) {
      const s = this.summary(id)
      if (s) perModel[id] = s
    }
    return { perModel, overall: this.overall() }
  }

  /** Waits for the last save. */
  flush(): Promise<void> {
    return this.pending
  }

  private save(): void {
    this.pending = writeJsonAtomic(this.file, { version: 1, models: this.models } satisfies ModelStatsFile).catch((e: Error) => {
      log.warn('Could not save the model statistics:', e.message)
    })
  }
}
