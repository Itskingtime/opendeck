// All data types (PLAN section 6)
export type ThinkingLevel = 'off' | 'low' | 'high' | 'max'
export type RunMode = 'chat' | 'control'
export type RunStatus = 'running' | 'waiting' | 'done' | 'stopped' | 'error' | 'capped'

export interface Usage {
  promptTokens: number; completionTokens: number
  cacheHitTokens: number; cacheMissTokens: number; reasoningTokens: number
  costUsd: number; requests: number
  webSearches: number                // billed web searches, OpenRouter or DeepSeek Search (their cost is included in costUsd)
  estimated?: boolean                // the cost was worked out from a price list, not reported by the API (OR §7.4)
}

export interface ImageRef {
  id: string
  ownerId: string            // chatId or projectId
  origName: string
  mime: 'image/jpeg' | 'image/png'   // mime of the .send file
  width: number; height: number      // size of the .send file
  bytes: number                      // size of the original
  origPath: string; sendPath: string; thumbPath: string
}

export interface FileRef {
  id: string; ownerId: string
  name: string
  kind: 'text' | 'pdf' | 'docx'
  bytes: number
  path: string            // original file
  textPath: string        // extracted.txt
  chars: number           // length of extracted text (after cap)
  truncated: boolean      // true if text was cut at 200,000 chars
  pages: number | null    // PDFs only
  scanned: boolean        // PDF with no text layer
  pageImages: ImageRef[]  // rendered pages for scanned PDFs (max 20)
}

export interface ToolCall { id: string; name: string; argumentsJson: string }

export interface UserMessage {
  role: 'user'; id: string; createdAt: string; runId: string | null
  text: string; images: ImageRef[]; files: FileRef[]
  meta: 'normal' | 'system_note'     // system_note = app-inserted (step limit); shown small and grey
}
export interface AssistantMessage {
  role: 'assistant'; id: string; createdAt: string; runId: string | null
  text: string; reasoning: string; toolCalls: ToolCall[]
  model: string; thinking: ThinkingLevel
  status: 'streaming' | 'done' | 'stopped' | 'error'
  finishReason: string | null; error: string | null; usage: Usage | null
  reasoningDetails?: ReasoningDetail[]    // OpenRouter: the model's thinking, kept to send it back unchanged after a tool call (OR §5.6)
  timing?: ReplyTiming                    // how fast this reply came (OR §7.1)
  servedBy?: string | null                // the provider that answered, when the stream says so (OR-U3)
}
export interface ReplyTiming { ttftMs: number; totalMs: number; tokPerSec: number | null }
export interface ToolMessage {
  role: 'tool'; id: string; createdAt: string; runId: string | null
  toolCallId: string; name: string
  content: string; images: ImageRef[]; isError: boolean; durationMs: number
  answers?: QuestionAnswer[]          // only for ask_user
}
export type Message = UserMessage | AssistantMessage | ToolMessage

export interface Question { id: string; question: string; options: { label: string; description?: string }[]; multi_select?: boolean }
export interface QuestionAnswer { id: string; question: string; selected: string[]; other: string | null }
export interface TaskItem { id: string; title: string; status: 'pending' | 'running' | 'done' }
export type PlanDecision = { approved: true } | { approved: false; feedback: string }

export interface RunRecord {
  id: string; mode: RunMode; status: RunStatus
  startedAt: string; endedAt: string | null
  steps: number; toolCalls: number
  tasks: TaskItem[]
  usage: Usage
  lastMessageId: string | null      // RunSummary renders after this message
  error: string | null
}

export interface SummaryRecord { id: string; createdAt: string; coversThroughMessageId: string; text: string }

export interface Chat {
  version: 1
  id: string; title: string; titleSource: 'pending' | 'auto' | 'user'
  projectId: string | null; pinned: boolean
  createdAt: string; updatedAt: string
  model: string; thinking: ThinkingLevel
  messages: Message[]
  summaries: SummaryRecord[]        // newest last; only the newest is used
  runs: RunRecord[]
  usage: Usage
}

export interface ChatIndexEntry {
  id: string; title: string; projectId: string | null; pinned: boolean
  createdAt: string; updatedAt: string; model: string; messageCount: number; usage: Usage
}
export interface ChatIndex { version: 1; chats: ChatIndexEntry[] }

export interface Project {
  id: string; name: string; instructions: string
  workingFolder: string | null      // absolute Windows path
  files: FileRef[]
  createdAt: string; updatedAt: string
}
export interface ProjectsFile { version: 1; projects: Project[] }

export type ProviderId = 'deepseek' | 'openrouter'
export interface ThinkingCaps { supported: boolean; mandatory: boolean; efforts: string[] }   // efforts: OpenRouter effort names
/** One piece of a model's thinking as OpenRouter sends it (`reasoning.text`, `reasoning.summary` or `reasoning.encrypted`). */
export interface ReasoningDetail {
  type: string; index?: number; id?: string | null; format?: string | null
  text?: string; summary?: string; data?: string; signature?: string | null; [k: string]: unknown
}

