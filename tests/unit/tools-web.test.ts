import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { loadEnv } from '../../src/main/env'
import { initPaths } from '../../src/main/paths'
import { executeTool } from '../../src/main/tools/registry'
import type { ToolContext } from '../../src/main/tools/schemas'
import { cutQuery, parseDuckDuckGo, parseOpenRouterSearch, webSearch } from '../../src/main/tools/web'

const KEY = 'sk-test-123'
const fetchMock = vi.fn()
const signal = new AbortController().signal
// The DeepSeek tests below name their provider: since Stage 10.5 the default is OpenRouter search.
const web = (over: Partial<Settings['web']> = {}): Settings['web'] => ({ ...DEFAULT_SETTINGS.web, searchProvider: 'deepseek', ...over })

function useEnv(text: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  writeFileSync(join(dir, '.env'), text)
  loadEnv(dir)
}
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const html = (status: number, body: string, type = 'text/html'): Response => new Response(body, { status, headers: { 'content-type': type } })

const ddgPage = `<html><body>
<div class="result results_links web-result"><h2 class="result__title"><a class="result__a" rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1&amp;rut=abc">First result</a></h2>
<a class="result__snippet" href="#">First   snippet
 text</a></div>
<div class="result result--ad"><h2 class="result__title"><a class="result__a" href="https://ads.example/x">An advert</a></h2></div>
<div class="result results_links web-result"><h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fb">Second result</a></h2>
<a class="result__snippet" href="#">Second snippet</a></div>
</body></html>`
const anomalyPage = '<html><body><div class="anomaly-modal">Unfortunately, bots use DuckDuckGo too. anomaly</div></body></html>'

/** Routes the stubbed fetch by address: the two search APIs, DuckDuckGo, and anything else (pages). */
function route(handlers: { deepseek?: () => Response; openrouter?: () => Response; ddg?: () => Response; other?: (url: string) => Response }): void {
  fetchMock.mockImplementation(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes('/v1/tools/search')) return handlers.deepseek?.() ?? json(500, {})
    if (url === 'https://openrouter.ai/api/v1/chat/completions') return handlers.openrouter?.() ?? json(500, {})
    if (url.includes('html.duckduckgo.com')) return handlers.ddg?.() ?? html(500, '')
    if (handlers.other) return handlers.other(url)
    throw new Error(`unexpected address ${url}`)
  })
}
const calls = (part: string) => fetchMock.mock.calls.filter((c) => String(c[0]).includes(part))

let previousDataDir: string | undefined
beforeEach(() => {
  previousDataDir = process.env.DSD_DATA_DIR
  process.env.DSD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  initPaths(process.cwd())
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  useEnv(`DEEPSEEK_API_KEY=${KEY}\n`)
})
afterEach(() => {
  vi.unstubAllGlobals()
  if (previousDataDir === undefined) delete process.env.DSD_DATA_DIR
  else process.env.DSD_DATA_DIR = previousDataDir
})

