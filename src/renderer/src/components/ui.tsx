import type { ReactNode } from 'react'

/** OpenDeck's mark (OD §4.9): two offset squares, the front one covering the back one, and a red tick. */
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="8.5" y="2.5" width="13" height="13" stroke="#fff" strokeWidth="1.6" />
      <rect x="2.5" y="6.5" width="13" height="13" fill="#000" stroke="#fff" strokeWidth="1.6" />
      <rect x="2" y="21.2" width="6" height="1.8" fill="#ff1a1a" />
    </svg>
  )
}

/** The small label above a heading: a blue square and a word or two. */
export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-sm text-text">
      <span aria-hidden="true" className="relative inline-block size-3.5 bg-accent after:absolute after:inset-1 after:border-l-[1.5px] after:border-t-[1.5px] after:border-white" />
      {children}
    </div>
  )
}

/** A hairline with the red tick at its left end. */
export function Rule({ className = '' }: { className?: string }) {
  return <div role="separator" className={`rule ${className}`} />
}

/** The small ">" at the end of a "go" button. */
export function Chevron() {
  return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4" stroke="currentColor" strokeWidth="1.5" fill="none" /></svg>
}

/** Page heading: eyebrow, 32 px title (sentence case, ends with a period), rule. */
export function PageHead({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div className="mb-4">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="mb-3.5 mt-1.5 text-[32px] font-medium leading-10">{title}</h1>
      <Rule />
    </div>
  )
}
