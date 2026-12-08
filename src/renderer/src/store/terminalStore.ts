import { create } from 'zustand'
import type { ShellKind, TermInfo } from '@shared/types'
import { oneLineError } from '../lib/format'
import { useChatStore } from './chatStore'
import { useUiStore } from './uiStore'

const OPEN_KEY = 'dsd.terminal.open'
const HEIGHT_KEY = 'dsd.terminal.height'
export const MIN_HEIGHT = 120
const DEFAULT_HEIGHT = 300
const MAX_FINISHED_AI_TABS = 8

export interface ShellChoice { kind: ShellKind; label: string; available: boolean }

interface TerminalState {
  open: boolean
  height: number
  tabs: TermInfo[]
  activeId: string | null
  shells: ShellChoice[]
  /** Starts listening to the terminals of the main process; returns the function that stops it. */
  init(): () => void
  setOpen(open: boolean): Promise<void>
  toggle(): Promise<void>
  newTab(shell?: ShellKind): Promise<void>
  closeTab(termId: string): Promise<void>
  select(termId: string): void
  setHeight(height: number): void
  loadShells(): Promise<void>
}

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode or full: the setting is just not remembered */
  }
}

/** New tabs start in the working folder of the open chat's project (asked fresh, so a change made elsewhere counts). */
async function projectFolder(): Promise<string | undefined> {
  const projectId = useChatStore.getState().chat?.projectId
  if (!projectId) return undefined
  try {
    return (await window.api.projects.list()).find((p) => p.id === projectId)?.workingFolder ?? undefined
  } catch {
    return undefined
  }
}

const isFinished = (t: TermInfo): boolean => t.status !== 'running'

/** The AI's finished tabs stay until closed, but never more than 8: the oldest ones go first (PLAN §14.6). */
function dropOldFinishedAiTabs(tabs: TermInfo[]): { tabs: TermInfo[]; dropped: string[] } {
  const finished = tabs.filter((t) => t.kind === 'ai' && isFinished(t))
  const dropped = finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_AI_TABS)).map((t) => t.termId)
  return { tabs: tabs.filter((t) => !dropped.includes(t.termId)), dropped }
}

export const useTerminalStore = create<TerminalState>((set, get) => ({
  open: read(OPEN_KEY) === '1',
  height: Math.max(MIN_HEIGHT, Number(read(HEIGHT_KEY)) || DEFAULT_HEIGHT),
  tabs: [],
  activeId: null,
  shells: [],

  init() {
    const addTab = (info: TermInfo): void => {
      const s = get()
      if (s.tabs.some((t) => t.termId === info.termId)) return
      const wasOpen = s.open
      const activeTab = s.tabs.find((t) => t.termId === s.activeId)
      const pruned = dropOldFinishedAiTabs([...s.tabs, info])
      // A new tab of the AI takes the front only when nobody is working in a tab of their own.
      const takeFront = info.kind === 'user' || !wasOpen || !activeTab || activeTab.kind === 'ai'
      set({ tabs: pruned.tabs, activeId: takeFront ? info.termId : s.activeId, open: info.kind === 'ai' ? true : s.open })
      if (info.kind === 'ai' && !wasOpen) write(OPEN_KEY, '1')
      for (const id of pruned.dropped) void window.api.term.kill(id).catch(() => {})
    }
    const offCreated = window.api.term.onCreated(addTab)
    const offExit = window.api.term.onExit(() => {
      // The list says whether a tab ended by itself or was stopped.
      void window.api.term.list().then((list) => {
        const byId = new Map(list.map((t) => [t.termId, t]))
        const merged = get().tabs.map((t) => byId.get(t.termId) ?? t)
        const pruned = dropOldFinishedAiTabs(merged)
        set((s) => ({ tabs: pruned.tabs, activeId: pruned.tabs.some((t) => t.termId === s.activeId) ? s.activeId : (pruned.tabs[0]?.termId ?? null) }))
        for (const id of pruned.dropped) void window.api.term.kill(id).catch(() => {})
      }).catch(() => {})
    })
    void window.api.term.list().then((list) => {                           // after a reload of the window the shells are still there
      for (const info of list) addTab(info)
      if (get().activeId === null && list.length) set({ activeId: list[0].termId })
    }).catch(() => {})
    void get().loadShells()
    return () => {
      offCreated()
      offExit()
    }
  },

  async setOpen(open) {
    set({ open })
    write(OPEN_KEY, open ? '1' : '0')
    if (open && !get().tabs.some((t) => t.kind === 'user')) await get().newTab()   // opening with no tab of your own starts one
  },

  toggle: () => get().setOpen(!get().open),

  async newTab(shell) {
    try {
      const info = await window.api.term.create({ shell, cwd: await projectFolder() })
      set((s) => ({ tabs: s.tabs.some((t) => t.termId === info.termId) ? s.tabs : [...s.tabs, info], activeId: info.termId }))
    } catch (e) {
      useUiStore.getState().showToast(oneLineError(e))
    }
  },

  async closeTab(termId) {
    const s = get()
    const index = s.tabs.findIndex((t) => t.termId === termId)
    if (index < 0) return
    const tabs = s.tabs.filter((t) => t.termId !== termId)
    set({ tabs, activeId: s.activeId === termId ? (tabs[Math.min(index, tabs.length - 1)]?.termId ?? null) : s.activeId })
    try {
      await window.api.term.kill(termId)
    } catch (e) {
      useUiStore.getState().showToast(oneLineError(e))
    }
  },

  select: (termId) => set({ activeId: termId }),

  setHeight(height) {
    const clamped = Math.round(Math.max(MIN_HEIGHT, Math.min(height, window.innerHeight * 0.7)))
    set({ height: clamped })
    write(HEIGHT_KEY, String(clamped))
  },

  async loadShells() {
    try {
      set({ shells: await window.api.term.shells() })
    } catch {
      /* the menu keeps what it had */
    }
  }
}))
