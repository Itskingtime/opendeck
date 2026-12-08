import { MAX_TOOLS } from '@shared/constants'
import type { RunMode } from '@shared/types'
import type { ApiTool } from '../deepseek/request'
import { redact } from '../env'
import { mcpManager } from '../mcp/manager'
import { listFolderTool, readFileTool, writeFileTool } from './fs'
import { runShell, shellOutput, shellStop } from './shell'
import { computerTool } from './computer'
import { takeScreenshot } from './screenshot'
import { TOOL_SCHEMAS, toolErr, type ToolContext, type ToolResult } from './schemas'
import { validateArgs } from './validate'
import { fetchUrl, webSearch } from './web'

export type { ToolContext, ToolResult } from './schemas'

/** The order in which tools are offered. It never changes, so the start of every request stays the same (cache hits). */
const ORDER = [
  'read_file', 'write_file', 'list_folder', 'run_shell', 'shell_output', 'shell_stop', 'fetch_url', 'web_search',
  'ask_user', 'set_plan', 'update_tasks', 'take_screenshot', 'computer'
]

/** The tools that are finished and offered to the model. Each later stage adds its own. */
const OFFERED = new Set<string>([
  'read_file', 'write_file', 'list_folder', 'run_shell', 'shell_output', 'shell_stop', 'fetch_url', 'web_search', 'ask_user', 'set_plan', 'update_tasks',
  'take_screenshot', 'computer'
])

export function offerTools(...names: string[]): void {
  for (const n of names) OFFERED.add(n)
}

/** The tool list of one request (PLAN §11.3): finished tools in the fixed order, take_screenshot only with vision, computer only in control mode. */
export function getToolDefs(ctx: { mode: RunMode; vision: boolean }): ApiTool[] {
  const builtin = ORDER.filter((name) => OFFERED.has(name) && (name !== 'take_screenshot' || ctx.vision) && (name !== 'computer' || ctx.mode === 'control'))
    .map((name) => TOOL_SCHEMAS.find((t) => t.name === name)!)
    .map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }))
  return [...builtin, ...mcpManager.toolDefs(MAX_TOOLS - builtin.length)]      // the built-in tools first, then the MCP tools by name, 128 in all at most (U6)
}

type Handler = (args: never, ctx: ToolContext) => Promise<ToolResult>
const HANDLERS: Record<string, Handler> = {
  read_file: readFileTool as Handler,
  write_file: writeFileTool as Handler,
  list_folder: listFolderTool as Handler,
  run_shell: runShell as Handler,
  shell_output: shellOutput as Handler,
  shell_stop: shellStop as Handler,
  take_screenshot: takeScreenshot as Handler,
  computer: computerTool as Handler,
  fetch_url: fetchUrl as Handler,
  web_search: ((args: { query: string; max_results?: number }, ctx: ToolContext) => webSearch(args, ctx.settings.web, ctx.signal)) as Handler
}

/** Checks the arguments, runs the tool and returns its result with the API key removed. Only a Stop (AbortError) is thrown. */
export async function executeTool(name: string, args: unknown, ctx: ToolContext): Promise<ToolResult> {
  const invalid = validateArgs(name, args)
  if (invalid) return toolErr('BAD_ARGS', invalid)
  const handler = mcpManager.has(name) ? ((a: unknown, c: ToolContext) => mcpManager.call(name, a, c)) as unknown as Handler : HANDLERS[name]
  if (!handler) return toolErr('BAD_ARGS', `The tool ${name} is not available.`)
  try {
    const result = await handler(args as never, ctx)
    return { ...result, content: redact(result.content) }
  } catch (e) {
    if ((e as { name?: string } | null)?.name === 'AbortError') throw e
    return toolErr('FAILED', redact(e instanceof Error ? e.message : String(e)))
  }
}

/** Plug in another handler (shell tools, screenshots, the computer, MCP) when its stage adds it. */
export function registerHandler(name: string, handler: Handler): void {
  HANDLERS[name] = handler
}
