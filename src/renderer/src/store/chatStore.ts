import { create } from 'zustand'
import type { RunEvent } from '@shared/events'
import type { Chat, ChatIndexEntry, FileRef, ImageRef, Message, Owner, PlanDecision, Question, QuestionAnswer, ThinkingLevel, ToolMessage, UserMessage } from '@shared/types'
import { addImageFiles, IMAGE_TYPES } from '../lib/attachments'
import { oneLineError, sortChats, upsertEntry } from '../lib/format'
import { renderPdfPages } from '../lib/pdfRender'
import { usePreviewStore } from './previewStore'
import { useUiStore } from './uiStore'

export interface NoticeItem { id: number; level: 'info' | 'warn' | 'error'; text: string; afterMessageId: string | null }
export interface ThinkTime { start: number; end: number | null }
/** A card the loop is waiting on: the questions of an ask_user call, or a plan that needs a decision. Keyed by tool call id. */
export interface PendingCard { chatId: string; runId: string; questions?: Question[] }

interface ChatState {
  chat: Chat | null                       // the open chat (a copy of the main process's live one)
  entries: ChatIndexEntry[]               // the sidebar list
  runs: Record<string, string>            // chatId -> runId for every reply that is running
  runId: string | null                    // the reply that is running in the open chat
  sending: boolean                        // between pressing Send and the run starting
  notices: NoticeItem[]                   // inline notes in the transcript; never saved
  retrying: { attempt: number } | null
  error: string | null                    // shown in the red error bar
  thinkTimes: Record<string, ThinkTime>   // when thinking started and ended, per assistant message
  draftImages: ImageRef[]                 // pictures waiting in the composer
  draftFiles: FileRef[]                   // files waiting in the composer
  processingFiles: number                 // files that are still being read (Send waits for them)
  toolResults: Record<string, ToolMessage> // tool call id -> its result, so a tool block finds it fast
  liveOutput: Record<string, string>      // tool call id -> output of a command that is still running
  pendingQuestions: Record<string, PendingCard>   // ask_user calls that wait for answers (every chat, not only the open one)
  pendingPlans: Record<string, PendingCard>       // set_plan calls that wait for a decision
  answerQuestions(toolCallId: string, answers: QuestionAnswer[]): Promise<boolean>
  decidePlan(toolCallId: string, decision: PlanDecision): Promise<boolean>
  addImages(files: File[]): Promise<void>
  addFiles(files: File[]): Promise<void>
  /** Pictures and other files from the clip button, drag and drop or paste. */
  addAttachments(files: File[]): Promise<void>
  removeDraftImage(id: string): void
  removeDraftFile(id: string): void
  captureScreen(): Promise<void>
  open(chat: Chat): void
  openById(id: string): Promise<void>
  newChat(): Promise<void>
  newChatInProject(projectId: string | null): Promise<void>
  moveToProject(chatId: string, projectId: string | null): Promise<void>
  loadEntries(): Promise<void>
  renameChat(id: string, title: string): Promise<void>
  pinChat(id: string, pinned: boolean): Promise<void>
  removeChat(id: string): Promise<void>
  applyEvent(ev: RunEvent): void
  send(text: string): Promise<boolean>
  regenerate(): Promise<void>
  editResend(msg: UserMessage, text: string): Promise<void>
  stop(): Promise<void>
  setOptions(o: { model?: string; thinking?: ThinkingLevel }): Promise<void>
  fail(e: unknown): void
}

let noticeId = 0
const indexToolResults = (messages: Message[]): Record<string, ToolMessage> => {
  const out: Record<string, ToolMessage> = {}
  for (const m of messages) if (m.role === 'tool') out[m.toolCallId] = m
  return out
}
const mapMessage = (messages: Message[], id: string, f: (m: Message) => Message): Message[] =>
  messages.map((m) => (m.id === id ? f(m) : m))
