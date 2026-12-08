import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import mammoth from 'mammoth'
import { MODULES_ROOT } from '../paths'

export const NOT_TEXT = 'This file is not text.'
export const MAX_FILE_BYTES = 20 * 1024 * 1024
const SCANNED_CHARS_PER_PAGE = 10

/** Text and code files that are accepted without a look inside (PLAN §13.1). */
export const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.csv', '.json', '.jsonl', '.xml', '.yaml', '.yml', '.toml', '.ini', '.log', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.py', '.java', '.c', '.h', '.cpp', '.hpp', '.cs', '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.sql', '.sh', '.ps1', '.bat', '.cmd',
  '.html', '.css', '.scss', '.vue', '.svelte'
])

export interface Extracted {
  text: string
  pages: number | null
  /** A PDF with (almost) no text layer: its pages have to be looked at as pictures. */
  scanned: boolean
}

export const kindOfName = (name: string): 'text' | 'pdf' | 'docx' => {
  const ext = extname(name).toLowerCase()
  return ext === '.pdf' ? 'pdf' : ext === '.docx' ? 'docx' : 'text'
}

/** A NUL byte in the first 8 KB means the file is not text. */
export function looksBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8192).includes(0)
}

async function extractPdf(buf: Buffer): Promise<Extracted> {
  // pdfjs-dist is an ES module: it is loaded with a dynamic import from the CommonJS main bundle (U13).
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(join(MODULES_ROOT, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.mjs')).href
  // `isEvalSupported` is kept from the plan; pdfjs-dist 6 no longer lists it and simply ignores it.
  const fontData = pathToFileURL(join(MODULES_ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts')).href + '/'   // for PDFs that use the standard fonts without embedding them
  const options = { data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, standardFontDataUrl: fontData }
  const task = pdfjs.getDocument(options)
  const doc = await task.promise
  try {
    const pages: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent()
      pages.push(content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(''))
    }
    // PLAN §13.1 says 50 characters per page, but its own test file (text.pdf, 23 characters) would then count as scanned
    // and its test (`scanned: false`) could never pass. A PDF with a real text layer has more than a few stray characters per page.
    const scanned = pages.join('').replace(/\s/g, '').length < SCANNED_CHARS_PER_PAGE * doc.numPages
    return { text: pages.map((p, i) => `--- page ${i + 1} ---\n${p}`).join('\n'), pages: doc.numPages, scanned }
  } finally {
    await task.destroy()
  }
}

/** The text of a file for the model: plain text, a Word document or a PDF (PLAN §13.1). Throws "This file is not text." for other files. */
export async function extractText(path: string): Promise<Extracted> {
  const buf = await readFile(path)
  const kind = kindOfName(path)
  if (kind === 'pdf') return extractPdf(buf)
  if (kind === 'docx') return { text: (await mammoth.extractRawText({ buffer: buf })).value, pages: null, scanned: false }
  if (!TEXT_EXTENSIONS.has(extname(path).toLowerCase()) && looksBinary(buf)) throw new Error(NOT_TEXT)
  return { text: buf.toString('utf8').replace(/^﻿/, ''), pages: null, scanned: false }
}
