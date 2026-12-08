import { useChatStore } from '../store/chatStore'
import { useUiStore, type SidebarTab } from '../store/uiStore'
import { Mark } from './ui'

/**
 * The 48 px bar across the top (OD §4.4). It is also the window's title bar: the empty parts drag the window, and
 * Windows draws its minimise, maximise and close buttons over the right 140 px (`titleBarOverlay`, OD §4.3).
 * `minimal` (setup screen): only the mark and the name.
 */
export function TopBar({ minimal = false }: { minimal?: boolean }) {
  const view = useUiStore((s) => s.view)
  const tab = useUiStore((s) => s.sidebarTab)
  const setTab = useUiStore((s) => s.setSidebarTab)
  const showChat = useUiStore((s) => s.showChat)
  const showModels = useUiStore((s) => s.showModels)
  const openSettings = useUiStore((s) => s.openSettings)
  const newChat = useChatStore((s) => s.newChat)
  const onModels = view === 'models'

  const pick = (t: SidebarTab): void => {
    setTab(t)
    if (t === 'chats' || onModels) showChat()     // Chat always shows the chat; Projects leaves the Models page
  }
  const item = (on: boolean): string =>
    `no-drag relative h-12 px-1 text-sm font-medium ${on ? 'text-text after:absolute after:inset-x-1 after:bottom-0 after:h-px after:bg-text' : 'text-muted hover:text-text'}`

  return (
    <header data-testid="top-bar" className="drag flex h-12 shrink-0 items-center border-b border-border bg-bg pl-5 pr-[150px]">
      <div className="flex items-center gap-2 pr-6">
        <Mark />
        <span className="text-sm font-semibold tracking-[0.18em]">OPENDECK</span>
      </div>
      {!minimal && (
        <>
          <nav role="tablist" aria-label="Main" className="flex items-center gap-5">
            <button type="button" role="tab" data-testid="chats-tab" aria-selected={!onModels && tab === 'chats'} onClick={() => pick('chats')} className={item(!onModels && tab === 'chats')}>Chat</button>
            <button type="button" role="tab" data-testid="open-models" aria-selected={onModels} aria-pressed={onModels} title="Models: prices, speed and comparison" onClick={showModels} className={item(onModels)}>Models</button>
            <button type="button" role="tab" data-testid="projects-tab" aria-selected={!onModels && tab === 'projects'} onClick={() => pick('projects')} className={item(!onModels && tab === 'projects')}>Projects</button>
          </nav>
          <div className="flex-1" />
          <div className="flex items-center gap-2">
            <button type="button" data-testid="settings-button" aria-label="Settings" onClick={() => openSettings()} className="no-drag btn">Settings</button>
            <button type="button" data-testid="topbar-new-chat" title="New chat (Ctrl+N)" onClick={() => { showChat(); void newChat() }} className="no-drag btn-primary">New chat</button>
          </div>
        </>
      )}
    </header>
  )
}
