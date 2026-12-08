import { useChatStore } from '../store/chatStore'
import { useTerminalStore } from '../store/terminalStore'
import { useUiStore } from '../store/uiStore'

/** One keydown listener on window (PLAN §18.4). Returns the function that removes it. */
export function installShortcuts(): () => void {
  const onKeyDown = (e: KeyboardEvent): void => {
    const plain = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
    if (plain && e.key.toLowerCase() === 'n') {                 // Ctrl+N: new chat
      e.preventDefault()
      void useChatStore.getState().newChat()
      return
    }
    if (plain && e.key.toLowerCase() === 'k') {                 // Ctrl+K: search
      e.preventDefault()
      useUiStore.getState().openSearch()
      return
    }
    if (plain && e.code === 'Backquote') {                      // Ctrl+`: terminal panel (by key position, so any keyboard layout works)
      e.preventDefault()
      void useTerminalStore.getState().toggle()
      return
    }
    if (e.key === 'Escape') {
      // Esc closes the top dialog; otherwise it stops the reply that is running in this chat.
      const ui = useUiStore.getState()
      if (ui.lightbox) { e.preventDefault(); ui.closeLightbox(); return }
      if (ui.filePreview) { e.preventDefault(); ui.closeFilePreview(); return }
      if (ui.controlLogRunId) { e.preventDefault(); ui.closeControlLog(); return }
      if (ui.confirm) { e.preventDefault(); ui.closeConfirm(); return }
      if (ui.searchOpen) { e.preventDefault(); ui.closeSearch(); return }
      if (ui.activityOpen) { e.preventDefault(); ui.closeActivity(); return }
      if (ui.settingsOpen) { e.preventDefault(); ui.closeSettings(); return }
      if (ui.view === 'models') { e.preventDefault(); ui.showChat(); return }          // the Models page: back to the chat
      const chat = useChatStore.getState()
      if (chat.runId) {
        e.preventDefault()
        void chat.stop()
      }
    }
  }
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}