describe('web_search with DeepSeek Search', () => {
  it('uses the API, lists the results, charges the price of one search', async () => {
    route({
      deepseek: () => json(200, { results: [
        { title: 'One', url: 'https://one.example', snippet: 'about one', site_name: 'one.example', date: '2026-01-02' },
        { title: 'Two', url: 'https://two.example', summary: 'about two' }
      ] })
    })
    const r = await webSearch({ query: 'electron framework' }, web(), signal)
    expect(r.content.startsWith('Source: DeepSeek Search')).toBe(true)
    expect(r.content).toContain('1. One\n   https://one.example\n   one.example · 2026-01-02\n   about one')
    expect(r.content).toContain('2. Two\n   https://two.example\n   about two')
    expect(r.costUsd).toBe(0.00075)
    expect(r.webSearches).toBe(1)
    const [url, init] = calls('/v1/tools/search')[0]
    expect(url).toBe('https://api.deepseek.com/v1/tools/search')
    expect(init.method).toBe('POST')
    expect(typeof init.headers.Authorization).toBe('string')                  // exists; its value is never printed
    expect(JSON.parse(init.body)).toEqual({ query: 'electron framework', count: 8, need_content: false })
    expect(calls('duckduckgo')).toHaveLength(0)
  })

  it('falls back to DuckDuckGo on an HTTP error and says why, with no cost', async () => {
    route({ deepseek: () => json(500, {}), ddg: () => html(200, ddgPage) })
    const r = await webSearch({ query: 'x' }, web(), signal)
    expect(r.content.startsWith('Source: DuckDuckGo (DeepSeek Search unavailable: HTTP 500)')).toBe(true)
    expect(r.costUsd).toBeUndefined()
    expect(r.webSearches).toBeUndefined()
  })

  it('falls back to DuckDuckGo when there are no results', async () => {
    route({ deepseek: () => json(200, { results: [] }), ddg: () => html(200, ddgPage) })
    const r = await webSearch({ query: 'x' }, web(), signal)
    expect(r.content.startsWith('Source: DuckDuckGo (DeepSeek Search unavailable: no results)')).toBe(true)
  })

  it('SEARCH_FAILED when both fail', async () => {
    route({ deepseek: () => json(500, {}), ddg: () => html(200, anomalyPage) })
    const r = await webSearch({ query: 'x' }, web(), signal)
    expect(r.isError).toBe(true)
    expect(r.content.startsWith('ERROR: SEARCH_FAILED:')).toBe(true)
    expect(r.content).toContain('DeepSeek Search: HTTP 500')
  })

  it('cuts a long query to 128 characters before it is sent', async () => {
    route({ deepseek: () => json(200, { results: [{ title: 't', url: 'https://t.example' }] }) })
    await webSearch({ query: 'word '.repeat(60) }, web(), signal)
    const sent = JSON.parse(calls('/v1/tools/search')[0][1].body)
    expect(sent.query.length).toBeLessThanOrEqual(128)
    expect(sent.query.endsWith('word')).toBe(true)
  })

  it('max_results is passed on', async () => {
    route({ deepseek: () => json(200, { results: [{ title: 't', url: 'https://t.example' }] }) })
    await webSearch({ query: 'x', max_results: 3 }, web(), signal)
    expect(JSON.parse(calls('/v1/tools/search')[0][1].body).count).toBe(3)
  })

  it('a timeout of the API call is reported as "timeout"', async () => {
    route({ deepseek: () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }) }, ddg: () => html(200, ddgPage) })
    const r = await webSearch({ query: 'x' }, web(), signal)
    expect(r.content.startsWith('Source: DuckDuckGo (DeepSeek Search unavailable: timeout)')).toBe(true)
  })
})

describe('web_search with DuckDuckGo only', () => {
  it('never calls the DeepSeek address', async () => {
    route({ ddg: () => html(200, ddgPage) })
    const r = await webSearch({ query: 'x' }, web({ searchProvider: 'duckduckgo' }), signal)
    expect(r.content.startsWith('Source: DuckDuckGo\n1. First result')).toBe(true)
    expect(calls('/v1/tools/search')).toHaveLength(0)
  })

  it('a page that says anomaly is SEARCH_BLOCKED', async () => {
    route({ ddg: () => html(200, anomalyPage) })
    const r = await webSearch({ query: 'x' }, web({ searchProvider: 'duckduckgo' }), signal)
    expect(r.content.startsWith('ERROR: SEARCH_BLOCKED:')).toBe(true)
  })

  it('status 202 is SEARCH_BLOCKED and a network failure is SEARCH_FAILED', async () => {
    route({ ddg: () => html(202, '') })
    expect((await webSearch({ query: 'x' }, web({ searchProvider: 'duckduckgo' }), signal)).content.startsWith('ERROR: SEARCH_BLOCKED:')).toBe(true)
    route({ ddg: () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }) } })
    const r = await webSearch({ query: 'x' }, web({ searchProvider: 'duckduckgo' }), signal)
    expect(r.content).toMatch(/^ERROR: SEARCH_FAILED: ENOTFOUND/)
  })

  it('an empty result page is "No results", not an error', async () => {
    route({ ddg: () => html(200, '<html><body>nothing</body></html>') })
    const r = await webSearch({ query: 'x' }, web({ searchProvider: 'duckduckgo' }), signal)
    expect(r).toMatchObject({ content: 'Source: DuckDuckGo\nNo results.', isError: false })
  })
})

