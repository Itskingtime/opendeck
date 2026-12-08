// Live tests: they go out to the real internet (DuckDuckGo, example.com) and, where possible, to DeepSeek's Search API.
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { getDeepSeekKey, getOpenRouterKey, loadEnv } from '../../src/main/env'
import { executeTool } from '../../src/main/tools/registry'
import type { ToolContext } from '../../src/main/tools/schemas'
import { webSearch } from '../../src/main/tools/web'

const signal = new AbortController().signal
const urlLines = (text: string): string[] => text.split('\n').filter((l) => /^ {3}https?:\/\//.test(l))

describe('live web tools', () => {
  beforeAll(() => { loadEnv(process.cwd()) })

  it('1. DeepSeek Search answers with at least 3 results (U14)', async (t) => {
    // The Search API exists only on DeepSeek's own server and needs DEEPSEEK_API_KEY.
    if (!getDeepSeekKey()) {
      console.log('LIVE: DeepSeek Search skipped: no DEEPSEEK_API_KEY in .env, so web_search uses DuckDuckGo (see NOTES.md, Stage 4.1)')
      t.skip()
    }
    const r = await webSearch({ query: 'Electron framework' }, { ...DEFAULT_SETTINGS.web, searchProvider: 'deepseek' }, signal)
    console.log(`LIVE: first line of the DeepSeek Search answer: ${r.content.split('\n')[0]}`)
    expect(r.content.startsWith('Source: DeepSeek Search')).toBe(true)
    expect(urlLines(r.content).length).toBeGreaterThanOrEqual(3)
  })

  it('2. DuckDuckGo answers with at least 3 results', async () => {
    const search = () => webSearch({ query: 'Electron framework' }, { ...DEFAULT_SETTINGS.web, searchProvider: 'duckduckgo' }, signal)
    let r = await search()
    if (r.content.startsWith('ERROR: SEARCH_BLOCKED')) {
      console.log('LIVE: DuckDuckGo blocked the first search; waiting 30 seconds and trying once more')
      await new Promise((resolve) => setTimeout(resolve, 30_000))
      r = await search()
    }
    console.log(`LIVE: DuckDuckGo gave ${urlLines(r.content).length} results; first line: ${r.content.split('\n')[0]}`)
    expect(r.isError).toBe(false)
    expect(urlLines(r.content).length).toBeGreaterThanOrEqual(3)
  }, 120_000)

  it('3. fetch_url reads example.com', async () => {
    const ctx: ToolContext = { chatId: 'live', runId: 'live', mode: 'chat', workingFolder: process.cwd(), signal, settings: DEFAULT_SETTINGS, vision: true }
    const r = await executeTool('fetch_url', { url: 'https://example.com' }, ctx)
    console.log(`LIVE: fetch_url example.com -> ${r.content.split('\n').slice(0, 3).join(' | ')}`)
    expect(r.isError).toBe(false)
    expect(r.content).toContain('Example Domain')
  })

  it('4. OpenRouter search answers with at least 1 result (OD-U1)', async (t) => {
    if (!getOpenRouterKey()) {
      console.log('LIVE: OpenRouter search skipped: no OPENROUTER_API_KEY in .env')
      t.skip()
    }
    const r = await webSearch({ query: 'OpenRouter API documentation' }, { ...DEFAULT_SETTINGS.web, searchProvider: 'openrouter' }, signal)
    const lines = r.content.split('\n')
    const urls = lines.filter((_, i) => /^\d+\. /.test(lines[i - 1] ?? '')).map((l) => l.trim())   // the line under each title
    console.log(`LIVE: or-search results=${urls.length} cost=${r.costUsd}`)
    console.log(`LIVE: first line of the OpenRouter search answer: ${lines[0]}`)
    expect(lines[0]).toBe('Source: OpenRouter search')
    expect(urls.length).toBeGreaterThanOrEqual(1)
    expect(urls.every((u) => u.startsWith('http'))).toBe(true)
  }, 60_000)
})
