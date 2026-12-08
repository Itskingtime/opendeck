import { Readability } from '@mozilla/readability'
import * as cheerio from 'cheerio'
import { parseHTML } from 'linkedom'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import TurndownService from 'turndown'
import type { Settings } from '@shared/settings'
import { getDeepSeekKey, getEnvConfig, getOpenRouterKey } from '../env'
import { ingestImage } from '../images/process'
import { toolErr, toolOk, type ToolContext, type ToolResult } from './schemas'

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) OpenDeck/1.0'
const MAX_PAGE_BYTES = 10 * 1024 * 1024

export interface SearchResult { title: string; url: string; snippet: string; site: string; date: string }
export class SearchBlocked extends Error {}

const nameOf = (e: unknown): string => (e as { name?: string } | null)?.name ?? ''
const isAbort = (e: unknown): boolean => nameOf(e) === 'AbortError'
const oneLine = (e: unknown): string => String(e instanceof Error ? e.message : e).split('\n')[0].slice(0, 200)
/** A short reason for a failed request: "timeout", or the network error code. */
function reason(e: unknown): string {
  if (nameOf(e) === 'TimeoutError') return 'timeout'
  return (e as { cause?: { code?: string } } | null)?.cause?.code ?? oneLine(e)
}

// ---- web_search ----

/** Collapse whitespace; over 128 characters is cut at the last space before 128 (hard cut when there is none). */
export function cutQuery(q: string): string {
  const s = q.replace(/\s+/g, ' ').trim()
  if (s.length <= 128) return s
  const head = s.slice(0, 128)
  const at = head.lastIndexOf(' ')
  return at > 0 ? head.slice(0, at) : head
}

export function formatResults(label: string, results: SearchResult[]): string {
  const out = [`Source: ${label}`]
  results.forEach((r, i) => {
    out.push(`${i + 1}. ${r.title}`, `   ${r.url}`)
    const meta = [r.site, r.date].filter(Boolean).join(' · ')
    if (meta) out.push(`   ${meta}`)
    if (r.snippet) out.push(`   ${r.snippet.replace(/\s+/g, ' ').trim().slice(0, 400)}`)
  })
  return out.join('\n')
}

// The Search API exists only on DeepSeek's own server: the DeepSeek key is sent there and nowhere else (OR §4.2).
async function deepseekSearch(target: { key: string; base: string }, query: string, count: number, signal: AbortSignal): Promise<SearchResult[]> {
  const res = await fetch(`${target.base}/v1/tools/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${target.key}` },
    body: JSON.stringify({ query, count: Math.min(count, 50), need_content: false }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as { results?: { title?: string; url?: string; snippet?: string; summary?: string; site_name?: string; date?: string }[] }
  return (body.results ?? [])
    .map((r) => ({ title: r.title ?? '', url: r.url ?? '', snippet: r.snippet || r.summary || '', site: r.site_name ?? '', date: r.date ?? '' }))
    .filter((r) => r.url)
}

/** The results of a DuckDuckGo HTML page: every `.result` that is not an ad; the real address sits in the `uddg` parameter. */
export function parseDuckDuckGo(html: string, count: number): SearchResult[] {
  const $ = cheerio.load(html)
  const out: SearchResult[] = []
  $('.result').each((_, el) => {
    const item = $(el)
    if (item.hasClass('result--ad')) return
    const link = item.find('a.result__a').first()
    const title = link.text().trim()
    let url = link.attr('href') ?? ''
    if (!title || !url) return
    if (url.includes('uddg=')) {
      const real = new URL(url, 'https://duckduckgo.com').searchParams.get('uddg')
      if (real) url = real
    }
    out.push({ title, url, snippet: item.find('.result__snippet').first().text().trim(), site: '', date: '' })
  })
  return out.slice(0, count)
}

async function duckduckgoSearch(query: string, count: number, signal: AbortSignal): Promise<SearchResult[]> {
  let res: Response
  try {
    res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
    })
  } catch (e) {
    if (isAbort(e)) throw e
    throw new Error(reason(e))
  }
  const html = await res.text()
  if (res.status === 202 || res.status === 403) throw new SearchBlocked('DuckDuckGo refused the search. Try again in a minute.')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const results = parseDuckDuckGo(html, count)
  if (results.length === 0 && /anomaly/i.test(html)) throw new SearchBlocked('DuckDuckGo refused the search. Try again in a minute.')
  return results
}

