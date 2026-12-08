import { randomUUID } from 'node:crypto'
import type { RunEvent } from '@shared/events'
import { addUsage, usageFromApi } from '@shared/pricing'
import type {
  AssistantMessage, Chat, Message, PlanDecision, ProviderId, Question, QuestionAnswer, RunRecord, TaskItem, ThinkingLevel, ToolCall, ToolMessage, Usage, UserMessage
} from '@shared/types'
import { streamChatWithRetry, type StreamResult } from '../deepseek/client'
import { DeepSeekError, toOneLine } from '../deepseek/errors'
import { getModelCaps, setModelVision } from '../deepseek/models'
import { buildChatRequest, type ChatRequest } from '../deepseek/request'
import { displayGeometry, listDisplays } from '../control/capture'
import { controlSession } from '../control/session'
import { redact } from '../env'
import { extractText } from '../files/extract'
import { emitRunEvent } from '../events'
import { log } from '../log'
import { catalogPrice, ensureCatalog } from '../openrouter/catalog'
import { detailsToKeep, REASONING_DETAILS_MODE, THINKING_NOT_PASSED_BACK } from '../openrouter/reasoning'
import { providerOf } from '../providers'
import { appendActivity } from '../storage/activity'
import { zeroUsage, type ChatStore } from '../storage/chats'
import type { ModelStats } from '../storage/modelStats'
import type { ProjectStore } from '../storage/projects'
import type { SettingsStore } from '../storage/settings'
import { executeTool, getToolDefs } from '../tools/registry'
import { validateArgs } from '../tools/validate'
import type { Settings } from '@shared/settings'
import { buildApiMessages, workingFolderOf } from './context'
import { abortError, isAbort, registry, type ActiveRun } from './runs'
import { summarizeIfNeeded } from './summarize'
import { autoTitle } from './title'

export interface LoopDeps { chats: ChatStore; settings: SettingsStore; projects: ProjectStore; stats: ModelStats }

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type EventBody = DistributiveOmit<RunEvent, 'runId' | 'chatId'>

const now = (): string => new Date().toISOString()

function emit(run: ActiveRun, body: EventBody): void {
  emitRunEvent({ ...body, runId: run.runId, chatId: run.chatId } as RunEvent)
}

function notice(run: ActiveRun, level: 'info' | 'warn' | 'error', text: string): void {
  emit(run, { type: 'notice', level, text })
}

function newAssistantMessage(run: ActiveRun, chat: Chat, thinking: ThinkingLevel): AssistantMessage {
  const msg: AssistantMessage = {
    role: 'assistant', id: randomUUID(), createdAt: now(), runId: run.runId, text: '', reasoning: '', toolCalls: [],
    model: chat.model, thinking, status: 'streaming', finishReason: null, error: null, usage: null
  }
  chat.messages.push(msg)
  emit(run, { type: 'message_created', message: msg })
  return msg
}

function removeMessage(run: ActiveRun, chat: Chat, msg: Message): void {
  const i = chat.messages.indexOf(msg)
  if (i < 0) return
  chat.messages.splice(i, 1)
  emit(run, { type: 'messages_truncated', keepThroughIndex: i - 1 })
}

function appendSystemNote(run: ActiveRun, chat: Chat, text: string): void {
  const m: UserMessage = { role: 'user', id: randomUUID(), createdAt: now(), runId: run.runId, text, images: [], files: [], meta: 'system_note' }
  chat.messages.push(m)
  emit(run, { type: 'message_created', message: m })
}

function toolMessage(run: ActiveRun, call: ToolCall, content: string, isError: boolean, started = Date.now()): ToolMessage {
  return {
    role: 'tool', id: randomUUID(), createdAt: now(), runId: run.runId, toolCallId: call.id, name: call.name,
    content, images: [], isError, durationMs: Date.now() - started
  }
}

const IMAGE_ERROR = /image|image_url|multimodal|vision|unknown variant/i

/**
 * The API refused a request that had pictures in it (PLAN §12.4). DeepSeek answers 400 or 422; OpenRouter answers 404
 * ("No endpoints found that support image input") for a text-only model, so 404 counts as well.
 */
export function isImageRejection(e: unknown, body: ChatRequest): boolean {
  if (!(e instanceof DeepSeekError) || ![400, 404, 422].includes(e.status) || !IMAGE_ERROR.test(e.apiMessage)) return false
  return body.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'))
}

/** U4: a 400 that complains about reasoning_content in the history. */
function isReasoningRule400(e: unknown): boolean {
  return e instanceof DeepSeekError && e.status === 400 && /reasoning_content/i.test(e.apiMessage)
}

/** OR-U5: what is shown when an OpenRouter model refuses the thinking of another model in the history. */
export const FOREIGN_THINKING = "This model can't continue a tool conversation started by another model. Start a new chat or switch back."

