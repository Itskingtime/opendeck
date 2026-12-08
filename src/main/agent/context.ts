import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { Settings } from '@shared/settings'
import type { Chat, FileRef, ImageRef, Message, ModelCaps, Project, RunMode } from '@shared/types'
import type { ApiContentPart, ApiMessage } from '../deepseek/request'
import { imageToDataUrl } from '../images/process'
import { fromRel } from '../paths'
import { buildSystemPrompt, type PromptOptions } from './prompt'

export interface BuildContext {
  mode: RunMode
  /** Names of the tools offered in this request (the system prompt leaves out lines about other tools). */
  offeredTools: string[]
  /** Take control: the screen and screenshot size for the control section of the system prompt. */
  control?: PromptOptions['control']
  now?: Date
}

const OMITTED = '\n[screenshot omitted to save context]'

/** Where relative paths resolve: the project's folder, else the default working folder, else the home folder. */
export function workingFolderOf(settings: Settings, project: Project | null): string {
  return project?.workingFolder || settings.defaultWorkingFolder || homedir()
}

export const IMAGE_TOKEN_ESTIMATE = 1100
/** After a summary, the newest messages that stay as they are make up about this share of the context limit. */
export const KEEP_FRACTION = 0.3
const PROJECT_INLINE_LIMIT = 60_000

/**
 * A deliberately high guess of the tokens in a request (PLAN §10.2): characters / 3 for all text (system, content,
 * reasoning_content and tool arguments), 1100 per picture and 4 per message, rounded up. With a 1M window this only
 * triggers a summary early, never late.
 */
export function estimateTokens(messages: ApiMessage[]): number {
  let chars = 0
  let extra = 0
  const count = (c: string | ApiContentPart[] | null): void => {
    if (c === null) return
    if (typeof c === 'string') chars += c.length
    else for (const p of c) { if (p.type === 'text') chars += p.text.length; else extra += IMAGE_TOKEN_ESTIMATE }
  }
  for (const m of messages) {
    extra += 4
    count(m.content)
    if (m.role === 'assistant') {
      chars += (m.reasoning_content ?? '').length + (m.reasoning_details ? JSON.stringify(m.reasoning_details).length : 0)
      for (const c of m.tool_calls ?? []) chars += c.function.arguments.length
    }
  }
  return Math.ceil(chars / 3) + extra
}

/** The same guess for one stored message (used to pick where to cut). */
export function estimateMessageTokens(m: Message): number {
  let chars = 0
  let pictures = 0
  if (m.role === 'user') {
    chars = m.text.length + m.files.reduce((n, f) => n + f.chars, 0)
    pictures = m.images.length + m.files.reduce((n, f) => n + f.pageImages.length, 0)
  } else if (m.role === 'assistant') {
    chars = m.text.length + m.reasoning.length + m.toolCalls.reduce((n, c) => n + c.argumentsJson.length, 0)
  } else {
    chars = m.content.length
    pictures = m.images.length
  }
  return Math.ceil(chars / 3) + pictures * IMAGE_TOKEN_ESTIMATE + 4
}

/** Index of the first message that no summary covers yet. */
export function summaryStart(chat: Chat): number {
  const newest = chat.summaries[chat.summaries.length - 1]
  return newest ? chat.messages.findIndex((m) => m.id === newest.coversThroughMessageId) + 1 : 0
}

/**
 * Where to cut when summarizing (PLAN §10.3): the index of the first message to KEEP, or null when there is nothing to summarize.
 * The kept tail is about 30% of `limit`; the cut moves forward to a user message (else an assistant message) and is never a
 * tool message, so a tool call and its results are never split.
 */
export function chooseSummaryCut(chat: Chat, limit: number): number | null {
  const msgs = chat.messages
  const start = summaryStart(chat)
  let tail = msgs.length
  for (let kept = 0; tail > start && kept < limit * KEEP_FRACTION;) kept += estimateMessageTokens(msgs[--tail])
  const firstOf = (role: Message['role']): number => {
    for (let i = tail; i < msgs.length; i++) if (msgs[i].role === role) return i
    return -1
  }
  let cut = firstOf('user')
  if (cut < 0) cut = firstOf('assistant')
  if (cut < 0) for (let i = tail - 1; i >= start && cut < 0; i--) if (msgs[i].role !== 'tool') cut = i   // nothing after the tail: cut just before it
  return cut > start ? cut : null
}

const asParts = (c: string | ApiContentPart[]): ApiContentPart[] => (typeof c === 'string' ? [{ type: 'text', text: c }] : c)

function mergeContent(a: string | ApiContentPart[], b: string | ApiContentPart[]): string | ApiContentPart[] {
  if (typeof a === 'string' && typeof b === 'string') return `${a}\n\n${b}`
  return [...asParts(a), ...asParts(b)]
}

/** The attached files of a message as <file> blocks in front of its text (PLAN §10.1). A scanned PDF is seen through its page pictures. */
export async function filesBlock(files: FileRef[], scannedNote = '(scanned; see page images)'): Promise<string> {
  let out = ''
  for (const f of files) {
    let body: string
    if (f.scanned) {
      body = scannedNote
    } else {
      try {
        body = await readFile(fromRel(f.textPath), 'utf8')
      } catch {
        body = '(the text of this file is missing)'
      }
      if (f.truncated) body += '\n(The rest of this file is cut: it was longer than 200,000 characters.)'
    }
    const pages = f.pages ? ` pages="${f.pages}"` : ''
    out += `<file name="${f.name.replace(/"/g, "'")}" kind="${f.kind}"${pages}>\n${body}\n</file>\n\n`
  }
  return out
}