describe('web_search with no DeepSeek key', () => {
  it('goes straight to DuckDuckGo and sends the OpenRouter key nowhere', async () => {
    useEnv(`OPENROUTER_API_KEY=${KEY}\n`)
    route({ ddg: () => html(200, ddgPage) })
    const r = await webSearch({ query: 'x' }, web({ searchProvider: 'deepseek' }), signal)
    expect(r.content.startsWith('Source: DuckDuckGo\n1. First result')).toBe(true)
    expect(calls('/v1/tools/search')).toHaveLength(0)
    expect(fetchMock.mock.calls.every((c) => !String(c[0]).includes('deepseek.com'))).toBe(true)
    expect(JSON.stringify(fetchMock.mock.calls.map((c) => c[1] ?? {}))).not.toContain(KEY)
  })
})

describe('web_search with both keys', () => {
  const DEEPSEEK_KEY = 'sk-deepseek-456'
  const hit = { results: [{ title: 'One', url: 'https://one.example', snippet: 'about one' }] }
  const sent = (): string => JSON.stringify(fetchMock.mock.calls.map((c) => c[1] ?? {}))

  it('sends the DeepSeek key to api.deepseek.com, and never the OpenRouter key', async () => {
    useEnv(`OPENROUTER_API_KEY=${KEY}\nDEEPSEEK_API_KEY=${DEEPSEEK_KEY}\n`)
    route({ deepseek: () => json(200, hit) })
    const r = await webSearch({ query: 'x' }, web(), signal)
    expect(r.content.startsWith('Source: DeepSeek Search')).toBe(true)
    expect(r.webSearches).toBe(1)
    expect(r.costUsd).toBe(0.00075)
    const [url, init] = calls('/v1/tools/search')[0]
    expect(url).toBe('https://api.deepseek.com/v1/tools/search')
    expect(init.headers.Authorization).toBe(`Bearer ${DEEPSEEK_KEY}`)
    expect(sent()).not.toContain(KEY)
    expect(calls('openrouter')).toHaveLength(0)
  })

  it('goes to DEEPSEEK_BASE_URL', async () => {
    useEnv(`DEEPSEEK_API_KEY=${DEEPSEEK_KEY}\nDEEPSEEK_BASE_URL=https://deepseek.test/\n`)
    route({ deepseek: () => json(200, hit) })
    await webSearch({ query: 'x' }, web(), signal)
    expect(calls('/v1/tools/search')[0][0]).toBe('https://deepseek.test/v1/tools/search')
  })

  it('a rejected DeepSeek key falls back to DuckDuckGo and says why', async () => {
    useEnv(`OPENROUTER_API_KEY=${KEY}\nDEEPSEEK_API_KEY=${DEEPSEEK_KEY}\n`)
    route({ deepseek: () => json(401, {}), ddg: () => html(200, ddgPage) })
    const r = await webSearch({ query: 'x' }, web(), signal)
    expect(r.content.startsWith('Source: DuckDuckGo (DeepSeek Search unavailable: HTTP 401)')).toBe(true)
    expect(r.webSearches).toBeUndefined()
  })

  it('"DuckDuckGo only" sends neither key anywhere', async () => {
    useEnv(`OPENROUTER_API_KEY=${KEY}\nDEEPSEEK_API_KEY=${DEEPSEEK_KEY}\n`)
    route({ ddg: () => html(200, ddgPage) })
    await webSearch({ query: 'x' }, web({ searchProvider: 'duckduckgo' }), signal)
    expect(calls('/v1/tools/search')).toHaveLength(0)
    expect(sent()).not.toContain(DEEPSEEK_KEY)
    expect(sent()).not.toContain(KEY)
  })
})

