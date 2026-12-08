import { create } from 'zustand'
import type { DeepPartial } from '@shared/api'
import type { Settings } from '@shared/settings'
import type { EnvStatus, ModelInfo } from '@shared/types'

interface SettingsState {
  settings: Settings | null
  env: EnvStatus | null
  models: ModelInfo[]
  load(): Promise<void>
  update(patch: DeepPartial<Settings>): Promise<void>
  refreshModels(): Promise<void>
  refreshEnv(): Promise<void>
  reloadEnv(): Promise<void>
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: null,
  env: null,
  models: [],
  async load() {
    const [settings, env] = await Promise.all([window.api.settings.get(), window.api.env.status()])
    set({ settings, env })
  },
  async update(patch) {
    set({ settings: await window.api.settings.update(patch) })
    if (patch.modelFavorites) await get().refreshModels()           // the picker lists the starred models
  },
  async refreshModels() {
    try {
      set({ models: await window.api.models.list() })
    } catch {
      // the picker keeps showing the models it already has
    }
  },
  async refreshEnv() {                                              // after a key was saved or removed
    set({ env: await window.api.env.status() })
  },
  async reloadEnv() {
    set({ env: await window.api.env.reload() })
    await get().refreshModels()
  }
}))
