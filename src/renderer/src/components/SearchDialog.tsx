import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { SearchHit } from '@shared/types'
import { useChatStore } from '../store/chatStore'
import { useUiStore } from '../store/uiStore'

/** Ctrl+K: title matches first, then matches inside the conversations. Arrow keys and Enter open a result. */
export function SearchDialog() {
  const open = useUiStore((s) => s.searchOpen)
  const close = useUiStore((s) => s.closeSearch)
  const openById = useChatStore((s) => s.openById)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [selected, setSelected] = useState(0)
  const ticket = useRef(0)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setHits([])
      setSelected(0)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const q = query.trim()
    const mine = ++ticket.current
    if (!q) {
      setHits([])
      return
    }
    const timer = setTimeout(() => {
      window.api.chats.search(q).then(
        (found) => {
          if (mine !== ticket.current) return                 // a newer search has started
          setHits(found)
          setSelected(0)
        },
        () => {}
      )
    }, 250)
    return () => clearTimeout(timer)
  }, [query, open])

  if (!open) return null

  const pick = (hit: SearchHit | undefined): void => {
    if (!hit) return
    close()
    void openById(hit.chatId)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelected((i) => Math.min(i + 1, hits.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(hits[selected])
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div data-testid="search-dialog" role="dialog" aria-label="Search chats" className="w-[560px] max-w-[92vw] overflow-hidden rounded-xl border border-border-strong bg-bg">
        <input
          data-testid="search-input"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search your chats"
          className="input h-12 w-full rounded-none border-0 border-b bg-transparent px-4 text-[15px]"
        />
        <div className="max-h-[50vh] overflow-y-auto p-1">
          {query.trim() && hits.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No matches</p>}
          {!query.trim() && <p className="px-3 py-4 text-center text-sm text-muted">Type to search titles and messages</p>}
          {hits.map((h, i) => (
            <button
              key={h.chatId}
              type="button"
              data-testid="search-result"
              data-selected={i === selected}
              onMouseEnter={() => setSelected(i)}
              onClick={() => pick(h)}
              className={`block w-full rounded-sm px-3 py-2 text-left ${i === selected ? 'bg-surface' : ''}`}
            >
              <div className="truncate text-sm font-medium">{h.title}</div>
              {h.matchIn === 'content' && <div className="truncate text-xs text-muted">{h.snippet}</div>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
