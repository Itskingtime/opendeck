import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { initPaths } from '../../src/main/paths'
import { McpManager, mapMcpContent, mcpToolName, parseMcpConfig, sanitizeName } from '../../src/main/mcp/manager'
import { validateArgs } from '../../src/main/tools/validate'
import type { ToolContext } from '../../src/main/tools/schemas'

const ECHO = join(process.cwd(), 'tests', 'fixtures', 'mcp-echo-server.mjs')
const ctx = (signal: AbortSignal = new AbortController().signal): ToolContext =>
  ({ chatId: 'chat', runId: 'run', mode: 'chat', workingFolder: process.cwd(), signal, settings: DEFAULT_SETTINGS, vision: true })

describe('names', () => {
  it('a tool is mcp__<server>__<tool> with every other character turned into _', () => {
    expect(sanitizeName('my server.v2')).toBe('my_server_v2')
    expect(mcpToolName('echotest', 'echo')).toBe('mcp__echotest__echo')
    expect(mcpToolName('my server', 'get/item')).toBe('mcp__my_server__get_item')
  })
  it('is never longer than 128 characters', () => {
    expect(mcpToolName('s'.repeat(100), 't'.repeat(100))).toHaveLength(128)
  })
})

describe('parseMcpConfig', () => {
  it('reads the servers', () => {
    const r = parseMcpConfig('{"mcpServers":{"a":{"command":"node","args":["x.js"]},"b":{"url":"https://e.test/mcp","disabled":true}}}')
    expect(r).toEqual({ servers: { a: { command: 'node', args: ['x.js'] }, b: { url: 'https://e.test/mcp', disabled: true } } })
  })
  it('an empty object or a missing mcpServers key means no servers', () => {
    expect(parseMcpConfig('{}')).toEqual({ servers: {} })
    expect(parseMcpConfig('{"mcpServers":{}}')).toEqual({ servers: {} })
  })
  it('text that is not JSON gives a one-line reason', () => {
    const r = parseMcpConfig('{ nope')
    expect('error' in r && r.error.startsWith('mcp.json is not valid JSON:')).toBe(true)
  })
  it('mcpServers must be an object', () => {
    expect(parseMcpConfig('{"mcpServers":[1]}')).toEqual({ error: 'mcp.json: "mcpServers" must be an object.' })
  })
})

describe('mapMcpContent', () => {
  it('text stays text, resources give their text or their address, other kinds are named', async () => {
    const r = await mapMcpContent([
      { type: 'text', text: 'one' }, { type: 'resource', resource: { uri: 'file:///a', text: 'two' } },
      { type: 'resource', resource: { uri: 'file:///b' } }, { type: 'audio', data: 'x' }
    ], 'chat', DEFAULT_SETTINGS.images)
    expect(r.text).toBe('one\ntwo\n[resource file:///b]\n[audio content]')
    expect(r.images).toEqual([])
  })
  it('anything that is not a list gives nothing', async () => {
    expect(await mapMcpContent(undefined, 'chat', DEFAULT_SETTINGS.images)).toEqual({ text: '', images: [] })
  })
})

describe('McpManager with a real server', () => {
  const manager = new McpManager()
  beforeAll(async () => {
    process.env.DSD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dsd-mcp-'))
    initPaths(process.cwd())
    writeFileSync(join(process.env.DSD_DATA_DIR, 'mcp.json'), JSON.stringify({
      mcpServers: { echotest: { command: 'node', args: [ECHO] }, broken: { command: 'does-not-exist-xyz' }, off: { command: 'node', args: [ECHO], disabled: true } }
    }))
    await manager.start()
  }, 60_000)
  afterAll(async () => {
    await manager.close()
  })

  it('connects the good server with its tools, reports the broken one, and skips the disabled one', () => {
    const status = manager.status()
    expect(status.map((s) => s.name).sort()).toEqual(['broken', 'echotest'])
    expect(status.find((s) => s.name === 'echotest')).toMatchObject({ state: 'connected', toolCount: 2, error: null })
    const broken = status.find((s) => s.name === 'broken')!
    expect(broken.state).toBe('error')
    expect(broken.error).toBeTruthy()
  })

  it('offers the tools sorted by name, with the server in the description and the schema of the server', () => {
    const defs = manager.toolDefs()
    expect(defs.map((d) => d.function.name)).toEqual(['mcp__echotest__echo', 'mcp__echotest__red_square'])
    expect(defs[0].function.description).toBe('[MCP echotest] Echo a message back')
    expect(defs[0].function.parameters).toMatchObject({ required: ['message'] })
    expect(manager.toolDefs(1)).toHaveLength(1)                                       // only as many as there is room for
    expect(manager.toolDefs(0)).toHaveLength(0)
  })

  it('checks the arguments of its tools with their schema', () => {
    expect(validateArgs('mcp__echotest__echo', { message: 'hi' })).toBeNull()
    expect(validateArgs('mcp__echotest__echo', {})).toContain('message')
  })

  it('runs a tool and returns its text', async () => {
    const r = await manager.call('mcp__echotest__echo', { message: 'hi' }, ctx())
    expect(r).toMatchObject({ content: 'echo: hi', isError: false, images: [] })
  }, 30_000)

  it('a picture from a tool is saved as an image of the chat', async () => {
    const r = await manager.call('mcp__echotest__red_square', {}, ctx())
    expect(r.isError).toBe(false)
    expect(r.images).toHaveLength(1)
    expect(r.images[0].origName).toBe('mcp.png')
  }, 30_000)

  it('a tool that is not there is an error result, not an exception', async () => {
    const r = await manager.call('mcp__echotest__nope', {}, ctx())
    expect(r.content).toMatch(/^ERROR: MCP:/)
  })

  it('reload closes everything and connects again', async () => {
    const status = await manager.reload()
    expect(status.find((s) => s.name === 'echotest')?.state).toBe('connected')
    expect(manager.has('mcp__echotest__echo')).toBe(true)
  }, 60_000)

  it('after close nothing is offered', async () => {
    await manager.close()
    expect(manager.toolDefs()).toEqual([])
    expect(manager.status()).toEqual([])
  })
})
