import { useEffect, useState } from 'react'
import { ActivityLogDialog } from './components/ActivityLogDialog'
import { ChatView } from './components/ChatView'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ControlLogDialog } from './components/ControlLogDialog'
import { FilePreviewDialog } from './components/FilePreviewDialog'
import { ImageLightbox } from './components/ImageLightbox'
import { ModelsPage } from './components/ModelsPage'
import { PreviewPanel } from './components/PreviewPanel'
import { ProjectPage } from './components/ProjectPage'
import { Toast } from './components/Toast'
import { TopBar } from './components/TopBar'
import { SearchDialog } from './components/SearchDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { SetupScreen } from './components/SetupScreen'
import { Sidebar } from './components/Sidebar'
import { applyHljsTheme } from './lib/hljsTheme'
import { installShortcuts } from './lib/shortcuts'
import { useChatStore } from './store/chatStore'
import { usePreviewStore } from './store/previewStore'
import { useProjectStore } from './store/projectStore'
import { useSettingsStore } from './store/settingsStore'
import { useTerminalStore } from './store/terminalStore'
import { useUiStore } from './store/uiStore'

// Start-up opens the newest chat, or creates one when there is none.
let booted: Promise<void> | null = null
function boot(): Promise<void> {
  booted ??= (async () => {
    try {
      await useSettingsStore.getState().load()
      void useSettingsStore.getState().refreshModels()
      void useProjectStore.getState().load()
      await useChatStore.getState().loadEntries()
      const newest = [...useChatStore.getState().entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
      useChatStore.getState().open(newest ? await window.api.chats.get(newest.id) : await window.api.chats.create(null))
    } catch (e) {
      useChatStore.getState().fail(e)
    }
  })()
  return booted
}

/** The setup screen (OD §5.6): no key at all, or a saved OpenRouter key this PC cannot read. Null until the main process answers. */
function useSetupScreen(): [{ show: boolean; unreadable: boolean } | null, () => void] {
  const [setup, setSetup] = useState<{ show: boolean; unreadable: boolean } | null>(null)
  useEffect(() => {
    window.api.keys.status().then(
      (k) => {
        const unreadable = k.unreadable.includes('openrouter')
        const noKey = k.openrouter === 'none' && k.deepseek === 'none'
        setSetup({ show: !k.setupDisabled && (noKey || unreadable), unreadable })
      },
      () => setSetup({ show: false, unreadable: false })
    )
  }, [])
  return [setup, () => setSetup({ show: false, unreadable: false })]       // done or skipped: gone for this run
}

export default function App() {
  const view = useUiStore((s) => s.view)
  const [setup, closeSetup] = useSetupScreen()

  useEffect(() => {
    applyHljsTheme('dark')                                    // one theme: black (OD §4.3)
    const stopEvents = window.api.run.onEvent((ev) => useChatStore.getState().applyEvent(ev))
    const removeShortcuts = installShortcuts()
    const stopTerminals = useTerminalStore.getState().init()
    const stopPreview = usePreviewStore.getState().init()
    void boot()
    return () => {
      stopEvents()
      removeShortcuts()
      stopTerminals()
      stopPreview()
    }
  }, [])

  return (
    <div className="flex h-full w-full flex-col bg-bg text-text">
      <TopBar minimal={setup?.show ?? true} />
      {setup?.show && <SetupScreen unreadable={setup.unreadable} onDone={closeSetup} />}
      {setup && !setup.show && (
        <div className="flex min-h-0 flex-1">
          {view !== 'models' && <Sidebar />}
          {/* The chat stays mounted behind a project page or the Models page, so its terminals and the half-typed message are not lost. */}
          <div className={view === 'chat' ? 'contents' : 'hidden'}><ChatView /></div>
          {view === 'project' && <ProjectPage />}
          {view === 'models' && <ModelsPage />}
          <PreviewPanel />
        </div>
      )}
      <SettingsDialog />
      <SearchDialog />
      <ConfirmDialog />
      <ActivityLogDialog />
      <ImageLightbox />
      <FilePreviewDialog />
      <ControlLogDialog />
      <Toast />
    </div>
  )
}
