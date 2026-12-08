import { create } from 'zustand'
import type { FileRef, ImageRef } from '@shared/types'

export type SidebarTab = 'chats' | 'projects'
export type SettingsTab = 'general' | 'agent' | 'images' | 'terminal' | 'control' | 'context' | 'mcp' | 'key'

export interface ConfirmRequest {
  message: string
  confirmLabel?: string
  onConfirm: () => void
}

interface UiState {
  settingsOpen: boolean
  settingsTab: SettingsTab
  searchOpen: boolean
  activityOpen: boolean
  confirm: ConfirmRequest | null
  toast: { id: number; text: string } | null
  lightbox: ImageRef | null
  filePreview: FileRef | null
  takeControl: boolean                   // the message box is in Take control mode
  controlLogRunId: string | null
  sidebarTab: SidebarTab
  view: 'chat' | 'project' | 'models'    // what the main column shows
  openProjectId: string | null
  focusTick: number                      // the composer takes focus whenever this changes
  openSettings(tab?: SettingsTab): void
  closeSettings(): void
  setSettingsTab(tab: SettingsTab): void
  openSearch(): void
  closeSearch(): void
  openActivity(): void
  closeActivity(): void
  askConfirm(req: ConfirmRequest): void
  closeConfirm(): void
  showToast(text: string): void
  openLightbox(image: ImageRef): void
  closeLightbox(): void
  openFilePreview(file: FileRef): void
  closeFilePreview(): void
  setTakeControl(on: boolean): void
  openControlLog(runId: string): void
  closeControlLog(): void
  setSidebarTab(tab: SidebarTab): void
  showChat(): void
  showProject(id: string): void
  showModels(): void
  focusComposer(): void
}

let toastId = 0
let toastTimer: ReturnType<typeof setTimeout> | undefined

export const useUiStore = create<UiState>((set) => ({
  settingsOpen: false,
  settingsTab: 'general',
  searchOpen: false,
  activityOpen: false,
  confirm: null,
  toast: null,
  lightbox: null,
  filePreview: null,
  takeControl: false,
  controlLogRunId: null,
  sidebarTab: 'chats',
  view: 'chat',
  openProjectId: null,
  focusTick: 0,
  openSettings: (tab) => set((s) => ({ settingsOpen: true, settingsTab: tab ?? s.settingsTab })),
  closeSettings: () => set({ settingsOpen: false }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  openSearch: () => set({ searchOpen: true }),
  closeSearch: () => set({ searchOpen: false }),
  openActivity: () => set({ activityOpen: true }),
  closeActivity: () => set({ activityOpen: false }),
  askConfirm: (confirm) => set({ confirm }),
  closeConfirm: () => set({ confirm: null }),
  showToast: (text) => {
    const id = ++toastId
    set({ toast: { id, text } })
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => set((s) => (s.toast?.id === id ? { toast: null } : {})), 5000)
  },
  openLightbox: (lightbox) => set({ lightbox }),
  closeLightbox: () => set({ lightbox: null }),
  openFilePreview: (filePreview) => set({ filePreview }),
  closeFilePreview: () => set({ filePreview: null }),
  setTakeControl: (takeControl) => set({ takeControl }),
  openControlLog: (controlLogRunId) => set({ controlLogRunId }),
  closeControlLog: () => set({ controlLogRunId: null }),
  setSidebarTab: (sidebarTab) => set({ sidebarTab }),
  showChat: () => set({ view: 'chat' }),
  showProject: (id) => set({ view: 'project', openProjectId: id, sidebarTab: 'projects' }),
  showModels: () => set({ view: 'models' }),
  focusComposer: () => set((s) => ({ focusTick: s.focusTick + 1 }))
}))
