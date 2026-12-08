import type { DeepPartial } from '@shared/api'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { log } from '../log'
import { dataPath } from '../paths'
import { readJson, writeJsonAtomic } from './json'

function isPlain(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Objects are merged key by key; everything else (including arrays) is replaced. `undefined` in a patch is ignored. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlain(base) || !isPlain(patch)) return (patch === undefined ? base : patch) as T
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    out[key] = isPlain(out[key]) && isPlain(value) ? deepMerge(out[key], value) : value
  }
  return out as T
}

/** data/settings.json laid over DEFAULT_SETTINGS, so settings added later get their defaults. */
export class SettingsStore {
  private current: Settings = structuredClone(DEFAULT_SETTINGS)
  private pending: Promise<void> = Promise.resolve()

  async load(): Promise<void> {
    const saved = await readJson<DeepPartial<Settings> | null>(dataPath('settings.json'), null)
    this.current = deepMerge(structuredClone(DEFAULT_SETTINGS), saved ?? {})
    this.current.version = 1
  }

  get(): Settings {
    return this.current
  }

  /** Merges the patch and saves it in the background; `flush()` waits for the save. */
  update(patch: DeepPartial<Settings>): Settings {
    this.current = deepMerge(this.current, patch)
    this.current.version = 1
    this.pending = writeJsonAtomic(dataPath('settings.json'), this.current).catch((e: Error) => {
      log.warn('Could not save settings:', e.message)
    })
    return this.current
  }

  flush(): Promise<void> {
    return this.pending
  }
}
