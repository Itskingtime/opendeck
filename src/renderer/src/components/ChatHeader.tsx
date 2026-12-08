import { useEffect, useRef, useState } from 'react'
import { oneLineError } from '../lib/format'
import { useChatStore } from '../store/chatStore'
import { useProjectStore } from '../store/projectStore'
import { useTerminalStore } from '../store/terminalStore'
import { useUiStore } from '../store/uiStore'
import { ModelPicker } from './ModelPicker'
import { ThinkingPicker } from './ThinkingPicker'
import { UsageBadge } from './UsageBadge'

/** The "…" menu of the chat: Export to Markdown. */
function MoreMenu() {
  const chatId = useChatStore((s) => s.chat?.id)
  const hasMessages = useChatStore((s) => (s.chat?.messages.length ?? 0) > 0)
  const showToast = useUiStore((s) => s.showToast)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const exportChat = async (): Promise<void> => {
    setOpen(false)
    if (!chatId) return
    try {
      const saved = await window.api.chats.exportMarkdown(chatId)
      if (saved) showToast(`Saved to ${saved.file}`)
    } catch (e) {
      showToast(oneLineError(e))
    }
  }

  return (
    <div ref={box} className="relative">
      <button type="button" data-testid="chat-menu" aria-label="More" aria-haspopup="menu" aria-expanded={open} title="More" onClick={() => setOpen((o) => !o)} className="icon-btn shrink-0">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-9 z-30 w-52 rounded-lg border border-border-strong bg-surface p-1">
          <button
            type="button"
            role="menuitem"
            disabled={!hasMessages}
            onClick={() => void exportChat()}
            className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Export to Markdown
          </button>
        </div>
      )}
    </div>
  )
}

export function ChatHeader() {
  const title = useChatStore((s) => s.chat?.title ?? 'New chat')
  const openActivity = useUiStore((s) => s.openActivity)
  const toggleTerminal = useTerminalStore((s) => s.toggle)
  const projectId = useChatStore((s) => s.chat?.projectId ?? null)
  const projectName = useProjectStore((s) => s.projects.find((p) => p.id === projectId)?.name)
  const showProject = useUiStore((s) => s.showProject)

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
      <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h1>
      {projectId && projectName && (
        <button type="button" data-testid="project-chip" title="Open the project" onClick={() => showProject(projectId)} className="btn-ghost h-[26px] max-w-40 px-2 text-xs">
          <span className="truncate">{projectName}</span>
        </button>
      )}
      <ModelPicker />
      <ThinkingPicker />
      <UsageBadge />
      <MoreMenu />
      <button type="button" data-testid="terminal-button" aria-label="Terminal" title="Terminal (Ctrl+`)" onClick={() => void toggleTerminal()} className="icon-btn shrink-0">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 17l6-6-6-6M12 19h8" />
        </svg>
      </button>
      <button type="button" data-testid="activity-button" aria-label="Activity log" title="Activity log: what the AI did" onClick={openActivity} className="icon-btn shrink-0">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
        </svg>
      </button>
    </header>
  )
}
