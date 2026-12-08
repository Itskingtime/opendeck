import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ChatIndexEntry } from '@shared/types'
import { groupChats } from '../lib/format'
import { useChatStore } from '../store/chatStore'
import { useProjectStore } from '../store/projectStore'
import { useUiStore } from '../store/uiStore'

function Heading({ children }: { children: string }) {
  return <h3 className="px-2 pb-1 pt-2.5 text-xs text-dim">{children}</h3>
}

function MenuItem({ children, onClick, testId, danger }: { children: ReactNode; onClick: () => void; testId?: string; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      onClick={onClick}
      className={`block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2 ${danger ? 'text-danger' : ''}`}
    >
      {children}
    </button>
  )
}

function ChatRow({ entry, active }: { entry: ChatIndexEntry; active: boolean }) {
  const openById = useChatStore((s) => s.openById)
  const renameChat = useChatStore((s) => s.renameChat)
  const pinChat = useChatStore((s) => s.pinChat)
  const removeChat = useChatStore((s) => s.removeChat)
  const moveToProject = useChatStore((s) => s.moveToProject)
  const projects = useProjectStore((s) => s.projects)
  const askConfirm = useUiStore((s) => s.askConfirm)
  const [menu, setMenu] = useState(false)
  const [moving, setMoving] = useState(false)           // the menu shows the projects to move the chat to
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(entry.title)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menu])
  useEffect(() => {
    if (!menu) setMoving(false)
  }, [menu])

  const startRename = (): void => {
    setMenu(false)
    setDraft(entry.title)
    setEditing(true)
  }
  const commitRename = (): void => {
    const title = draft.trim()
    setEditing(false)
    if (title && title !== entry.title) void renameChat(entry.id, title)
  }
  const askDelete = (): void => {
    setMenu(false)
    askConfirm({
      message: `Delete "${entry.title}"? It moves to data\\trash.`,
      confirmLabel: 'Delete',
      onConfirm: () => void removeChat(entry.id)
    })
  }

  return (
    <div
      ref={box}
      data-testid="chat-item"
      data-chat-id={entry.id}
      data-active={active}
      className={`group relative flex items-center rounded-sm ${active ? 'bg-surface text-text before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-0.5 before:bg-text' : 'text-muted hover:bg-[#0a0a0a] hover:text-text'}`}
    >
      {editing ? (
        <input
          data-testid="chat-rename-input"
          autoFocus
          value={draft}
          aria-label="Chat title"
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commitRename()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setEditing(false)
            }
          }}
          className="input m-1 h-7 min-w-0 flex-1 px-2 text-sm"
        />
      ) : (
        <button type="button" title={entry.title} onClick={() => void openById(entry.id)} className="min-w-0 flex-1 truncate px-2.5 py-[7px] text-left text-sm">
          {entry.title}
        </button>
      )}
      {!editing && (
        <button
          type="button"
          data-testid="chat-item-menu"
          aria-label="Chat actions"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
          className={`icon-btn mr-1 size-6 shrink-0 focus:opacity-100 ${menu ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
        >
          …
        </button>
      )}
      {menu && (
        <div role="menu" className="absolute right-1 top-9 z-30 w-48 rounded-lg border border-border-strong bg-surface p-1">
          {moving ? (
            <>
              <div className="px-2 py-1 text-xs text-muted">Move to project</div>
              {projects.map((p) => (
                <MenuItem key={p.id} testId="chat-move-target" onClick={() => { setMenu(false); void moveToProject(entry.id, p.id) }}>
                  {p.id === entry.projectId ? '✓ ' : ''}{p.name}
                </MenuItem>
              ))}
              {projects.length === 0 && <div className="px-2 py-1.5 text-sm text-muted">No projects yet</div>}
              <MenuItem testId="chat-move-none" onClick={() => { setMenu(false); void moveToProject(entry.id, null) }}>No project</MenuItem>
            </>
          ) : (
            <>
          <MenuItem onClick={startRename}>Rename</MenuItem>
          <MenuItem
            testId="chat-pin"
            onClick={() => {
              setMenu(false)
              void pinChat(entry.id, !entry.pinned)
            }}
          >
            {entry.pinned ? 'Unpin' : 'Pin'}
          </MenuItem>
          <MenuItem testId="chat-move" onClick={() => setMoving(true)}>
            Move to project…
          </MenuItem>
          <MenuItem testId="chat-delete" danger onClick={askDelete}>
            Delete
          </MenuItem>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** The chats of the sidebar: Pinned, Today, Previous 7 days, Older. Chats with no messages are hidden. */
export function ChatList({ filter }: { filter: string }) {
  const entries = useChatStore((s) => s.entries)
  const openId = useChatStore((s) => s.chat?.id)
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return entries.filter((e) => e.messageCount > 0 && (!q || e.title.toLowerCase().includes(q)))
  }, [entries, filter])
  const groups = useMemo(() => groupChats(visible), [visible])
  const rows = (list: ChatIndexEntry[]): ReactNode => list.map((e) => <ChatRow key={e.id} entry={e} active={e.id === openId} />)

  return (
    <nav aria-label="Chats" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      {groups.pinned.length > 0 && (
        <section data-testid="pinned-section">
          <Heading>Pinned</Heading>
          {rows(groups.pinned)}
        </section>
      )}
      {groups.today.length > 0 && (
        <section>
          <Heading>Today</Heading>
          {rows(groups.today)}
        </section>
      )}
      {groups.week.length > 0 && (
        <section>
          <Heading>Previous 7 days</Heading>
          {rows(groups.week)}
        </section>
      )}
      {groups.older.length > 0 && (
        <section>
          <Heading>Older</Heading>
          {rows(groups.older)}
        </section>
      )}
      {visible.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted">{filter.trim() ? 'No matching chats' : 'No chats yet'}</p>}
    </nav>
  )
}