/** OR-U5: a 400 that names a `signature` or a `thought` from an OpenRouter model. */
export function isForeignThinking400(e: unknown, model: string): e is DeepSeekError {
  return e instanceof DeepSeekError && e.status === 400 && providerOf(model) === 'openrouter' && /signature|thought/i.test(e.apiMessage)
}

function finishReasonNotice(run: ActiveRun, reason: string | null, provider: ProviderId): void {
  if (reason === 'length') notice(run, 'warn', 'The reply hit the max length limit.')
  else if (reason === 'content_filter') notice(run, 'warn', provider === 'openrouter' ? "The provider's content filter cut the reply." : "DeepSeek's content filter cut the reply.")
  else if (reason === 'insufficient_system_resource') notice(run, 'error', 'DeepSeek ran out of capacity during the reply. Try again.')
}

/** Every tool call must get exactly one tool message, so a Stop writes one for this call and all that follow it. */
function writeStoppedResults(run: ActiveRun, chat: Chat, msg: AssistantMessage, from: ToolCall): void {
  for (const call of msg.toolCalls.slice(msg.toolCalls.indexOf(from))) {
    const tm = toolMessage(run, call, 'Stopped by user.', true)
    chat.messages.push(tm)
    emit(run, { type: 'tool_result', message: tm })
  }
}

/** The three tools the loop answers itself (PLAN §9.3 to §9.5): questions, the plan and the task list. */
async function runPlanningTool(run: ActiveRun, rec: RunRecord, settings: Settings, call: ToolCall, args: unknown, started: number): Promise<ToolMessage | null> {
  const ok = (content: string): ToolMessage => toolMessage(run, call, content, false, started)
  if (call.name === 'ask_user') {
    const questions = (args as { questions: Question[] }).questions
    rec.status = 'waiting'
    emit(run, { type: 'question', toolCallId: call.id, questions })
    if (run.mode === 'control') controlSession.showAppForQuestion()          // the window was minimized: it must come back for the question
    try {
      const answers = await registry.wait<QuestionAnswer[]>(run.runId, call.id)   // AbortError on Stop
      return { ...ok(JSON.stringify({ answers })), answers }
    } finally {
      if (rec.status === 'waiting') rec.status = 'running'
    }
  }
  if (call.name === 'set_plan') {
    const tasks = (args as { tasks: { id: unknown; title: string }[] }).tasks
    rec.tasks = tasks.map((t): TaskItem => ({ id: String(t.id), title: t.title, status: 'pending' }))
    emit(run, { type: 'tasks', tasks: rec.tasks })
    if (!settings.agent.reviewPlanFirst) return ok('Plan saved and shown to the user. Start the first task now.')
    rec.status = 'waiting'
    emit(run, { type: 'plan_review', toolCallId: call.id, tasks: rec.tasks })
    try {
      const d = await registry.wait<PlanDecision>(run.runId, call.id)
      return ok(d.approved ? 'The user approved the plan. Start the first task now.'
        : `The user wants changes: ${d.feedback}\nCall set_plan again with a revised plan.`)
    } finally {
      if (rec.status === 'waiting') rec.status = 'running'
    }
  }
  if (call.name === 'update_tasks') {
    for (const u of (args as { updates: { id: unknown; status: TaskItem['status'] }[] }).updates) {
      const t = rec.tasks.find((x) => x.id === String(u.id))
      if (t) t.status = u.status
    }
    emit(run, { type: 'tasks', tasks: rec.tasks })
    return ok('OK')
  }
  return null
}

/** Runs one tool call and always returns a tool message. Only a Stop (AbortError) is thrown. */
async function executeOneCall(run: ActiveRun, chat: Chat, rec: RunRecord, settings: Settings, workingFolder: string, vision: boolean, call: ToolCall): Promise<ToolMessage> {
  const started = Date.now()
  let args: unknown
  try {
    args = JSON.parse(call.argumentsJson || '{}')
  } catch {
    return toolMessage(run, call, `ERROR: BAD_ARGS: Arguments are not valid JSON: ${call.argumentsJson.slice(0, 200)}`, true, started)
  }
  const invalid = validateArgs(call.name, args)
  if (invalid) return toolMessage(run, call, `ERROR: BAD_ARGS: ${invalid}`, true, started)
  emit(run, { type: 'tool_running', toolCallId: call.id, name: call.name, args })
  const planning = await runPlanningTool(run, rec, settings, call, args, started)
  if (planning) return planning
  try {
    const r = await executeTool(call.name, args, {
      chatId: chat.id, runId: run.runId, mode: run.mode, workingFolder,
      signal: run.abort.signal, settings, vision,
      emitOutput: (chunk) => emit(run, { type: 'tool_output', toolCallId: call.id, chunk }),
      setForeground: (termId) => { run.foregroundTermId = termId },
      control: run.mode === 'control' ? { reportStep: (step, text) => controlSession.reportStep(run.runId, step, text) } : undefined,
      extractText
    })
    if (r.costUsd || r.webSearches) {                       // a billed web search
      const extra: Usage = { ...zeroUsage(), costUsd: r.costUsd ?? 0, webSearches: r.webSearches ?? 0 }
      addUsage(rec.usage, extra)
      addUsage(chat.usage, extra)
      emit(run, { type: 'usage', run: rec.usage, chat: chat.usage })
    }
    return { ...toolMessage(run, call, redact(r.content), r.isError, started), images: r.images }
  } catch (e) {
    if (isAbort(e)) throw e
    return toolMessage(run, call, `ERROR: TOOL_FAILED: ${redact(toOneLine(e))}`, true, started)
  }
}

