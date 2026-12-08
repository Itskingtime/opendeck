import { randomUUID } from 'node:crypto'
import { net, protocol } from 'electron'
import { relative, resolve, sep } from 'node:path'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DATA_DIR, MODULES_ROOT } from './paths'

/** Must run before the app is ready. */
export function registerDsdScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'dsd', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
    { scheme: 'dsd-preview', privileges: { standard: true, secure: true } }
  ])
}

/** The pages of the preview panel live in memory (at most 20; the oldest is dropped) and are served from their own scheme. */
const previewDocs = new Map<string, string>()
const MAX_PREVIEW_DOCS = 20
/** The page may run its own scripts and load things from https, but cannot call out, nest frames or reach the app. */
export const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; " +
  "font-src data: https:; media-src data: blob: https:; connect-src 'none'; frame-src 'none'"

/**
 * A piece of HTML that is not a whole page (no html, head, body or doctype) is put into a minimal page, so that `document.body`
 * exists when its scripts run. A whole page is shown as it is.
 */
export function asPage(html: string): string {
  return /<\s*(!doctype|html|head|body)\b/i.test(html) ? html : `<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`
}

/** Keeps an HTML page for the preview frame and returns its address (dsd-preview://doc/<id>). */
export function putPreview(html: string): { url: string } {
  const id = randomUUID()
  previewDocs.set(id, asPage(html))
  while (previewDocs.size > MAX_PREVIEW_DOCS) previewDocs.delete(previewDocs.keys().next().value!)
  return { url: `dsd-preview://doc/${id}` }
}

const same = (a: string): string => (process.platform === 'win32' ? a.toLowerCase() : a)
function inside(root: string, abs: string): boolean {
  return same(abs).startsWith(same(root + sep))
}

/**
 * dsd://data/<relative path> serves files from the data folder only; dsd://pdfjs/<wasm|cmaps|standard_fonts|iccs>/<file>
 * serves the pdf.js helper files. Anything that leaves those folders gets 403. Call after the app is ready.
 */
export function handleDsdProtocol(): void {
  protocol.handle('dsd-preview', (req) => {
    const html = previewDocs.get(new URL(req.url).pathname.slice(1))
    return html
      ? new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PREVIEW_CSP } })
      : new Response('Not found', { status: 404 })
  })
  protocol.handle('dsd', async (req) => {
    const u = new URL(req.url)
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '')
    const root = u.host === 'data' ? DATA_DIR : u.host === 'pdfjs' ? join(MODULES_ROOT, 'node_modules', 'pdfjs-dist') : null
    if (!root) return new Response('Not found', { status: 404 })
    const abs = resolve(root, rel)
    if (!inside(root, abs)) return new Response('Forbidden', { status: 403 })
    if (u.host === 'pdfjs' && !/^(wasm|cmaps|standard_fonts|iccs)[\\/]/.test(relative(root, abs))) return new Response('Forbidden', { status: 403 })
    try {
      const r = await net.fetch(pathToFileURL(abs).toString())
      return new Response(r.body, {
        status: r.status,
        headers: { 'content-type': r.headers.get('content-type') ?? 'application/octet-stream', 'access-control-allow-origin': '*' }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
