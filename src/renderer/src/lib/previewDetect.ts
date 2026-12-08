export type PreviewKind = 'html' | 'svg'
export interface FencedBlock { language: string; code: string }
export interface PreviewBlock { kind: PreviewKind; code: string; language: string }

/** The closed fenced code blocks of a Markdown text, in order. A fence that is never closed (a reply that was cut) is ignored. */
export function fencedBlocks(markdown: string): FencedBlock[] {
  const lines = markdown.split('\n')
  const blocks: FencedBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/.exec(lines[i])
    if (!open) continue
    const mark = open[1][0]
    const body: string[] = []
    let closed = false
    for (i++; i < lines.length; i++) {
      const t = lines[i].trim()
      if (t.length >= open[1].length && [...t].every((c) => c === mark)) {
        closed = true
        break
      }
      body.push(lines[i])
    }
    if (closed) blocks.push({ language: open[2], code: body.join('\n') })
  }
  return blocks
}

/** Can this code be shown as a page? `html` and `svg` blocks can, and so can an `xml` block that starts with <svg. */
export function previewKindOf(language: string, code: string): PreviewKind | null {
  const lang = language.toLowerCase()
  if (lang === 'html') return 'html'
  if (lang === 'svg') return 'svg'
  if (lang === 'xml' && code.trimStart().startsWith('<svg')) return 'svg'
  return null
}

const lineCount = (code: string): number => code.replace(/\n+$/, '').split('\n').length

/** The last block of a finished reply that can be shown and has at least `minLines` lines; the panel opens with it (PLAN §17). */
export function lastPreviewBlock(markdown: string, minLines = 5): PreviewBlock | null {
  let found: PreviewBlock | null = null
  for (const b of fencedBlocks(markdown)) {
    const kind = previewKindOf(b.language, b.code)
    if (kind && lineCount(b.code) >= minLines) found = { kind, code: b.code, language: b.language }
  }
  return found
}
