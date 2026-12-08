import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ImageRef, McpServerStatus } from '@shared/types'
import { MAX_TOOLS } from '@shared/constants'
import { redact } from '../env'
import { ingestImage } from '../images/process'
import { log } from '../log'
import { dataPath } from '../paths'
import type { ApiTool } from '../deepseek/request'
import { addToolSchema, removeToolSchema } from '../tools/validate'
import { toolErr, type ToolContext, type ToolResult } from '../tools/schemas'

export interface McpServerConfig {
  command?: string; args?: string[]; env?: Record<string, string>; cwd?: string | null
  url?: string; headers?: Record<string, string>
  disabled?: boolean
}

const CONNECT_TIMEOUT_MS = 20_000
const CALL_TIMEOUT_MS = 120_000
const EMPTY_CONFIG = '{ "mcpServers": {} }\n'

/** `mcp__<server>__<tool>`, each part limited to letters, digits, `_` and `-`, at most 128 characters in all. */
export const sanitizeName = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_')
export const mcpToolName = (server: string, tool: string): string => `mcp__${sanitizeName(server)}__${sanitizeName(tool)}`.slice(0, 128)

/** The servers of `mcp.json`, or the reason it cannot be used. */
export function parseMcpConfig(text: string): { servers: Record<string, McpServerConfig> } | { error: string } {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (e) {
    return { error: `mcp.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}` }
  }
  const servers = (data as { mcpServers?: unknown } | null)?.mcpServers
  if (servers === undefined) return { servers: {} }
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) return { error: 'mcp.json: "mcpServers" must be an object.' }
  return { servers: servers as Record<string, McpServerConfig> }
}

/** What the model gets back from a tool call: text, pictures (saved as chat images), resources and a note for everything else. */
export async function mapMcpContent(
  content: unknown, chatId: string, images: ToolContext['settings']['images']
): Promise<{ text: string; images: ImageRef[] }> {
  const parts: string[] = []
  const pictures: ImageRef[] = []
  for (const item of Array.isArray(content) ? (content as Record<string, unknown>[]) : []) {
    if (item.type === 'text') parts.push(String(item.text ?? ''))
    else if (item.type === 'image' && typeof item.data === 'string') {
      try {
        pictures.push(await ingestImage(chatId, 'mcp.png', Buffer.from(item.data, 'base64'), images))
      } catch {
        parts.push('[image content that could not be read]')
      }
    } else if (item.type === 'resource') {
      const r = (item.resource ?? {}) as { text?: string; uri?: string }
      parts.push(r.text ?? `[resource ${r.uri ?? ''}]`)
    } else parts.push(`[${String(item.type)} content]`)
  }
  return { text: parts.join('\n'), images: pictures }
}

const oneLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0]
const aborted = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'AbortError'

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000} s.`)), ms) })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

interface McpTool { fullName: string; tool: string; description: string; inputSchema: object }
interface Live { client: Client | null; tools: McpTool[]; status: McpServerStatus }

/** The MCP servers of `data/mcp.json` (PLAN §16): connects them, lists their tools and runs their calls. */
export class McpManager {
  private live = new Map<string, Live>()
  private configError: McpServerStatus | null = null
  private generation = 0

  private file(): string {
    return dataPath('mcp.json')
  }

  /** Makes `mcp.json` if it is missing (also what "Open mcp.json" needs). Returns its path. */
  async ensureConfig(): Promise<string> {
    const file = this.file()
    if (!existsSync(file)) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, EMPTY_CONFIG, 'utf8')
    }
    return file
  }

  status(): McpServerStatus[] {
    return [...(this.configError ? [this.configError] : []), ...[...this.live.values()].map((l) => ({ ...l.status }))]
  }

  /** Reads the config and connects every server that is not disabled, all at once. */
  async start(): Promise<void> {
    const generation = ++this.generation
    this.configError = null
    const parsed = parseMcpConfig(await readFile(await this.ensureConfig(), 'utf8'))
    if ('error' in parsed) {
      this.configError = { name: 'mcp.json', state: 'error', toolCount: 0, error: parsed.error }
      return
    }
    const entries = Object.entries(parsed.servers).filter(([, cfg]) => cfg && !cfg.disabled)
    for (const [name] of entries) this.live.set(name, { client: null, tools: [], status: { name, state: 'connecting', toolCount: 0, error: null } })
    await Promise.all(entries.map(([name, cfg]) => this.connect(name, cfg, generation)))
  }

  /** Closes everything and starts again from the file. */
  async reload(): Promise<McpServerStatus[]> {
    await this.close()
    await this.start()
    return this.status()
  }

  async close(): Promise<void> {
    this.generation++
    const all = [...this.live.values()]
    this.live.clear()
    this.configError = null
    for (const l of all) for (const t of l.tools) removeToolSchema(t.fullName)
    await Promise.all(all.map((l) => l.client?.close().catch(() => {})))
  }

  private async connect(name: string, cfg: McpServerConfig, generation: number): Promise<void> {
    const entry = this.live.get(name)!
    const client = new Client({ name: 'opendeck', version: '1.0.0' })
    const stderrTail: string[] = []                                                  // the last words of a server that stops at once explain why
    try {
      let transport: StdioClientTransport | StreamableHTTPClientTransport
      if (cfg.url) {
        transport = new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers ?? {} } })
      } else if (cfg.command) {
        const stdio = new StdioClientTransport({
          command: cfg.command, args: cfg.args ?? [], env: { ...getDefaultEnvironment(), ...(cfg.env ?? {}) }, cwd: cfg.cwd ?? undefined, stderr: 'pipe'
        })
        if (stdio.stderr) createInterface({ input: stdio.stderr as unknown as NodeJS.ReadableStream }).on('line', (line) => {
          log.info(`[mcp ${name}]`, redact(line))
          stderrTail.push(line.trim())
          if (stderrTail.length > 4) stderrTail.shift()
        })
        transport = stdio
      } else {
        throw new Error('The server needs a "command" or a "url".')
      }
      client.onclose = () => {
        if (generation === this.generation && entry.status.state === 'connected') this.markDown(name, 'The server closed the connection.')
      }
      client.onerror = (e) => log.warn(`[mcp ${name}]`, oneLine(e))
      await withTimeout(client.connect(transport), CONNECT_TIMEOUT_MS, 'Connecting')
      const { tools } = await withTimeout(client.listTools(), CONNECT_TIMEOUT_MS, 'Listing the tools')
      if (generation !== this.generation) {                                      // a reload happened meanwhile
        await client.close().catch(() => {})
        return
      }
      entry.client = client
      entry.tools = tools.map((t) => ({
        fullName: mcpToolName(name, t.name), tool: t.name, description: `[MCP ${name}] ${t.description ?? ''}`.trim(),
        inputSchema: (t.inputSchema as object | undefined) ?? { type: 'object', properties: {} }
      }))
      for (const t of entry.tools) addToolSchema(t.fullName, t.inputSchema)
      entry.status = { name, state: 'connected', toolCount: entry.tools.length, error: null }
    } catch (e) {
      const why = oneLine(e)
      const detail = stderrTail.length > 0 && /closed/i.test(why) ? ` (${stderrTail.join(' ').slice(0, 300)})` : ''
      entry.status = { name, state: 'error', toolCount: 0, error: redact(why + detail) }
      log.warn(`[mcp ${name}] could not connect:`, oneLine(e))
      await client.close().catch(() => {})
    }
  }

  /** A server that stopped later: its tools leave the next request. */
  private markDown(name: string, message: string): void {
    const l = this.live.get(name)
    if (!l) return
    for (const t of l.tools) removeToolSchema(t.fullName)
    l.tools = []
    l.client = null
    l.status = { name, state: 'error', toolCount: 0, error: message }
    log.warn(`[mcp ${name}]`, message)
  }

  /** The tools of all connected servers for a request: sorted by name, and never more than the limit allows. */
  toolDefs(room = MAX_TOOLS): ApiTool[] {
    const seen = new Set<string>()
    const all = [...this.live.values()].flatMap((l) => l.tools).sort((a, b) => a.fullName.localeCompare(b.fullName))
    return all
      .filter((t) => (seen.has(t.fullName) ? false : (seen.add(t.fullName), true)))
      .slice(0, Math.max(0, room))
      .map((t) => ({ type: 'function' as const, function: { name: t.fullName, description: t.description, parameters: t.inputSchema } }))
  }

  has(fullName: string): boolean {
    return [...this.live.values()].some((l) => l.tools.some((t) => t.fullName === fullName))
  }

  async call(fullName: string, args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const owner = [...this.live.values()].find((l) => l.tools.some((t) => t.fullName === fullName))
    const tool = owner?.tools.find((t) => t.fullName === fullName)
    if (!owner || !tool || !owner.client) return toolErr('MCP', `The tool ${fullName} is not available (its server is not connected).`)
    try {
      const result = await owner.client.callTool(
        { name: tool.tool, arguments: (args ?? {}) as Record<string, unknown> }, undefined, { signal: ctx.signal, timeout: CALL_TIMEOUT_MS }
      )
      const mapped = await mapMcpContent(result.content, ctx.chatId, ctx.settings.images)
      if (result.isError) return { content: `ERROR: MCP: ${mapped.text || 'The tool reported an error.'}`, images: mapped.images, isError: true }
      return { content: mapped.text || '(no output)', images: mapped.images, isError: false }
    } catch (e) {
      if (aborted(e) || ctx.signal.aborted) throw e
      return toolErr('MCP', oneLine(e))
    }
  }
}

export const mcpManager = new McpManager()