/** OD-U1: 'tool' = the `openrouter:web_search` server tool; fallback 'plugin' = the older `plugins: [{ id: 'web' }]`. */
export const OR_SEARCH_MODE = 'tool' as 'tool' | 'plugin'
/** Exa's price per search on OpenRouter (up to 10 results), used when a reply has no `usage.cost`. */
export const OR_SEARCH_PRICE = 0.007

interface OrAnnotation { type?: string; url_citation?: { url?: string; title?: string; content?: string } }
export interface OrSearchBody { choices?: { message?: { annotations?: OrAnnotation[] } }[]; usage?: { cost?: number } }

/** The sources of an OpenRouter search answer: each `url_citation` once, in order. */
export function parseOpenRouterSearch(body: OrSearchBody, count: number): { results: SearchResult[]; costUsd: number | null } {
  const seen = new Set<string>()
  const results: SearchResult[] = []
  for (const a of body.choices?.[0]?.message?.annotations ?? []) {
    const c = a.type === 'url_citation' ? a.url_citation : undefined
    if (!c?.url || seen.has(c.url)) continue
    let site = ''
    try {
      site = new URL(c.url).hostname.replace(/^www\./, '')
    } catch {
      continue
    }
    seen.add(c.url)
    results.push({ title: c.title || site, url: c.url, snippet: (c.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 400), site, date: '' })
  }
  return { results: results.slice(0, count), costUsd: typeof body.usage?.cost === 'number' ? body.usage.cost : null }
}

/** One small request to a cheap model that searches once. Only the OpenRouter key is sent, only to OpenRouter. */
async function openrouterSearch(key: string, base: string, model: string, query: string, count: number, signal: AbortSignal) {
  const search = { engine: 'exa', max_results: Math.min(count, 10) }
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: "Search the web once for the user's query, then answer in one short sentence." },
      { role: 'user', content: query }
    ],
    reasoning: { enabled: false },
    max_tokens: 300,
    stream: false
  }
  if (OR_SEARCH_MODE === 'tool') body.tools = [{ type: 'openrouter:web_search', parameters: { ...search, max_uses: 1 } }]
  else body.plugins = [{ id: 'web', ...search }]
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)])
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return parseOpenRouterSearch((await res.json()) as OrSearchBody, count)
}

const PROVIDER_LABEL = { openrouter: 'OpenRouter search', deepseek: 'DeepSeek Search' } as const

/**
 * Searches the web with the chosen provider (OpenRouter needs the OpenRouter key, DeepSeek Search the DeepSeek key);
 * DuckDuckGo when that one has no key, fails or finds nothing.
 */
export async function webSearch(args: { query: string; max_results?: number }, s: Settings['web'], signal: AbortSignal): Promise<ToolResult> {
  const count = args.max_results ?? s.searchResults
  const query = cutQuery(args.query)
  const cfg = getEnvConfig()
  const orKey = s.searchProvider === 'openrouter' ? getOpenRouterKey() : null
  const dsKey = s.searchProvider === 'deepseek' ? getDeepSeekKey() : null
  const primary = orKey ? 'openrouter' : dsKey ? 'deepseek' : null
  let why = ''
  if (primary) {
    try {
      if (primary === 'openrouter' && orKey) {
        const { results, costUsd } = await openrouterSearch(orKey, cfg.openrouterBaseUrl, s.openrouterSearchModel, query, count, signal)
        if (results.length) return { content: formatResults(PROVIDER_LABEL.openrouter, results), images: [], isError: false, costUsd: costUsd ?? OR_SEARCH_PRICE, webSearches: 1 }
      } else if (dsKey) {
        const results = await deepseekSearch({ key: dsKey, base: cfg.baseUrl }, query, count, signal)
        if (results.length) return { content: formatResults(PROVIDER_LABEL.deepseek, results), images: [], isError: false, costUsd: s.searchPricePer1k / 1000, webSearches: 1 }
      }
      why = 'no results'
    } catch (e) {
      if (isAbort(e)) throw e
      why = reason(e)
    }
  }
  try {
    const results = await duckduckgoSearch(query, count, signal)
    const label = primary ? `DuckDuckGo (${PROVIDER_LABEL[primary]} unavailable: ${why})` : 'DuckDuckGo'
    return { content: results.length ? formatResults(label, results) : `Source: ${label}\nNo results.`, images: [], isError: false }
  } catch (e) {
    if (isAbort(e)) throw e
    if (primary) return toolErr('SEARCH_FAILED', `${PROVIDER_LABEL[primary]}: ${why}. DuckDuckGo: ${oneLine(e)}.`)
    return toolErr(e instanceof SearchBlocked ? 'SEARCH_BLOCKED' : 'SEARCH_FAILED', oneLine(e))
  }
}

