import { app, dialog } from 'electron'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { AssistantMessage, Chat, ImageRef, ToolMessage } from '@shared/types'
import { redact } from '../env'
import { fromRel } from '../paths'
import { getMainWindow } from '../window'

const TOOL_RESULT_LIMIT = 4000

const safeName = (s: string): string => s.replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)

/** A code fence that is longer than any run of backticks inside the text. */
function fenced(text: string, lang = ''): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((m) => m.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${lang}\n${text}\n${fence}`
}

function toolBlock(call: AssistantMessage['toolCalls'][number], result: ToolMessage | undefined): string {
  let args = call.argumentsJson
  try {
    args = JSON.stringify(JSON.parse(call.argumentsJson), null, 2)
  } catch {
    // keep the text as the model sent it
  }
  const shown = result
    ? result.content.length > TOOL_RESULT_LIMIT ? `${result.content.slice(0, TOOL_RESULT_LIMIT)}\n… (cut)` : result.content
    : '(no result)'
  return `<details><summary>Tool: ${call.name}</summary>\n\n${fenced(args, 'json')}\n\n${fenced(shown)}\n\n</details>`
}

/** The chat as Markdown (PLAN §3.3 format). `imageLink` gives the relative link for a picture of a user message. */
export function renderMarkdown(chat: Chat, imageLink: (img: ImageRef) => string, exportedOn: Date = new Date()): string {
  const tokens = chat.usage.promptTokens + chat.usage.completionTokens
  const out: string[] = [
    `# ${chat.title}`,
    `Exported ${exportedOn.toISOString().slice(0, 10)} · model ${chat.model} · ${tokens.toLocaleString('en-US')} tokens · $${chat.usage.costUsd.toFixed(4)}`
  ]
  const results = new Map<string, ToolMessage>()
  for (const m of chat.messages) if (m.role === 'tool') results.set(m.toolCallId, m)

  for (const m of chat.messages) {
    if (m.role === 'user') {
      if (m.meta === 'system_note') {
        out.push(`> ${m.text}`)
        continue
      }
      const section = ['## You']
      if (m.text) section.push(m.text)
      for (const img of m.images) section.push(`![${img.origName}](${imageLink(img)})`)
      if (m.files.length) section.push(m.files.map((f) => `- ${f.name}`).join('\n'))
      out.push(section.join('\n\n'))
    } else if (m.role === 'assistant') {
      const section = ['## Assistant']
      if (m.reasoning) section.push(`<details><summary>Thinking</summary>\n\n${m.reasoning}\n\n</details>`)
      if (m.text) section.push(m.text)
      for (const call of m.toolCalls) section.push(toolBlock(call, results.get(call.id)))
      out.push(section.join('\n\n'))
    }
  }
  return out.join('\n\n') + '\n'
}

/**
 * Writes the chat to <name>.md and copies the original of each picture into <name>_images\ beside it, named
 * `<n>-<origName>`. Without `targetFile` a save dialog asks where; the result is null when it was cancelled.
 */
export async function exportChatMarkdown(chat: Chat, targetFile?: string): Promise<{ file: string } | null> {
  let file = targetFile
  if (!file) {
    const options = {
      title: 'Export chat to Markdown',
      defaultPath: join(app.getPath('documents'), `${safeName(chat.title) || 'chat'}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    }
    const win = getMainWindow()
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    file = picked.filePath
  }

  const name = basename(file, extname(file))
  const imagesFolder = `${name}_images`
  const links = new Map<string, string>()
  let n = 0
  for (const m of chat.messages) {
    if (m.role !== 'user') continue
    for (const img of m.images) {
      n++
      links.set(img.id, `${n}-${safeName(img.origName) || 'image'}`)
    }
  }

  await mkdir(dirname(file), { recursive: true })
  if (links.size) await mkdir(join(dirname(file), imagesFolder), { recursive: true })
  for (const m of chat.messages) {
    if (m.role !== 'user') continue
    for (const img of m.images) await copyFile(fromRel(img.origPath), join(dirname(file), imagesFolder, links.get(img.id)!))
  }
  const text = renderMarkdown(chat, (img) => `${imagesFolder}/${encodeURI(links.get(img.id) ?? img.origName)}`)
  await writeFile(file, redact(text), 'utf8')
  return { file }
}