/** The screen, the screenshot size and the way of counting coordinates, for the control section of the system prompt. */
function controlPromptInfo(run: ActiveRun, settings: Settings): { displayLabel: string; imgW: number; imgH: number; coordMode: 'pixels' | 'norm1000' } | undefined {
  if (run.mode !== 'control') return undefined
  const { display, geometry } = displayGeometry(settings.control.displayId, settings.control.screenshotLongSide)
  return {
    displayLabel: listDisplays().find((d) => d.id === display.id)?.label ?? 'the screen', imgW: geometry.imgW, imgH: geometry.imgH, coordMode: settings.control.coordMode
  }
}

/** The agent loop of PLAN §9.2. Without tools every run is a single step. */
export async function runAgent(deps: LoopDeps, run: ActiveRun, chat: Chat): Promise<void> {
  const settings = deps.settings.get()
  const rec: RunRecord = {
    id: run.runId, mode: run.mode, status: 'running', startedAt: now(), endedAt: null, steps: 0, toolCalls: 0,
    tasks: [], usage: zeroUsage(), lastMessageId: null, error: null
  }
  chat.runs.push(rec)
  emit(run, { type: 'run_started', run: rec })
  let capped = false
  let textModeNotice = false
  try {
    if (run.mode === 'control') await controlSession.start(run, settings)      // red bar, stop key, the app window out of the way
    for (;;) {
      if (run.abort.signal.aborted) throw abortError()
      if (rec.steps >= settings.agent.maxSteps) capped = true
      rec.steps++

      if (providerOf(chat.model) === 'openrouter') await ensureCatalog()   // so the real abilities are used, not the guess made before the list is loaded
      const caps = getModelCaps(chat.model)
      const project = chat.projectId ? deps.projects.get(chat.projectId) ?? null : null   // looked up every step: edits to the project count at once
      const tools = caps.tools ? getToolDefs({ mode: run.mode, vision: caps.vision }) : []   // same list on the capped step (keeps the cache prefix)
      if (tools.length === 0 && rec.steps === 1 && run.mode === 'chat') notice(run, 'info', "This model can't use tools, so it can only chat.")
      await summarizeIfNeeded(deps, run, chat, rec, caps, project, tools.map((t) => t.function.name), Math.ceil(JSON.stringify(tools).length / 3))
      if (capped) {
        appendSystemNote(run, chat, `Step limit of ${settings.agent.maxSteps} reached. Do not call tools. Briefly summarize what is done and what remains.`)
      }
      const thinking: ThinkingLevel = run.forceThinkingOff ? 'off' : chat.thinking
      const body = buildChatRequest({
        model: chat.model, thinking, temperature: settings.temperature, maxOutputTokens: settings.maxOutputTokens,
        messages: await buildApiMessages(chat, settings, caps, project, {
          mode: run.mode, offeredTools: tools.map((t) => t.function.name), control: controlPromptInfo(run, settings)
        }),
        tools, toolChoice: capped ? 'none' : undefined, caps
      })

      const msg = newAssistantMessage(run, chat, thinking)
      let result: StreamResult
      try {
        result = await streamChatWithRetry(body, run.abort.signal, {
          onReasoning: (d) => { msg.reasoning += d; emit(run, { type: 'reasoning_delta', messageId: msg.id, delta: d }) },
          onText: (d) => { msg.text += d; emit(run, { type: 'text_delta', messageId: msg.id, delta: d }) },
          onToolCallStart: (index, id, name) => emit(run, { type: 'tool_call_started', messageId: msg.id, index, toolCallId: id, name })
        }, (attempt, delayMs, reason) => emit(run, { type: 'retrying', attempt, delayMs, reason }))
      } catch (e) {
        if (isAbort(e)) {
          msg.status = 'stopped'
          msg.toolCalls = []
          emit(run, { type: 'assistant_done', message: msg })
          throw e
        }
        if (isImageRejection(e, body)) {                                              // PLAN §12.4
          deps.settings.update({ modelCaps: { [chat.model]: setModelVision(chat.model, false) } })
          notice(run, 'warn', "This model can't read images, so they were left out. The text was sent.")
          removeMessage(run, chat, msg)
          rec.steps--
          continue                                                                    // the step is repeated without the images
        }
        if (isReasoningRule400(e) && thinking !== 'off' && !run.forceThinkingOff) {   // U4
          run.forceThinkingOff = true
          removeMessage(run, chat, msg)
          rec.steps--
          notice(run, 'warn', 'Thinking was turned off for this reply because of an API history rule.')
          continue
        }
        const failure = isForeignThinking400(e, chat.model) ? new DeepSeekError('http', 400, FOREIGN_THINKING, e.apiMessage) : e   // OR-U5
        msg.status = 'error'
        msg.error = toOneLine(failure)
        emit(run, { type: 'assistant_done', message: msg })
        throw failure
      }

      const orPrice = providerOf(chat.model) === 'openrouter' ? catalogPrice(chat.model) : undefined   // OR §7.4: only used when the API sends no cost
      const usage = usageFromApi(result.usage, chat.model, new Date(), settings.pricing, orPrice)
      Object.assign(msg, {
        text: result.text, reasoning: result.reasoning, toolCalls: capped ? [] : result.toolCalls,   // on the capped step tool calls are ignored
        finishReason: result.finishReason, status: 'done' as const, usage, timing: result.timing, servedBy: result.servedBy
      })
      const details = detailsToKeep(result.reasoningDetails, result.reasoningPieces)               // OR §5.6: the thinking to send back after a tool call
      if (details) msg.reasoningDetails = details
      if (REASONING_DETAILS_MODE === 'text' && result.reasoningDetails.length > 0 && !textModeNotice) {
        textModeNotice = true
        notice(run, 'warn', THINKING_NOT_PASSED_BACK)                                              // OR-U2, second fallback
      }
      addUsage(rec.usage, usage)
      addUsage(chat.usage, usage)
      await deps.chats.save(chat)
      emit(run, { type: 'assistant_done', message: msg })
      emit(run, { type: 'usage', run: rec.usage, chat: chat.usage })
      deps.stats.recordReply(chat.model, { usage, timing: result.timing, servedBy: result.servedBy })   // OR §7.2: titles and summaries are not replies
      finishReasonNotice(run, result.finishReason, providerOf(chat.model))

      if (capped || msg.toolCalls.length === 0) break

      for (const call of msg.toolCalls) {   // in order, one at a time
        if (run.abort.signal.aborted) {
          writeStoppedResults(run, chat, msg, call)
          throw abortError()
        }
        rec.toolCalls++
        let tm: ToolMessage
        try {
          tm = await executeOneCall(run, chat, rec, settings, workingFolderOf(settings, project), caps.vision, call)
        } catch (e) {
          if (isAbort(e)) writeStoppedResults(run, chat, msg, call)    // this call and the ones after it: "Stopped by user."
          throw e
        }
        chat.messages.push(tm)
        await deps.chats.save(chat)
        emit(run, { type: 'tool_result', message: tm })
        void appendActivity({
          ts: tm.createdAt, chatId: chat.id, runId: run.runId, tool: call.name, args: call.argumentsJson,
          ok: !tm.isError, durationMs: tm.durationMs, result: tm.content
        }).catch((e) => log.warn('Could not write the activity log:', toOneLine(e)))
      }
    }
    rec.status = capped ? 'capped' : 'done'
    deps.stats.recordRun(chat.model, rec.usage.costUsd)
  } catch (e) {
    rec.status = isAbort(e) ? 'stopped' : 'error'
    if (!isAbort(e)) {
      rec.error = toOneLine(e)
      notice(run, 'error', rec.error)
    }
  } finally {
    if (run.mode === 'control') await controlSession.end(run).catch((e) => log.warn('Could not end the control session:', toOneLine(e)))
    rec.endedAt = now()
    chat.updatedAt = rec.endedAt
    rec.lastMessageId = chat.messages[chat.messages.length - 1]?.id ?? null
    try {
      await deps.chats.save(chat)
    } catch (e) {
      log.error('Could not save the chat:', toOneLine(e))
    }
    emit(run, { type: 'run_finished', run: rec })
    registry.end(run.runId)
    // After the first reply that has some text, name the chat (not awaited).
    if (chat.titleSource === 'pending' && rec.status !== 'error' && chat.messages.some((m) => m.role === 'assistant' && m.text)) {
      void autoTitle(deps, chat).catch((e) => log.warn('Chat title failed:', toOneLine(e)))
    }
  }
}
