import { useState } from 'react'
import { useUiStore } from '../store/uiStore'
import { ChatList } from './ChatList'
import { ProjectsPanel } from './ProjectsPanel'

/** The 280 px column on the left: the filter box and the chats, or the projects (the top bar chooses). */
export function Sidebar() {
  const openSearch = useUiStore((s) => s.openSearch)
  const tab = useUiStore((s) => s.sidebarTab)
  const [filter, setFilter] = useState('')

  return (
    <aside className="flex w-[280px] shrink-0 flex-col border-r border-border bg-bg pt-3.5">
      {tab === 'projects' ? (
        <ProjectsPanel />
      ) : (
        <>
          <div className="px-3 pb-1">
            <input
              data-testid="sidebar-search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter chats"
              aria-label="Filter chats by title"
              className="input w-full text-sm"
            />
            <button type="button" onClick={openSearch} className="mt-2 w-full px-0.5 text-left text-xs text-muted hover:text-text">
              Search inside chats (Ctrl+K)
            </button>
          </div>
          <ChatList filter={filter} />
        </>
      )}
    </aside>
  )
}
