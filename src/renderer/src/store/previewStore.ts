import { create } from 'zustand'
import { lastPreviewBlock, type PreviewKind } from '../lib/previewDetect'

const WIDTH_KEY = 'dsd.preview.width'
export const MIN_PANEL_WIDTH = 320

/** What the panel shows: a page or a picture (with their code), or only code. */
export interface PreviewSource { kind: PreviewKind | 'code'; code: string; language: string }

interface PreviewState {
  source: PreviewSource | null
  tab: 'preview' | 'code'
  width: number
  /** Shows a source: pages and pictures on the Preview tab, other code on the Code tab. */
  show(source: PreviewSource): void
  /** A finished reply with a page or picture of at least 5 lines opens the panel by itself (PLAN §17). */
  autoOpen(replyText: string): void
  setTab(tab: 'preview' | 'code'): void
  setWidth(px: number): void
  close(): void
  /** Listens for the debug event that puts an HTML page into the panel. */
  init(): () => void
}

const defaultWidth = (): number => {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    if (saved >= MIN_PANEL_WIDTH) return saved
  } catch {
    /* no saved width */
  }
  return Math.max(MIN_PANEL_WIDTH, Math.round(window.innerWidth * 0.45))
}

export const usePreviewStore = create<PreviewState>((set, get) => ({
  source: null,
  tab: 'preview',
  width: defaultWidth(),

  show(source) {
    set({ source, tab: source.kind === 'code' ? 'code' : 'preview' })
  },

  autoOpen(replyText) {
    const block = lastPreviewBlock(replyText)
    if (block) get().show({ kind: block.kind, code: block.code, language: block.language })
  },

  setTab: (tab) => set({ tab }),

  setWidth(px) {
    const width = Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(px, window.innerWidth - 420)))
    set({ width })
    try {
      localStorage.setItem(WIDTH_KEY, String(width))
    } catch {
      /* the width is just not remembered */
    }
  },

  close: () => set({ source: null }),

  init() {
    const onOpen = (e: Event): void => get().show({ kind: 'html', code: String((e as CustomEvent<string>).detail ?? ''), language: 'html' })
    window.addEventListener('dsd-open-preview', onOpen)
    return () => window.removeEventListener('dsd-open-preview', onOpen)
  }
}))