/** Project files are written into the prompt when they are short (60,000 characters in all); otherwise they are listed with their paths (PLAN §13.2). */
export async function projectPromptParts(project: Project): Promise<{ name: string; instructions: string; files: string }> {
  let files = ''
  if (project.files.length > 0) {
    const total = project.files.reduce((n, f) => n + f.chars, 0)
    if (total <= PROJECT_INLINE_LIMIT) {
      files = (await filesBlock(project.files, '(scanned PDF: it has no text layer)')).trimEnd()
    } else {
      files = [
        'These files are long, so they are not written out here. Read them with read_file when you need them:',
        ...project.files.map((f) => `- ${f.name} (${f.chars} chars): ${fromRel(f.textPath)}`)
      ].join('\n')
    }
  }
  return { name: project.name, instructions: project.instructions, files }
}

async function toImagePart(img: ImageRef): Promise<ApiContentPart> {
  return { type: 'image_url', image_url: { url: await imageToDataUrl(img) } }
}

/**
 * The messages for one request (PLAN §10.1). Images go in as data URLs when the model can read them; otherwise they are
 * replaced by a note. Only the newest `keepScreenshots` tool results keep their pictures. Consecutive user messages are merged.
 * Files, summaries and screenshots of older steps are handled by the stages that add them.
 */
export async function buildApiMessages(chat: Chat, settings: Settings, caps: ModelCaps, project: Project | null, ctx: BuildContext): Promise<ApiMessage[]> {
  const projectInfo = project ? await projectPromptParts(project) : undefined
  const out: ApiMessage[] = [{
    role: 'system',
    content: buildSystemPrompt({
      now: ctx.now ?? new Date(),
      settings,
      workingFolder: workingFolderOf(settings, project),
      offeredTools: ctx.offeredTools,
      project: projectInfo,
      control: ctx.control,
      summary: chat.summaries[chat.summaries.length - 1]?.text
    })
  }]
  const pushUser = (content: string | ApiContentPart[]): void => {
    const last = out[out.length - 1]
    if (last.role === 'user') last.content = mergeContent(last.content, content)
    else out.push({ role: 'user', content })
  }

  const msgs = chat.messages.slice(summaryStart(chat))     // what the newest summary covers is not sent again
  // A tool call that never got a result (the app was closed in the middle of it) would make the API refuse every later request.
  const answered = new Set(msgs.flatMap((m) => (m.role === 'tool' ? [m.toolCallId] : [])))
  const withImages = msgs.flatMap((m, i) => (m.role === 'tool' && m.images.length > 0 ? [i] : []))
  const keep = new Set(settings.control.keepScreenshots > 0 ? withImages.slice(-settings.control.keepScreenshots) : [])
  let pending: ApiContentPart[] = []                       // U3 fallback: pictures of a tool group, sent right after the group
  const flush = (): void => {
    if (pending.length) pushUser([{ type: 'text', text: '[Images from tool results]' }, ...pending])
    pending = []
  }

  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (m.role !== 'tool') flush()
    if (m.role === 'user') {
      const images = [...m.images, ...m.files.flatMap((f) => f.pageImages)]
      const text = (await filesBlock(m.files)) + m.text
      if (images.length === 0) pushUser(text)
      else if (caps.vision) {
        const parts = await Promise.all(images.map(toImagePart))
        pushUser(text ? [{ type: 'text', text }, ...parts] : parts)
      } else {
        pushUser([text, `[${images.length} image(s) attached, but the current model cannot read images.]`].filter(Boolean).join('\n\n'))
      }
    } else if (m.role === 'assistant') {
      if (m.text === '' && m.toolCalls.length === 0) continue
      // OR §5.6: an OpenRouter model gets its own thinking back unchanged; every other case sends the thinking as text
      const sendDetails = caps.provider === 'openrouter' && m.model === chat.model && !!m.reasoningDetails?.length
      out.push({
        role: 'assistant',
        content: m.text || null,
        ...(sendDetails ? { reasoning_details: m.reasoningDetails } : { reasoning_content: m.reasoning ?? '' }),
        ...(m.toolCalls.length
          ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: c.argumentsJson } })) }
          : {})
      })
      for (const c of m.toolCalls) {
        if (!answered.has(c.id)) out.push({ role: 'tool', tool_call_id: c.id, content: 'ERROR: INTERRUPTED: This call was cut off before it finished, so it has no result.' })
      }
    } else {
      let content: string | ApiContentPart[] = m.content
      if (m.images.length > 0) {
        if (caps.vision && keep.has(i)) {
          const parts = await Promise.all(m.images.map(toImagePart))
          // OpenRouter does not say that every provider accepts pictures in a tool message, so there they follow in a user message (OR §5.5)
          if (settings.images.toolImagesAsUserMessage || caps.provider === 'openrouter') pending.push(...parts)
          else content = [{ type: 'text', text: m.content }, ...parts]
        } else {
          content = m.content + OMITTED
        }
      }
      out.push({ role: 'tool', tool_call_id: m.toolCallId, content })
    }
  }
  flush()
  return out
}
