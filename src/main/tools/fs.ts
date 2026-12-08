import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import sharp from 'sharp'
import { ingestImage } from '../images/process'
import { nodeErrorCode, toolErr, toolOk, type ToolContext, type ToolResult } from './schemas'

const MAX_FILE_BYTES = 50 * 1024 * 1024
const MAX_OUTPUT_CHARS = 50_000
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', 'out', 'dist'])

/** Absolute paths stay as they are; relative ones resolve against the working folder. `~` is the home folder. */
export function resolveUserPath(p: string, workingFolder: string): string {
  const cleaned = p.trim().replace(/^["']+|["']+$/g, '')
  if (cleaned === '~' || cleaned.startsWith('~/') || cleaned.startsWith('~\\')) return normalize(join(homedir(), cleaned.slice(1)))
  return isAbsolute(cleaned) ? normalize(cleaned) : resolve(workingFolder, cleaned)
}

function fsError(e: unknown, abs: string): ToolResult {
  const code = nodeErrorCode(e)
  if (code === 'NOT_FOUND') return toolErr(code, `${abs} does not exist.`)
  if (code === 'ACCESS_DENIED') return toolErr(code, `Access to ${abs} was denied.`)
  return toolErr(code, (e as Error).message.split('\n')[0])
}

/** `File: <path> (lines A-B of N)` and the lines as `<n>| <text>`; at most 50,000 characters. */
function pageOfLines(abs: string, text: string, startLine: number, maxLines: number): ToolResult {
  const lines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()      // the newline at the end is not another line
  const total = text === '' ? 0 : lines.length
  if (total === 0) return toolOk(`File: ${abs} (empty)`)
  if (startLine > total) return toolErr('BAD_ARGS', `start_line ${startLine} is past the end; the file has ${total} lines.`)

  const end = Math.min(total, startLine + maxLines - 1)
  const out: string[] = []
  let used = 0
  let last = startLine - 1
  let cut = false
  for (let n = startLine; n <= end; n++) {
    let line = `${n}| ${lines[n - 1]}`
    if (used + line.length + 1 > MAX_OUTPUT_CHARS) {
      if (out.length > 0) {
        cut = true
        break
      }
      line = line.slice(0, MAX_OUTPUT_CHARS)                                 // one enormous line: keep its beginning
      cut = true
    }
    out.push(line)
    used += line.length + 1
    last = n
  }
  const header = `File: ${abs} (lines ${startLine}-${last} of ${total})`
  const footer = cut ? `\n... (truncated; continue with start_line=${last + 1})` : ''
  return toolOk(`${header}\n${out.join('\n')}${footer}`)
}

async function readImageFile(abs: string, ctx: ToolContext): Promise<ToolResult> {
  if (!ctx.vision) return toolErr('NO_VISION', 'The current model cannot read images. Pick a model that can (the model list shows "images").')
  const bytes = await readFile(abs)
  const original = await sharp(bytes).metadata().catch(() => null)
  try {
    const ref = await ingestImage(ctx.chatId, basename(abs), bytes, ctx.settings.images)
    return toolOk(`Image ${basename(abs)}, ${original?.width ?? '?'}x${original?.height ?? '?'} (sent as ${ref.width}x${ref.height})`, [ref])
  } catch (e) {
    return toolErr('FAILED', (e as Error).message)
  }
}

export async function readFileTool(args: { path: string; start_line?: number; max_lines?: number }, ctx: ToolContext): Promise<ToolResult> {
  const abs = resolveUserPath(args.path, ctx.workingFolder)
  let info
  try {
    info = await stat(abs)
  } catch (e) {
    return fsError(e, abs)
  }
  if (info.isDirectory()) return toolErr('BAD_ARGS', `${abs} is a folder. Use list_folder.`)
  if (info.size > MAX_FILE_BYTES) return toolErr('TOO_LARGE', `${basename(abs)} is larger than 50 MB.`)

  const ext = extname(abs).toLowerCase()
  try {
    if (IMAGE_EXTENSIONS.has(ext)) return await readImageFile(abs, ctx)
    const startLine = args.start_line ?? 1
    const maxLines = args.max_lines ?? 400
    if (ext === '.pdf' || ext === '.docx') {
      if (!ctx.extractText) return toolErr('FAILED', 'Reading PDF and Word files is not available yet.')
      const extracted = await ctx.extractText(abs)
      const page = pageOfLines(abs, extracted.text, startLine, maxLines)
      return extracted.scanned && !page.isError
        ? { ...page, content: `${page.content}
(This PDF has no text layer. Ask the user to attach it in the chat to view it as images.)` }
        : page
    }
    const buf = await readFile(abs)
    if (buf.subarray(0, 8192).includes(0)) return toolErr('BINARY', `${basename(abs)} is not a text file.`)
    return pageOfLines(abs, buf.toString('utf8'), startLine, maxLines)
  } catch (e) {
    return fsError(e, abs)
  }
}

export async function writeFileTool(args: { path: string; content: string; mode?: 'overwrite' | 'append' }, ctx: ToolContext): Promise<ToolResult> {
  const abs = resolveUserPath(args.path, ctx.workingFolder)
  let existed = false
  try {
    existed = !(await stat(abs)).isDirectory()
    if (!existed) return toolErr('BAD_ARGS', `${abs} is a folder, not a file.`)
  } catch {
    // does not exist yet
  }
  try {
    await mkdir(dirname(abs), { recursive: true })
    const data = Buffer.from(args.content, 'utf8')                           // UTF-8 without BOM
    if (args.mode === 'append') await appendFile(abs, data)
    else await writeFile(abs, data)
    const how = args.mode === 'append' ? 'appended' : existed ? 'overwritten' : 'created'
    return toolOk(`Wrote ${data.length} bytes to ${abs} (${how}).`)
  } catch (e) {
    return fsError(e, abs)
  }
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}

function dateText(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export async function listFolderTool(args: { path: string; recursive?: boolean; max_entries?: number }, ctx: ToolContext): Promise<ToolResult> {
  const root = resolveUserPath(args.path, ctx.workingFolder)
  const limit = args.max_entries ?? 300
  const lines: string[] = []
  let truncated = false

  async function walk(dir: string, depth: number): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true })
    const sorted = (list: typeof entries): typeof entries => list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    const folders = sorted(entries.filter((e) => e.isDirectory()))
    const files = sorted(entries.filter((e) => !e.isDirectory()))
    for (const folder of folders) {
      if (lines.length >= limit) { truncated = true; return }
      lines.push(`${relative(root, join(dir, folder.name))}/`)                // relative path with \ for nested entries
      if (args.recursive && depth < 3 && !SKIPPED_FOLDERS.has(folder.name)) await walk(join(dir, folder.name), depth + 1)
      if (truncated) return
    }
    for (const file of files) {
      if (lines.length >= limit) { truncated = true; return }
      let size = 0
      let modified = new Date(0)
      try {
        const info = await stat(join(dir, file.name))
        size = info.size
        modified = info.mtime
      } catch {
        // a file that vanished or cannot be read is still listed
      }
      lines.push(`${relative(root, join(dir, file.name))}  ${sizeText(size)}  ${dateText(modified)}`)
    }
  }

  try {
    if (!(await stat(root)).isDirectory()) return toolErr('BAD_ARGS', `${root} is a file. Use read_file.`)
    await walk(root, 0)
  } catch (e) {
    return fsError(e, root)
  }
  const note = `(${lines.length} entries${truncated ? ', truncated' : ''})`
  return toolOk(lines.length ? `${lines.join('\n')}\n${note}` : `${root} is empty.\n${note}`)
}