// ---- fetch_url ----

/** Reads the body but stops after `limit` bytes. */
async function readLimited(res: Response, limit: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    chunks.push(Buffer.from(value))
    total += value.length
    if (total > limit) {
      await reader.cancel().catch(() => {})
      break
    }
  }
  return Buffer.concat(chunks).subarray(0, limit)
}

function pageToMarkdown(html: string): { title: string; text: string } {
  const { document } = parseHTML(html)
  let title = (document.title ?? '').trim()
  let text = ''
  try {
    const article = new Readability(document as unknown as Document).parse()
    if (article?.content) {
      text = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' }).turndown(article.content)
      if (article.title) title = article.title.trim()
    }
  } catch {
    // fall back to the plain text below
  }
  if (!text.trim()) text = (document.body?.textContent ?? '').replace(/\s+/g, ' ').trim()
  return { title, text }
}

export async function fetchUrl(args: { url: string; max_chars?: number }, ctx: ToolContext): Promise<ToolResult> {
  let url: URL
  try {
    url = new URL(args.url)
  } catch {
    return toolErr('BAD_ARGS', `"${args.url}" is not a valid address.`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return toolErr('BAD_ARGS', 'Only http and https addresses can be fetched.')
  const maxChars = args.max_chars ?? ctx.settings.web.fetchMaxChars

  let res: Response
  try {
    res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'follow', signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]) })
  } catch (e) {
    if (ctx.signal.aborted) throw e
    if (nameOf(e) === 'TimeoutError') return toolErr('TIMEOUT', 'The page did not answer within 20 seconds.')
    return toolErr('NETWORK', `Could not reach ${url.host} (${reason(e)}).`)
  }
  if (res.status >= 400) return toolErr(`HTTP_${res.status}`, `${url.host} answered ${res.status}${res.statusText ? ' ' + res.statusText : ''}.`)

  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const finalUrl = res.url || url.toString()
  let body: Buffer
  try {
    body = await readLimited(res, MAX_PAGE_BYTES)
  } catch (e) {
    if (ctx.signal.aborted) throw e
    return toolErr(nameOf(e) === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', `The download of ${url.host} stopped (${reason(e)}).`)
  }
  const cut = (text: string): string => (text.length > maxChars ? `${text.slice(0, maxChars)}\n... (cut at ${maxChars} characters)` : text)

  if (type === 'text/html' || type === 'application/xhtml+xml') {
    const { title, text } = pageToMarkdown(body.toString('utf8'))
    return toolOk(cut(`URL: ${finalUrl}\n\n${title ? `# ${title}\n\n` : ''}${text}`))
  }
  if (type.startsWith('text/') || type === 'application/json' || type.endsWith('+json') || type === 'application/xml') {
    return toolOk(cut(`URL: ${finalUrl}\n\n${body.toString('utf8')}`))
  }
  if (type.startsWith('image/')) {
    if (!ctx.vision) return toolErr('NO_VISION', 'The current model cannot read images. Pick a model that can (the model list shows "images").')
    try {
      const ref = await ingestImage(ctx.chatId, basename(url.pathname) || 'image', body, ctx.settings.images)
      return toolOk(`URL: ${finalUrl}\nImage ${ref.origName}, sent as ${ref.width}x${ref.height}`, [ref])
    } catch (e) {
      return toolErr('FAILED', oneLine(e))
    }
  }
  if (type === 'application/pdf') {
    if (!ctx.extractText) return toolErr('FAILED', 'Reading PDF files is not available yet.')
    const dir = await mkdtemp(join(tmpdir(), 'dsd-pdf-'))
    try {
      const file = join(dir, 'page.pdf')
      await writeFile(file, body)
      return toolOk(cut(`URL: ${finalUrl}\n\n${(await ctx.extractText(file)).text}`))
    } catch (e) {
      return toolErr('FAILED', oneLine(e))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  return toolErr('BINARY', `${url.host} sent ${type || 'data'} that is not text.`)
}