/** What a model can do (OR §5.1). Defined here so settings.modelCaps can use it; deepseek/models.ts re-exports it. */
export interface ModelCaps {
  provider: ProviderId
  vision: boolean; tools: boolean; toolChoice: boolean; temperature: boolean
  thinking: ThinkingCaps                 // { supported, mandatory, efforts }
  contextWindow: number; maxOutput: number | null
}

/** One model picker entry (OR §8). */
export interface ModelInfo {
  id: string; name: string; provider: ProviderId
  vision: boolean; tools: boolean; thinking: ThinkingCaps
  contextWindow: number; maxOutput: number | null
  fromEnv: boolean; favorite: boolean
  priceIn: number | null; priceOut: number | null              // USD per 1M; null = unknown or varies
  priceVaries?: boolean                                        // a router: the price depends on the model it picks (only set when true)
  speed: { tokPerSec: number; ttftMs: number | null; source: 'yours' | 'openrouter' } | null
}
export interface CatalogModel {
  id: string; name: string; provider: ProviderId; author: string; description: string; created: number | null
  contextWindow: number; maxOutput: number | null; inputs: string[]; outputs: string[]
  vision: boolean; tools: boolean; toolChoice: boolean; temperature: boolean; thinking: ThinkingCaps
  price: { in: number | null; out: number | null; cacheRead: number | null; cacheWrite: number | null; reasoning: number | null
           request: number; image: number; webSearch: number; varies: boolean }   // per 1M tokens; request/image/webSearch per item
  priceAbove: { minPromptTokens: number; in: number | null; out: number | null } | null
  priceNote: string | null
  openWeights: boolean | null; knowledgeCutoff: string | null; expires: string | null; moderated: boolean
}
export interface CatalogResult { models: CatalogModel[]; fetchedAt: string | null; stale: boolean; error: string | null }
export interface EndpointInfo {
  provider: string; tag: string; quantization: string | null; status: number; up: boolean
  uptime30m: number | null; uptime1d: number | null
  ttftMs: { p50: number; p90: number } | null; tokPerSec: { p50: number; p90: number } | null
  price: { in: number; out: number; cacheRead: number | null; discount: number }
  contextWindow: number; maxOutput: number | null; tools: boolean; caching: boolean
}
export interface ModelStatsSummary {
  modelId: string; replies: number; runs: number; costUsd: number
  medianTtftMs: number | null; medianTokPerSec: number | null
  avgCostPerReply: number | null; avgCostPerRun: number | null
  lastUsed: string | null; providers: Record<string, number>
}
export interface StatsResult {
  perModel: Record<string, ModelStatsSummary>
  overall: { avgPromptTokens: number; avgCompletionTokens: number; cacheHitShare: number } | null
}
export interface CreditsInfo {
  openrouter: { usedToday: number; usedMonth: number; usedTotal: number; limit: number | null; remaining: number | null } | { error: string } | null
  deepseek: { amount: number; currency: string } | { error: string } | null
}
export type KeyName = 'openrouter' | 'deepseek'
export type KeySource = 'saved' | 'env' | 'none'
export interface KeysStatus {
  openrouter: KeySource; deepseek: KeySource
  canSave: boolean              // safeStorage works
  unreadable: KeyName[]         // saved keys that no longer decrypt
  fromSource: boolean           // running from source (reads .env); false in the installed app
  setupDisabled: boolean        // DSD_TEST_NO_SETUP=1 (tests only)
}
export interface EnvStatus {
  hasKey: boolean; hasDeepSeekKey: boolean; hasOpenRouterKey: boolean
  keySource: { openrouter: KeySource; deepseek: KeySource }
  defaultModel: string; model: string; reasonerModel: string; baseUrl: string; openrouterBaseUrl: string
}                                        // never a key
export interface DisplayInfo { id: number; label: string; primary: boolean; scaleFactor: number; dip: Rect; physical: Rect }
export interface Rect { x: number; y: number; width: number; height: number }
export interface TermInfo {
  termId: string; kind: 'user' | 'ai'; shell: ShellKind; title: string; cwd: string; pid: number
  status: 'running' | 'exited' | 'stopped'; exitCode: number | null; createdAt: string; command: string | null
}
export type ShellKind = 'powershell' | 'cmd' | 'gitbash'
export interface ActivityEntry { ts: string; chatId: string; runId: string; tool: string; args: string; ok: boolean; durationMs: number; result: string }
export interface ControlLogEntry { ts: string; step: number; action: string; args: string; physical: { x: number; y: number } | null; screenshot: string; ok: boolean; error: string | null }
export interface McpServerStatus { name: string; state: 'connecting' | 'connected' | 'error'; toolCount: number; error: string | null }
export interface SearchHit { chatId: string; title: string; snippet: string; matchIn: 'title' | 'content' }
export type Owner = { kind: 'chat' | 'project'; id: string }
