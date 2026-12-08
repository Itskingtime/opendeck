import { create } from 'zustand'
import type { Project } from '@shared/types'
import { oneLineError } from '../lib/format'
import { useUiStore } from './uiStore'

interface ProjectState {
  projects: Project[]
  load(): Promise<void>
  /** Makes a project called "New project" and opens its page. */
  create(): Promise<void>
  update(id: string, patch: { name?: string; instructions?: string; workingFolder?: string | null }): Promise<void>
  remove(id: string): Promise<void>
  addFiles(id: string, files: File[]): Promise<void>
  removeFile(id: string, fileId: string): Promise<void>
}

const replace = (list: Project[], p: Project): Project[] => (list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [p, ...list])
const toast = (e: unknown): void => useUiStore.getState().showToast(oneLineError(e))

export const useProjectStore = create<ProjectState>((set, get) => ({
  projects: [],

  async load() {
    try {
      set({ projects: await window.api.projects.list() })
    } catch (e) {
      toast(e)
    }
  },

  async create() {
    try {
      const p = await window.api.projects.create('New project')
      set((s) => ({ projects: replace(s.projects, p) }))
      useUiStore.getState().showProject(p.id)
    } catch (e) {
      toast(e)
    }
  },

  async update(id, patch) {
    try {
      const p = await window.api.projects.update(id, patch)
      set((s) => ({ projects: replace(s.projects, p) }))
    } catch (e) {
      toast(e)
    }
  },

  async remove(id) {
    try {
      await window.api.projects.remove(id)
      set((s) => ({ projects: s.projects.filter((p) => p.id !== id) }))
      useUiStore.getState().showChat()
    } catch (e) {
      toast(e)
    }
  },

  /** Saves each file in the project (the main process adds it to the project and reads its text). */
  async addFiles(id, files) {
    const problems: string[] = []
    for (const file of files) {
      if (file.size > 20 * 1024 * 1024) {
        problems.push(`${file.name} is larger than 20 MB.`)
        continue
      }
      try {
        await window.api.files.ingest({ kind: 'project', id }, file.name, new Uint8Array(await file.arrayBuffer()))
      } catch (e) {
        problems.push(oneLineError(e))
      }
    }
    await get().load()
    if (problems.length) useUiStore.getState().showToast([...new Set(problems)].join(' '))
  },

  async removeFile(id, fileId) {
    try {
      const p = await window.api.projects.removeFile(id, fileId)
      set((s) => ({ projects: replace(s.projects, p) }))
    } catch (e) {
      toast(e)
    }
  }
}))
