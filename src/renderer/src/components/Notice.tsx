import type { NoticeItem } from '../store/chatStore'

const COLOR = { info: 'text-muted', warn: 'text-warn', error: 'text-danger' } as const

/** A small inline note in the transcript (PLAN §18.2). Notices are never saved. */
export function Notice({ item }: { item: Pick<NoticeItem, 'level' | 'text'> }) {
  return (
    <div data-testid="notice" data-level={item.level} className={`mx-auto my-2 w-fit max-w-full rounded-sm border border-border bg-surface px-3 py-1 text-center text-xs ${COLOR[item.level]}`}>
      {item.text}
    </div>
  )
}
