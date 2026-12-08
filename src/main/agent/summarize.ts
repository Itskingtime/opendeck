import { randomUUID } from 'node:crypto'
import { addUsage, usageFromApi } from '@shared/pricing'
import type { Chat, Message, Project, RunRecord, SummaryRecord } from '@shared/types'
import { completeChat } from '../deepseek/client'
import { toOneLine } from '../deepseek/errors'
import type { ModelCaps } from '../deepseek/models'
import { buildChatRequest } from '../deepseek/request'
import { emitRunEvent } from '../events'
import type { ChatStore } from '../storage/chats'
import type { SettingsStore } from '../storage/settings'
import { buildApiMessages, chooseSummaryCut, estimateTokens, summaryStart } from './context'
import { isAbort, type ActiveRun } from './runs'

const SYSTEM =
  "You compress conversations. Write a factual summary in under 600 words: the user's goals, decisions, " +
  'facts learned, files and paths touched, commands run and results, and what is still pending. No preamble.'

const TOOL_RESULT_CHARS = 2000
const TOOL_ARGS_CHARS = 300

/** The messages as plain text for the summarizer: USER / ASSISTANT / TOOL lines, pictures as [image] (PLAN §10.3). */
export function transcriptOf(messages: Message[]): string {
  const pictures = (n: number): string => ' [image]'.repeat(n)
  return messages
    .map((m) => {
      if (m.role === 'user') return `USER: ${m.text}${pictures(m.images.length)}${m.files.map((f) => ` [file ${f.name}]`).join('')}`
      if (m.role === 'assistant') {
        const calls = m.toolCalls.map((c) => ` [called ${c.name} ${c.argumentsJson.slice(0, TOOL_ARGS_CHARS)}]`).join('')
        return `ASSISTANT: ${m.text}${calls}`
      }
      return `TOOL ${m.name}: ${m.content.slice(0, TOOL_RESULT_CHARS)}${pictures(m.images.length)}`
    })
    .join('\n\n')
}

/** The room the chat may use: the smaller of the setting and the model's window (0 in the setting = the window). */
export function contextLimit(maxContextTokens: number, caps: ModelCaps): number {
  return maxContextTokens > 0 ? Math.min(maxContextTokens, caps.contextWindow) : caps.contextWindow
}

/**
 * Before a request: when the messages would fill more than the set share of the context, the older ones are summarized (PLAN §10.3).
 * The chat keeps every message (the window still shows them); only what is sent changes. A failed summary is a warning, not an error.
 */
export async function summarizeIfNeeded(
  deps: { chats: ChatStore; settings: SettingsStore }, run: ActiveRun, chat: Chat, rec: RunRecord,
  caps: ModelCaps, project: Project | null, offeredTools: string[], toolsTokens = 0
): Promise<void> {
  const settings = deps.settings.get()
  const limit = contextLimit(settings.context.maxContextTokens, caps)
  const sent = await buildApiMessages(chat, settings, caps, project, { mode: run.mode, offeredTools })
  // OR §5.4: when the system prompt and the tool definitions alone fill the window, no summary can make room for a chat.
  if (caps.contextWindow > 0 && estimateTokens(sent.slice(0, 1)) + toolsTokens > limit * settings.context.summarizeAtFraction) {
    throw new Error(`This model's context window (${Math.round(caps.contextWindow / 1000)}K tokens) is too small for this chat.`)
  }
  if (estimateTokens(sent) <= limit * settings.context.summarizeAtFraction) return
  const cut = chooseSummaryCut(chat, limit)
  if (cut === null) return                                            // nothing older than the newest messages to summarize

  const event = { runId: run.runId, chatId: chat.id }
  try {
    const previous = chat.summaries[chat.summaries.length - 1]?.text
    const transcript = transcriptOf(chat.messages.slice(summaryStart(chat), cut))
    const body = buildChatRequest({
      model: chat.model, thinking: 'off', temperature: 0.3, maxOutputTokens: 2000, tools: [], caps,   // OR §4.2: the chat's own model (the window it is measured against)
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: previous ? `${previous}\n\n${transcript}` : transcript }]
    })
    const reply = await completeChat(body, run.abort.signal)
    const text = reply.text.trim()
    if (!text) throw new Error('The summary came back empty.')
    const usage = usageFromApi(reply.usage, chat.model, new Date(), settings.pricing)
    addUsage(rec.usage, usage)
    addUsage(chat.usage, usage)
    const summary: SummaryRecord = { id: randomUUID(), createdAt: new Date().toISOString(), coversThroughMessageId: chat.messages[cut - 1].id, text }
    chat.summaries.push(summary)
    await deps.chats.save(chat)
    emitRunEvent({ type: 'summarized', ...event, summary })
    emitRunEvent({ type: 'usage', ...event, run: rec.usage, chat: chat.usage })
    emitRunEvent({ type: 'notice', ...event, level: 'info', text: 'Older messages were summarized to fit the context window.' })
  } catch (e) {
    if (isAbort(e)) throw e
    emitRunEvent({ type: 'notice', ...event, level: 'warn', text: `Could not summarize older messages: ${toOneLine(e)}` })
  }
}