describe('web_search with OpenRouter search', () => {
  const OR_KEY = 'sk-or-test-789'
  const cite = (url: string, title?: string, content?: string) => ({ type: 'url_citation', url_citation: { url, title, content } })

  it('keeps each address once, skips a bad one, cuts the snippet, drops "www." and returns the cost', () => {
    const { results, costUsd } = parseOpenRouterSearch({
      choices: [{ message: { annotations: [
        cite('https://www.one.example/a', 'First', 'x'.repeat(500)),
        cite('https://www.one.example/a', 'Same address again'),
        cite('not an address', 'Bad'),
        cite('https://two.example/b')
      ] } }],
      usage: { cost: 0.0072 }
    }, 8)
    expect(results.map((r) => r.url)).toEqual(['https://www.one.example/a', 'https://two.example/b'])
    expect(results[0]).toMatchObject({ title: 'First', site: 'one.example' })
    expect(results[0].snippet).toHaveLength(400)
    expect(results[1].title).toBe('two.example')
    expect(costUsd).toBe(0.0072)
  })

  it('with no OpenRouter key goes straight to DuckDuckGo', async () => {
    route({ ddg: () => html(200, ddgPage) })                                  // the .env of beforeEach has only a DeepSeek key
    const r = await webSearch({ query: 'x' }, web({ searchProvider: 'openrouter' }), signal)
    expect(r.content.startsWith('Source: DuckDuckGo\n1. First result')).toBe(true)
    expect(String(fetchMock.mock.calls[0][0])).toContain('html.duckduckgo.com')
    expect(fetchMock.mock.calls).toHaveLength(1)
  })

  it('with a key lists the sources and their cost, and sends only the OpenRouter key', async () => {
    useEnv(`OPENROUTER_API_KEY=${OR_KEY}\nDEEPSEEK_API_KEY=${KEY}\n`)
    const annotations = [cite('https://openrouter.ai/docs', 'Docs'), cite('https://openrouter.ai/', 'OpenRouter')]
    route({ openrouter: () => json(200, { choices: [{ message: { annotations } }], usage: { cost: 0.0071 } }) })
    const r = await webSearch({ query: 'x' }, web({ searchProvider: 'openrouter' }), signal)
    expect(r.content.startsWith('Source: OpenRouter search')).toBe(true)
    expect(r.costUsd).toBe(0.0071)
    expect(r.webSearches).toBe(1)
    expect(fetchMock.mock.calls).toHaveLength(1)
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${OR_KEY}`)
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(KEY)
  })
})

describe('DuckDuckGo parsing', () => {
  it('keeps the 2 real results, skips the ad, and takes the address from uddg', () => {
    const results = parseDuckDuckGo(ddgPage, 8)
    expect(results.map((r) => r.url)).toEqual(['https://example.com/a?x=1', 'https://example.org/b'])
    expect(results.map((r) => r.title)).toEqual(['First result', 'Second result'])
    expect(results[0].snippet.replace(/\s+/g, ' ')).toBe('First snippet text')
    expect(parseDuckDuckGo(ddgPage, 1)).toHaveLength(1)
  })
  it('cutQuery collapses spaces and cuts at the last space before 128', () => {
    expect(cutQuery('  a   b \n c ')).toBe('a b c')
    expect(cutQuery('x'.repeat(200))).toHaveLength(128)
    expect(cutQuery(`${'a'.repeat(100)} ${'b'.repeat(100)}`)).toBe('a'.repeat(100))
  })
})

describe('fetch_url', () => {
  const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
    chatId: 'c', runId: 'r', mode: 'chat', workingFolder: process.cwd(), signal, settings: DEFAULT_SETTINGS, vision: true, ...over
  })
  const article = `<!doctype html><html><head><title>Capybara Facts</title></head><body><nav>Home | About | Contact</nav><article><h1>Capybara Facts</h1>
${Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${i + 1}: the capybara is the largest rodent in the world. It lives near rivers and lakes in South America, eats grass, plants and fruit, and is an excellent swimmer that can stay under water for several minutes.</p>`).join('\n')}
<p>See <a href="https://example.com/more">more facts</a>.</p></article><footer>Copyright</footer></body></html>`

  it('turns an article into Markdown with the title and the final address', async () => {
    route({ other: () => html(200, article) })
    const r = await executeTool('fetch_url', { url: 'https://example.com/capybara' }, ctx())
    expect(r.isError).toBe(false)
    expect(r.content.startsWith('URL: https://example.com/capybara\n\n# Capybara Facts')).toBe(true)
    expect(r.content).toContain('largest rodent in the world')
    expect(r.content).toContain('[more facts](https://example.com/more)')
    expect(fetchMock.mock.calls[0][1].headers['User-Agent']).toContain('OpenDeck/1.0')
  })

  it('cuts the text at max_chars', async () => {
    route({ other: () => html(200, article) })
    const r = await executeTool('fetch_url', { url: 'https://example.com/capybara', max_chars: 500 }, ctx())
    expect(r.content).toContain('... (cut at 500 characters)')
    expect(r.content.length).toBeLessThan(700)
  })

  it('only http and https, and a bad address, are BAD_ARGS', async () => {
    expect((await executeTool('fetch_url', { url: 'ftp://x' }, ctx())).content).toMatch(/^ERROR: BAD_ARGS:/)
    expect((await executeTool('fetch_url', { url: 'not a url' }, ctx())).content).toMatch(/^ERROR: BAD_ARGS:/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('status 404 is HTTP_404, a network failure is NETWORK, a timeout is TIMEOUT', async () => {
    route({ other: () => html(404, 'gone') })
    expect((await executeTool('fetch_url', { url: 'https://example.com/x' }, ctx())).content).toMatch(/^ERROR: HTTP_404:/)
    route({ other: () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) } })
    expect((await executeTool('fetch_url', { url: 'https://example.com/x' }, ctx())).content).toMatch(/^ERROR: NETWORK: .*ECONNREFUSED/)
    route({ other: () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }) } })
    expect((await executeTool('fetch_url', { url: 'https://example.com/x' }, ctx())).content).toMatch(/^ERROR: TIMEOUT:/)
  })

  it('returns plain text and JSON as they are, and refuses other binary data', async () => {
    route({ other: () => html(200, '{"a":1}', 'application/json') })
    expect((await executeTool('fetch_url', { url: 'https://example.com/a.json' }, ctx())).content).toBe('URL: https://example.com/a.json\n\n{"a":1}')
    route({ other: () => html(200, 'zip', 'application/zip') })
    expect((await executeTool('fetch_url', { url: 'https://example.com/a.zip' }, ctx())).content).toMatch(/^ERROR: BINARY:/)
  })

  it('a stopped call is not an error result but an AbortError', async () => {
    const stop = new AbortController()
    stop.abort()
    route({ other: () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) } })
    await expect(executeTool('fetch_url', { url: 'https://example.com/x' }, ctx({ signal: stop.signal }))).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('removes the API key from the page text', async () => {
    route({ other: () => html(200, `plain ${KEY} text`, 'text/plain') })
    const r = await executeTool('fetch_url', { url: 'https://example.com/t' }, ctx())
    expect(r.content).toContain('[REDACTED_KEY]')
    expect(r.content).not.toContain(KEY)
  })
})
