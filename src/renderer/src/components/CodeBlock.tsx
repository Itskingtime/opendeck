import { Children, isValidElement, useState, type ReactElement, type ReactNode } from 'react'
import { copyText } from '../lib/format'
import { previewKindOf } from '../lib/previewDetect'
import { usePreviewStore } from '../store/previewStore'

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement(node)) return nodeText((node as ReactElement<{ children?: ReactNode }>).props.children)
  return ''
}

/** A fenced code block with its language and a Copy button. `children` is the highlighted <code> element. */
export function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const code = Children.toArray(children).find(isValidElement) as ReactElement<{ className?: string; children?: ReactNode }> | undefined
  const language = /language-([\w+-]+)/.exec(code?.props.className ?? '')?.[1] ?? ''
  const text = nodeText(code?.props.children).replace(/\n$/, '')
  const kind = previewKindOf(language, text)
  const show = usePreviewStore((s) => s.show)

  const copy = async (): Promise<void> => {
    await copyText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="not-prose my-3 overflow-hidden rounded-sm border border-border bg-[#0a0a0a]">
      <div className="flex h-[30px] items-center justify-between border-b border-border pl-3 pr-1.5 text-xs text-muted">
        <span>{language || 'text'}</span>
        <span className="flex items-center gap-1">
          {kind ? (
            <button type="button" data-testid="code-preview" onClick={() => show({ kind, code: text, language })} className="btn-ghost h-6 px-2 text-xs">
              Preview
            </button>
          ) : (
            <button type="button" data-testid="code-open" onClick={() => show({ kind: 'code', code: text, language })} className="btn-ghost h-6 px-2 text-xs">
              Open in panel
            </button>
          )}
          <button type="button" data-testid="code-copy" onClick={() => void copy()} className="btn-ghost h-6 px-2 text-xs">
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>
      <pre className="m-0 overflow-x-auto text-[13px] leading-5">{children}</pre>
    </div>
  )
}