const withoutRun = (map: Record<string, PendingCard>, runId: string): Record<string, PendingCard> =>
  Object.fromEntries(Object.entries(map).filter(([, p]) => p.runId !== runId))
const withoutCall = (map: Record<string, PendingCard>, toolCallId: string): Record<string, PendingCard> => {
  if (!(toolCallId in map)) return map
  const { [toolCallId]: _gone, ...rest } = map
  return rest
}

export const useChatStore = create<ChatState>((set, get) => ({
  chat: null,
  entries: [],
  runs: {},
  runId: null,
  sending: false,
  notices: [],
  retrying: null,
  error: null,
  thinkTimes: {},
  draftImages: [],
  draftFiles: [],
  processingFiles: 0,
  toolResults: {},
  liveOutput: {},
  pendingQuestions: {},
  pendingPlans: {},

  /** Sends the answers of a question card; the card turns read-only when the tool result comes back. */
  async answerQuestions(toolCallId, answers) {
    const pending = get().pendingQuestions[toolCallId]
    if (!pending) return false
    try {
      await window.api.run.answer(pending.runId, toolCallId, answers)
      return true
    } catch (e) {
      get().fail(e)
      return false
    }
  },

  async decidePlan(toolCallId, decision) {
    const pending = get().pendingPlans[toolCallId]
    if (!pending) return false
    try {
      await window.api.run.reviewPlan(pending.runId, toolCallId, decision)
      return true
    } catch (e) {
      get().fail(e)
      return false
    }
  },

  open(chat) {
    useUiStore.getState().showChat()
    set((s) => ({
      chat, runId: s.runs[chat.id] ?? null, sending: false, notices: [], retrying: null, error: null, thinkTimes: {}, draftImages: [], draftFiles: [],
      toolResults: indexToolResults(chat.messages), liveOutput: {}
    }))
  },

  /** Saves the pictures (checking count and size first) and puts them in the draft; problems show as a toast. */
  async addImages(files) {
    const chat = get().chat
    if (!chat || files.length === 0) return
    const limits = (await window.api.settings.get()).images
    const { added, problems } = await addImageFiles(files, chat.id, get().draftImages.length, limits)
    if (get().chat?.id !== chat.id) return                          // the user opened another chat meanwhile
    if (added.length) set((s) => ({ draftImages: [...s.draftImages, ...added] }))
    if (problems.length) useUiStore.getState().showToast(problems.join(' '))
  },

  removeDraftImage(id) {
    set((s) => ({ draftImages: s.draftImages.filter((i) => i.id !== id) }))
  },

  /**
   * Saves each file and reads its text (PLAN §13.1). A scanned PDF has its pages drawn as pictures here, in the window,
   * and sent back to be saved. Problems show as one toast.
   */
  async addFiles(files) {
    const chat = get().chat
    if (!chat || files.length === 0) return
    const owner: Owner = { kind: 'chat', id: chat.id }
    const problems: string[] = []
    for (const file of files) {
      if (file.size > 20 * 1024 * 1024) {
        problems.push(`${file.name} is larger than 20 MB.`)
        continue
      }
      set((s) => ({ processingFiles: s.processingFiles + 1 }))
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        let ref = await window.api.files.ingest(owner, file.name || 'file', bytes)
        if (ref.kind === 'pdf' && ref.scanned) {
          try {
            ref = await window.api.files.addPageImages(owner, ref.id, (await renderPdfPages(bytes)).pages)
          } catch (e) {
            problems.push(`Could not draw the pages of ${ref.name}: ${oneLineError(e)}`)
          }
        }
        if (get().chat?.id === chat.id) set((s) => ({ draftFiles: [...s.draftFiles, ref] }))
      } catch (e) {
        problems.push(oneLineError(e))
      } finally {
        set((s) => ({ processingFiles: s.processingFiles - 1 }))
      }
    }
    if (problems.length) useUiStore.getState().showToast([...new Set(problems)].join(' '))
  },

  async addAttachments(files) {
    const isImage = (f: File): boolean => IMAGE_TYPES.includes(f.type)
    await get().addImages(files.filter(isImage))
    await get().addFiles(files.filter((f) => !isImage(f)))
  },

  removeDraftFile(id) {
    set((s) => ({ draftFiles: s.draftFiles.filter((f) => f.id !== id) }))
  },

  /** The camera button: a picture of the screen (the window hides for a moment). */
  async captureScreen() {
    const chat = get().chat
    if (!chat) return
    const limits = (await window.api.settings.get()).images
    if (get().draftImages.length >= limits.maxPerMessage) {
      useUiStore.getState().showToast(`You can attach at most ${limits.maxPerMessage} images per message.`)
      return
    }
    try {
      const ref = await window.api.images.captureScreen(chat.id, null)
      set((s) => (s.chat?.id === chat.id ? { draftImages: [...s.draftImages, ref] } : {}))
    } catch (e) {
      useUiStore.getState().showToast(oneLineError(e))
    }
  },

  async openById(id) {
    if (get().chat?.id === id) {
      useUiStore.getState().showChat()                  // also leaves a project page
      useUiStore.getState().focusComposer()
      return
    }
    try {
      get().open(await window.api.chats.get(id))
      useUiStore.getState().focusComposer()
    } catch (e) {
      get().fail(e)
    }
  },

  /** Ctrl+N and the "New chat" button: a chat in the project whose page is open, else a plain one. */
  async newChat() {
    const ui = useUiStore.getState()
    await get().newChatInProject(ui.view === 'project' ? ui.openProjectId : null)
  },

  async newChatInProject(projectId) {
    const s = get()
    if (s.chat && s.chat.messages.length === 0 && !s.runId && s.chat.projectId === projectId) {      // already a blank chat: reuse it
      useUiStore.getState().showChat()
      useUiStore.getState().focusComposer()
      return
    }
    try {
      get().open(await window.api.chats.create(projectId))
      useUiStore.getState().focusComposer()
    } catch (e) {
      get().fail(e)
    }
  },

  async moveToProject(chatId, projectId) {
    try {
      await window.api.chats.setOptions(chatId, { projectId })     // the sidebar and the open chat follow through chat_updated
    } catch (e) {
      get().fail(e)
    }
  },

  async loadEntries() {
    try {
      set({ entries: sortChats(await window.api.chats.list()) })
    } catch (e) {
      get().fail(e)
    }
  },

  async renameChat(id, title) {
    try {
      const entry = await window.api.chats.rename(id, title)
      set((s) => ({ entries: upsertEntry(s.entries, entry), chat: s.chat?.id === id ? { ...s.chat, title: entry.title } : s.chat }))
    } catch (e) {
      get().fail(e)
    }
  },

  async pinChat(id, pinned) {
    try {
      const entry = await window.api.chats.pin(id, pinned)
      set((s) => ({ entries: upsertEntry(s.entries, entry) }))
    } catch (e) {
      get().fail(e)
    }
  },

  async removeChat(id) {
    try {
      await window.api.chats.remove(id)
    } catch (e) {
      get().fail(e)
      return
    }
    const remaining = get().entries.filter((e) => e.id !== id)
    set({ entries: remaining })
    if (get().chat?.id !== id) return
    set({ chat: null })                                              // the open chat is gone: open the next one
    const next = remaining.find((e) => e.messageCount > 0) ?? remaining[0]
    if (next) await get().openById(next.id)
    else await get().newChat()
  },

  applyEvent(ev) {
    if (ev.type === 'chat_updated') {                                // concerns every chat, not only the open one
      set((s) => ({
        entries: upsertEntry(s.entries, ev.entry),
        chat: s.chat?.id === ev.entry.id
          ? { ...s.chat, title: ev.entry.title, pinned: ev.entry.pinned, projectId: ev.entry.projectId, updatedAt: ev.entry.updatedAt, usage: ev.entry.usage }
          : s.chat
      }))
      return
    }
    if (ev.type === 'run_started') set((s) => ({ runs: { ...s.runs, [ev.chatId]: ev.runId } }))
    if (ev.type === 'run_finished') {
      set((s) => {
        const runs = { ...s.runs }
        delete runs[ev.chatId]
        return { runs, pendingQuestions: withoutRun(s.pendingQuestions, ev.runId), pendingPlans: withoutRun(s.pendingPlans, ev.runId) }
      })
    }
    // Waiting cards belong to a run, not to the open chat, so they are tracked for every chat.
    if (ev.type === 'question') {
      set((s) => ({ pendingQuestions: { ...s.pendingQuestions, [ev.toolCallId]: { chatId: ev.chatId, runId: ev.runId, questions: ev.questions } } }))
    }
    if (ev.type === 'plan_review') {
      set((s) => ({ pendingPlans: { ...s.pendingPlans, [ev.toolCallId]: { chatId: ev.chatId, runId: ev.runId } } }))
    }
    if (ev.type === 'tool_result') {
      set((s) => ({ pendingQuestions: withoutCall(s.pendingQuestions, ev.message.toolCallId), pendingPlans: withoutCall(s.pendingPlans, ev.message.toolCallId) }))
    }

    const s = get()
    const chat = s.chat
    if (!chat || ev.chatId !== chat.id) return           // other events for other chats are ignored
    const withMessages = (messages: Message[]): Chat => ({ ...chat, messages })
    switch (ev.type) {
      case 'run_started':
        set({ runId: ev.runId, error: null, retrying: null, chat: { ...chat, runs: [...chat.runs.filter((r) => r.id !== ev.run.id), ev.run] } })
        break
      case 'tool_output':
        set({ liveOutput: { ...s.liveOutput, [ev.toolCallId]: (s.liveOutput[ev.toolCallId] ?? '') + ev.chunk } })
        break
      case 'message_created':
        if (!chat.messages.some((m) => m.id === ev.message.id)) set({ chat: withMessages([...chat.messages, ev.message]) })
        break
      case 'reasoning_delta': {
        const times = s.thinkTimes[ev.messageId] ? s.thinkTimes : { ...s.thinkTimes, [ev.messageId]: { start: Date.now(), end: null } }
        set({
          thinkTimes: times, retrying: null,
          chat: withMessages(mapMessage(chat.messages, ev.messageId, (m) => (m.role === 'assistant' ? { ...m, reasoning: m.reasoning + ev.delta } : m)))
        })
        break
      }
      case 'text_delta': {
        const t = s.thinkTimes[ev.messageId]
        const times = t && t.end === null ? { ...s.thinkTimes, [ev.messageId]: { ...t, end: Date.now() } } : s.thinkTimes
        set({
          thinkTimes: times, retrying: null,
          chat: withMessages(mapMessage(chat.messages, ev.messageId, (m) => (m.role === 'assistant' ? { ...m, text: m.text + ev.delta } : m)))
        })
        break
      }
      case 'assistant_done': {
        const exists = chat.messages.some((m) => m.id === ev.message.id)
        const messages = exists ? mapMessage(chat.messages, ev.message.id, () => ev.message) : [...chat.messages, ev.message]
        const t = s.thinkTimes[ev.message.id]
        const times = t && t.end === null ? { ...s.thinkTimes, [ev.message.id]: { ...t, end: Date.now() } } : s.thinkTimes
        set({
          chat: withMessages(messages), thinkTimes: times, retrying: null,
          error: ev.message.status === 'error' ? ev.message.error : s.error
        })
        if (ev.message.status === 'done') usePreviewStore.getState().autoOpen(ev.message.text)      // a finished page or picture opens the preview panel
        break
      }
      case 'tool_result':
        if (!chat.messages.some((m) => m.id === ev.message.id)) {
          set({ chat: withMessages([...chat.messages, ev.message]), toolResults: { ...s.toolResults, [ev.message.toolCallId]: ev.message } })
        }
        break
      case 'usage':
        set({ chat: { ...chat, usage: ev.chat } })
        break
      case 'summarized':                                   // a divider appears after the last message it covers
        set({ chat: { ...chat, summaries: [...chat.summaries.filter((x) => x.id !== ev.summary.id), ev.summary] } })
        break
      case 'tasks':                                        // the live task list of the run
        set({ chat: { ...chat, runs: chat.runs.map((r) => (r.id === ev.runId ? { ...r, tasks: ev.tasks } : r)) } })
        break
      case 'notice': {
        const afterMessageId = chat.messages.length ? chat.messages[chat.messages.length - 1].id : null
        set({ notices: [...s.notices, { id: ++noticeId, level: ev.level, text: ev.text, afterMessageId }] })
        break
      }
      case 'retrying':
        set({ retrying: { attempt: ev.attempt } })
        break
      case 'messages_truncated':
        set({ chat: withMessages(chat.messages.slice(0, ev.keepThroughIndex + 1)) })
        break
      case 'run_finished':
        set({
          runId: null, retrying: null, error: ev.run.status === 'error' && ev.run.error ? ev.run.error : s.error,
          chat: { ...chat, runs: [...chat.runs.filter((r) => r.id !== ev.run.id), ev.run] }
        })
        break
      default:
        break
    }
  },

  async send(text) {
    const s = get()
    if (!s.chat || s.runId || s.sending) return false
    set({ sending: true, error: null })
    try {
      await window.api.run.send({ chatId: s.chat.id, text, images: s.draftImages, files: s.draftFiles, mode: useUiStore.getState().takeControl ? 'control' : 'chat' })
      set({ draftImages: [], draftFiles: [] })
      return true
    } catch (e) {
      set({ error: oneLineError(e) })
      return false
    } finally {
      set({ sending: false })
    }
  },

  /** Answer the last user message again (also what Retry does). */
  async regenerate() {
    const s = get()
    if (!s.chat || s.runId || s.sending) return
    set({ sending: true, error: null })
    try {
      await window.api.run.regenerate(s.chat.id)
    } catch (e) {
      set({ error: oneLineError(e) })
    } finally {
      set({ sending: false })
    }
  },

  /** Replace a user message (and everything after it) with new text and send it. */
  async editResend(msg, text) {
    const s = get()
    if (!s.chat || s.runId || s.sending) return
    set({ sending: true, error: null })
    try {
      await window.api.run.editResend({ chatId: s.chat.id, userMessageId: msg.id, text, images: msg.images, files: msg.files })
    } catch (e) {
      set({ error: oneLineError(e) })
    } finally {
      set({ sending: false })
    }
  },

  async stop() {
    const { runId } = get()
    if (!runId) return
    try {
      await window.api.run.stop(runId)
    } catch (e) {
      get().fail(e)
      return
    }
    // Show the reply as stopped at once; assistant_done and run_finished follow from the main process.
    set((s) => {
      if (!s.chat) return {}
      const messages = s.chat.messages.map((m) => (m.role === 'assistant' && m.status === 'streaming' ? { ...m, status: 'stopped' as const } : m))
      return { chat: { ...s.chat, messages } }
    })
  },

  async setOptions(o) {
    const chat = get().chat
    if (!chat) return
    set({ chat: { ...chat, ...o } })                       // show the choice at once
    try {
      const saved = await window.api.chats.setOptions(chat.id, o)
      set((s) => (s.chat ? { chat: { ...s.chat, model: saved.model, thinking: saved.thinking } } : {}))
    } catch (e) {
      get().fail(e)
    }
  },

  fail(e) {
    set({ error: oneLineError(e) })
  }
}))
